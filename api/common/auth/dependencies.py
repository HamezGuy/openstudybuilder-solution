import logging
from typing import Annotated

from authlib.integrations.starlette_client import OAuth
from authlib.jose.errors import JoseError
from authlib.jose.rfc7519.claims import JWTClaims
from fastapi import Depends, Request, Security
from fastapi.security import OAuth2AuthorizationCodeBearer
from opencensus.trace import execution_context
from opencensus.trace.tracer import Tracer
from pydantic import ValidationError
from starlette_context import context

from common.auth.jwk_service import JWKService
from common.auth.models import AccessTokenClaims, Auth, User, validate_delegated_claims
from common.auth.user import persist_user, user
from common.config import settings
from common.exceptions import ForbiddenException, NotAuthenticatedException

log = logging.getLogger(__name__)

oauth = OAuth()
oidc_client = oauth.register(
    "default",
    server_metadata_url=settings.oauth_metadata_url,
)

jwks_service = JWKService(
    oidc_client,
    audience=settings.oauth_api_app_id,
    leeway_seconds=settings.jwt_leeway_seconds,
    cache_ttl_seconds=settings.oauth_jwks_cache_ttl_seconds,
    revoked_kids=set(settings.oauth_revoked_kids),
)

oauth_scheme = OAuth2AuthorizationCodeBearer(
    authorizationUrl="", tokenUrl="", scopes=settings.our_scopes
)


def confine_element_ancestry_token(claims, request: Request | None) -> None:
    if claims.get("authorization_source") != "cc-dto-element-ancestry":
        return
    study_uid = request.path_params.get("study_uid") if request else None
    if (not request or request.method != "POST" or getattr(request.scope.get("route"), "name", None) != "apply_element_dto_delivery"
            or not study_uid or claims.get("study_ids") != [study_uid]):
        raise ForbiddenException(msg="This credential is limited to the reviewed study element operation.")


async def validate_token(token: Annotated[str, Depends(oauth_scheme)], request: Request = None):
    """
    Decodes and validates JWT token claims.

    Args:
        security_scopes (SecurityScopes): The security scopes required for the request.
        request (Request): The request object.
        token (str): The JWT access token.

    Returns:
        AccessTokenClaim: The decoded and validated JWT token claims.

    Raises:
        NotAuthenticatedException: If the token is invalid.
        ValidationError: If the JWT claims are invalid.
    """
    try:
        jwt_claims = await jwks_service.validate_jwt(token)

    except JoseError as exc:
        log.info("%s: %s", exc.error, exc.description)
        raise NotAuthenticatedException(
            f"Token validation error: {exc.description or exc.error}"
        ) from exc

    except ValidationError as exc:
        log.info(str(exc))
        raise NotAuthenticatedException("Model validation error") from exc

    access_token_claims = AccessTokenClaims.model_validate(jwt_claims)
    confine_element_ancestry_token(jwt_claims, request)
    if settings.delegated_claims_required:
        try:
            validate_delegated_claims(
                access_token_claims,
                exchanging_clients=set(settings.oauth_exchanging_clients),
                allowed_purposes=set(settings.oauth_allowed_purposes),
                allowed_capabilities=set(settings.oauth_allowed_capabilities),
                allowed_roles=set(settings.oauth_allowed_roles),
                max_ttl_seconds=settings.oauth_max_access_token_ttl_seconds,
            )
        except ValueError as exc:
            log.info("Delegated access-token profile rejected: %s", str(exc))
            raise NotAuthenticatedException(
                "Delegated access-token profile is invalid"
            ) from exc

    # Attributes to current tracing span
    tracer: Tracer = execution_context.get_opencensus_tracer()
    tracer.add_attribute_to_current_span("ai.user.authUserId", access_token_claims.sub)
    tracer.add_attribute_to_current_span(
        "ai.user.accountId", access_token_claims.oid or access_token_claims.sub
    )
    tracer.add_attribute_to_current_span("ai.device.id", access_token_claims.azp)

    # Save to context
    context["auth"] = Auth(
        jwt_claims=jwt_claims,
        access_token_claims=access_token_claims,
        authentication_verified=True,
    )

    persist_user(user_info=user())


def dummy_user_test_auth(user_id: str = "unknown-user"):
    """
    Sets context Auth object with dummy data when running tests.

    Returns:
        None

    Raises:
        Any exceptions raised during token validation.
    """

    context["auth"] = dummy_auth_object(dummy_access_token_claims(user_id=user_id))
    persist_user(user_info=user())


def dummy_user_auth():
    """
    Sets context Auth object with dummy data when authentication is disabled.

    Returns:
        None

    Raises:
        Any exceptions raised during token validation.
    """

    context["auth"] = dummy_auth_object(
        dummy_access_token_claims(user_id=settings.dummy_user_id)
    )
    persist_user(user_info=user())


if settings.oauth_rbac_enabled:

    class RequiresAnyRole:
        """
        Dependency checks that ANY of the required roles is present in the access token claims.

        Args:
            roles: A set of roles required for the request.
        """

        def __init__(self, roles: set[str]):
            self.required_roles = roles

        def __call__(self):
            user().authorize(*self.required_roles)

else:
    log.warning(
        "WARNING: Role-Based Access Control is disabled. "
        "See OAUTH_ENABLED and OAUTH_RBAC_ENABLED environment variables."
    )

    class RequiresAnyRole:  # type: ignore[no-redef]
        def __init__(self, roles):
            # An empty method to keep instantiation compatible with disabled functionality
            pass

        def __call__(self):
            pass


def dummy_user(roles: set[str] | None = None, user_id: str = "unknown-user") -> User:
    """Returns User object with dummy data"""

    # The fallback set is the whole identity of a caller when OAUTH_ENABLED=false, so it
    # holds every role OSB grants. RBAC has a switch of its own (OAUTH_RBAC_ENABLED) and
    # is on by default, so a role left out here makes the app that requires it answer 403
    # to everybody while authentication is supposedly off.
    return User(
        # The fork's user identity is the token subject (User.id() returns sub),
        # so each dummy user must carry its own subject.
        sub=user_id,
        azp=user_id,
        oid=user_id,
        name="John Smith",
        username=f"{user_id}@example.com",
        email=f"{user_id}@example.com",
        roles=roles
        or {
            "Admin.Read",
            "Admin.Write",
            "Study.Read",
            "Study.Write",
            "Library.Write",
            "Library.Read",
            "Library.Import",
        },
    )


def dummy_access_token_claims(user_id: str = "unknown-user") -> AccessTokenClaims:
    """Returns AccessTokenClaims with dummy user data"""

    fake_user = dummy_user(user_id=user_id)

    return AccessTokenClaims(
        oid=fake_user.oid,
        azp=fake_user.azp,
        iss="fake",
        aud=["fake"],
        exp=0,
        nbf=0,
        iat=0,
        jti=None,
        sub=fake_user.sub,
        name=fake_user.name,
        username=fake_user.username,
        preferred_username=fake_user.email,
        email=fake_user.email,
        roles=fake_user.roles,
    )


def dummy_auth_object(access_token_claims: AccessTokenClaims) -> Auth:
    """Auth object factory from AccessTokenClaims"""

    return Auth(
        jwt_claims=JWTClaims(
            {
                "iss": access_token_claims.iss,
                "sub": access_token_claims.sub,
                "aud": access_token_claims.aud,
                "exp": access_token_claims.exp,
                "nbf": access_token_claims.nbf,
                "iat": access_token_claims.iat,
                "jti": access_token_claims.jti,
                "name": access_token_claims.name,
                "username": access_token_claims.username,
                "preferred_username": access_token_claims.email,
                "roles": access_token_claims.roles,
            },
            {},
        ),
        access_token_claims=access_token_claims,
        authentication_verified=False,
    )


if settings.oauth_enabled:
    security = Security(validate_token)
else:
    security = Security(dummy_user_auth)
    log.warning(
        "WARNING: Authentication is disabled. "
        "See OAUTH_ENABLED and OAUTH_RBAC_ENABLED environment variables."
    )

# MACHINE BOUNDARIES ARE NEVER SERVED BY THE DUMMY PRINCIPAL.
#
# `security` above is the INTERACTIVE boundary, and switching it off for local
# development is a deliberate convenience: the browser gets a dummy user with
# broad roles and no tenant, study, purpose or capabilities.
#
# The platform control plane is a different kind of boundary. Its routes are
# driven by Command Center on behalf of a delegated principal, and every one of
# them decides what it may do from that principal's `purpose` and
# `capabilities`. Binding them to `security` tied a service boundary to an
# interactive switch, with two consequences: with authentication off the routes
# were unreachable for anyone (the dummy carries no capabilities, so they all
# refused), and the only way to reach them was to turn interactive
# authentication on for the WHOLE application - which changes sign-in for the
# SPA and the sibling APIs to enable one machine route family.
#
# `platform_security` always validates a real RS256 assertion against the
# configured issuer, whatever `OAUTH_ENABLED` says. That is strictly stricter
# than what it replaces: there is now no configuration in which the control
# plane accepts an unauthenticated caller, and no reason to widen interactive
# authentication in order to use it.
platform_security = Security(validate_token)

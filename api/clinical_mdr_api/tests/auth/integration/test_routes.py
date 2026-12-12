from fastapi.routing import iter_route_contexts

from clinical_mdr_api.tests.auth.integration.routes import (
    ALL_ROUTES_METHODS_ROLES,
    PLATFORM_ROUTES,
)
from common.auth.dependencies import platform_security
from common.tests.auth.route_coverage import assert_route_registry_matches

IGNORE_ROUTES_METHODS = {
    ("/", "GET"),
    ("/system/information/license.md", "GET"),
    ("/system/information/sbom.md", "GET"),
    ("/system/information/build-id", "GET"),
    ("/system/information", "GET"),
    ("/system/healthcheck", "GET"),
    ("/notifications/actives", "GET"),
    ("/docs", "HEAD"),
    ("/redoc", "HEAD"),
    ("/docs/oauth2-redirect", "HEAD"),
    ("/openapi.json", "HEAD"),
    ("/docs", "GET"),
    ("/redoc", "GET"),
    ("/docs/oauth2-redirect", "GET"),
    ("/openapi.json", "GET"),
    (
        "/concepts/activities/activity-sub-groups/{activity_subgroup_uid}/activities",
        "GET",
    ),
}


def test_oauth_integration_test_routes(main_app):
    """Check every registered role or platform route against the mounted app."""
    platform = [(path, method, set()) for path, method in PLATFORM_ROUTES]
    assert_route_registry_matches(
        main_app, [*ALL_ROUTES_METHODS_ROLES, *platform], IGNORE_ROUTES_METHODS
    )


def test_platform_routes_require_signed_tokens(main_app):
    secured = {
        (route.path, method)
        for route in iter_route_contexts(main_app.routes)
        if any(
            dependency is platform_security
            for dependency in getattr(route.original_route, "dependencies", ())
        )
        for method in route.methods or []
    }
    assert secured == PLATFORM_ROUTES

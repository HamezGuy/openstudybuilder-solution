"""Default-off CC-commanded OSB draft-root create/bind endpoint."""

import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from typing import Any, cast

from fastapi import APIRouter, HTTPException, Request, Response
from neomodel import db
from starlette.concurrency import run_in_threadpool

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import (
    canonical_json,
    canonical_json_hash_ref,
    hash_refs_equal,
    sha256_bytes,
)
from clinical_mdr_api.generated.platform_contracts.models_v1 import (
    ExternalIdentityCreateIntentV1,
    NativeIdentityBindingReceiptV1,
)
from clinical_mdr_api.generated.platform_contracts.native_identity_command_processor_v1 import (
    NativeIdentityCommandError,
    NativeIdentityCommandProcessorV1,
    NativeIdentityPrincipalV1,
)
from clinical_mdr_api.generated.platform_contracts.platform_command_v1 import (
    PlatformCommandError,
    PlatformCommandPrincipalV1,
    RemotePlatformCommandReceiptPublisherV1,
    execute_signed_platform_command,
    validate_platform_command,
)
from clinical_mdr_api.routers.integrations.native_item_observation import (
    router as native_item_observation_router,
)
from clinical_mdr_api.routers.integrations.native_package_carrier import (
    router as native_package_carrier_router,
)
from clinical_mdr_api.routers.integrations.native_package_carrier import (
    upload_carrier_prerequisite,
)
from clinical_mdr_api.routers.integrations.native_package_review_context import (
    router as native_package_review_context_router,
)
from clinical_mdr_api.routers.integrations.selected_activity_item_observation import (
    router as selected_activity_item_observation_router,
)
from clinical_mdr_api.routers.integrations.source_draft_stage import (
    _enabled as _platform_commands_enabled,
)
from clinical_mdr_api.routers.integrations.source_draft_stage import (
    router as source_draft_stage_router,
)
from clinical_mdr_api.services.integrations.atomic_signed_command import (
    execute_osb_atomic_signed_command,
)
from clinical_mdr_api.services.integrations.candidate_set import (
    CANDIDATE_SET_MEDIA_TYPE,
    OsbCandidateSetError,
    assert_governed_candidate_identity,
    decode_signed_artifact_envelope_header,
    generate_candidate_set,
    load_candidate_request,
    read_candidate_set_for_publication,
    read_created_root_proof_by_intent,
    read_native_binding_proof,
    store_candidate_request_bytes,
)
from clinical_mdr_api.services.integrations.canonical_json import canonical_hash
from clinical_mdr_api.services.integrations.mapping_decision_v1 import (
    DECISION_MEDIA_TYPE,
    EVIDENCE_SET_MEDIA_TYPE,
    apply_mapping_decision,
    store_mapping_decision_bytes,
)
from clinical_mdr_api.services.integrations.native_identity import (
    Neo4jOsbNativeIdentityStoreV1,
    native_identity_capabilities,
)
from clinical_mdr_api.services.integrations.native_package_artifact_custody import (
    encode_artifact_reference_header,
    retained_artifact_headers,
)
from clinical_mdr_api.services.integrations.native_package_carrier_v2 import (
    SPECIALIST_V2_MEDIA_TYPE,
    generate_carrier_native_package,
    record_carrier_specialist_review,
)
from clinical_mdr_api.services.integrations.native_package_v2 import (
    PACKAGE_V2_MEDIA_TYPE,
    SPECIALIST_REVIEW_MEDIA_TYPE,
    generate_native_package_v2,
    record_specialist_review,
    store_release_artifact_bytes,
)
from clinical_mdr_api.services.integrations.platform_command import (
    Neo4jOsbPlatformCommandStore,
)
from clinical_mdr_api.services.integrations.regimen_onboard import (
    ACTION as REGIMEN_ONBOARD_ACTION,
)
from clinical_mdr_api.services.integrations.regimen_onboard import (
    CAPABILITY as REGIMEN_ONBOARD_CAPABILITY,
)
from clinical_mdr_api.services.integrations.regimen_onboard import (
    onboard_regimen,
)
from clinical_mdr_api.services.integrations.review_workspace_migration import (
    is_review_workspace_claim,
)
from clinical_mdr_api.services.integrations.signing_authorization import (
    _RejectSigningRedirects,
    platform_signing_authorization,
    platform_signing_request,
)
from common.auth.dependencies import platform_security
from common.auth.user import user
from common.config import settings

router = APIRouter()

# Additive companion; existing mapping evidence bytes and contracts are unchanged.
router.include_router(native_item_observation_router)
router.include_router(selected_activity_item_observation_router)
router.include_router(source_draft_stage_router)
router.include_router(native_package_review_context_router)
router.include_router(native_package_carrier_router)


class _UnavailablePublisher:
    """The fail-closed publisher: used when no signing endpoint is configured."""

    @staticmethod
    def publish(_receipt: NativeIdentityBindingReceiptV1) -> dict[str, Any]:
        raise NativeIdentityCommandError(
            "OSB_SIGNED_PUBLICATION_UNAVAILABLE",
            "P2 KMS/RFC3161 signed mutation publication is not configured.",
            503,
        )


class _RemoteNativeIdentityReceiptPublisher:
    """Sign one binding receipt on the platform's receipt route.

    Until now the processor was constructed with `_UnavailablePublisher`
    unconditionally, so `create-or-bind` could only ever answer 503 - and since
    `generate_candidate_set` requires exactly one ACTIVE
    `PlatformNativeStudyBinding`, the whole governed candidate round-trip was
    unreachable through the API. The only way to obtain a binding was the
    out-of-band verification bridge, which writes the graph directly against its
    own private database; that is a stand-in for this route, not a substitute
    for it.

    Two details are load-bearing and neither is optional:

    * The receipt is signed with `signingPurpose: 'native-identity-binding'`.
      `_validate_signed_publication` refuses any envelope whose descriptor
      purpose or signing statement says otherwise, so the generic command-receipt
      purpose would produce a signature that verifies cryptographically and is
      still rejected - the confusing kind of failure.
    * The signer's own verification must come back `verified: true`. A publisher
      that returned an unverified envelope would hand the processor something to
      store that nobody had checked.

    Transport is deliberately the same shape as
    `RemotePlatformCommandReceiptPublisherV1`: no redirects, a bounded response,
    https unless an insecure prototype endpoint is explicitly allowed.
    """

    def __init__(self, endpoint: str) -> None:
        parsed = urllib.parse.urlsplit(endpoint)
        production = settings.deployment_environment.strip().lower() in {"prod", "production"}
        if (
            not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or (parsed.scheme != "https" and not (not production and parsed.scheme == "http"))
        ):
            raise NativeIdentityCommandError(
                "OSB_SIGNED_PUBLICATION_ENDPOINT_INVALID",
                "Native-identity signing endpoint transport is not allowed.",
                503,
            )
        self.endpoint = endpoint
        self.opener = urllib.request.build_opener(_RejectSigningRedirects())

    def publish(self, receipt: NativeIdentityBindingReceiptV1) -> dict[str, Any]:
        body = json.dumps(
            {
                "receipt": receipt,
                "producerService": "osb.package",
                "signingPurpose": "native-identity-binding",
            },
            separators=(",", ":"),
        ).encode("utf-8")
        try:
            authorization = platform_signing_authorization(settings.deployment_environment)
            headers = {
                "content-type": "application/json",
                "accept": "application/json",
                "x-platform-producer-service": "osb.package",
            }
            if authorization:
                headers["authorization"] = authorization
            request = urllib.request.Request(self.endpoint, data=body, method="POST", headers=headers)
            with self.opener.open(request, timeout=15) as response:
                data = response.read(2_000_001)
                if len(data) > 2_000_000:
                    raise ValueError("Signing response is too large")
                payload = json.loads(data.decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            raise NativeIdentityCommandError(
                "OSB_SIGNED_PUBLICATION_UNAVAILABLE",
                "Native-identity signing service is unavailable.",
                503,
            ) from error
        envelope = payload.get("signedReceiptEnvelope")
        verification = payload.get("verification")
        if not isinstance(envelope, dict) or not isinstance(verification, dict):
            raise NativeIdentityCommandError(
                "OSB_SIGNED_PUBLICATION_RESPONSE_INVALID",
                "Native-identity signing response is incomplete.",
                503,
            )
        if verification.get("verified") is not True:
            raise NativeIdentityCommandError(
                "OSB_SIGNED_PUBLICATION_UNVERIFIED",
                "Native-identity signer did not verify its own publication.",
                503,
            )
        return envelope


def _native_identity_publisher() -> Any:
    """The real publisher when an endpoint is configured; fail-closed otherwise."""

    endpoint = os.getenv("OSB_NATIVE_IDENTITY_SIGNING_URL", "").strip()
    if not endpoint:
        return _UnavailablePublisher()
    return _RemoteNativeIdentityReceiptPublisher(endpoint)


processor = NativeIdentityCommandProcessorV1(
    target_system="osb",
    producer_service="osb.package",
    namespaces=("accuratrials-osb",),
    object_types=("study-draft-root",),
    allowed_roles=("Admin.Write", "Study.Write", "service"),
    # A new root or binding only while the database enforces one per study.
    store=Neo4jOsbNativeIdentityStoreV1(require_enforced_uniqueness=True),
    publisher=_native_identity_publisher(),
)
platform_command_store = Neo4jOsbPlatformCommandStore()
CANDIDATE_ACTIONS = ("osb.candidate-set.generate", "osb.candidate-set.publish")


def _candidate_review_enabled() -> bool:
    """Return whether this is the narrow governed lane; retain prototype behavior."""
    if settings.governed_candidates_enabled:
        try:
            settings.assert_governed_candidates_startup_safe()
        except ValueError as error:
            raise HTTPException(
                status_code=503, detail="OSB_GOVERNED_CANDIDATES_CONFIGURATION_REQUIRED"
            ) from error
        return True
    _platform_commands_enabled()
    return False


class _SignedConformanceHandler:
    def __init__(self, effect: dict[str, Any]):
        self.effect = effect

    def prepare(self) -> dict[str, Any]:
        return self.effect

    def commit(self, _transaction: Any, prepared_effect: dict[str, Any]) -> dict[str, Any]:
        return prepared_effect


class _SignedCandidatePublicationHandler:
    """Revalidate exact retained bytes on both sides of external signing."""

    def __init__(self, read_effect):
        self.read_effect = read_effect

    def prepare(self) -> dict[str, Any]:
        return self.read_effect()

    def commit(self, _transaction: Any, _prepared_effect: dict[str, Any]) -> dict[str, Any]:
        return self.read_effect()


def _platform_principal(capability: str, platform_study_id: str):
    principal = user()
    if (
        principal.purpose != "workflow-orchestration"
        or capability not in principal.capabilities
        or not principal.tenant_id
        or platform_study_id not in principal.study_ids
    ):
        raise HTTPException(status_code=403, detail="OSB_PLATFORM_COMMAND_SCOPE_DENIED")
    return principal


def _hash_value(hash_ref: Any) -> Any:
    """Return the value of a hash reference, or None when it is not an object."""
    return hash_ref.get("value") if isinstance(hash_ref, dict) else None


def _verify_candidate_request_signature(
    payload: dict[str, Any], signed_envelope: dict[str, Any]
) -> dict[str, Any]:
    endpoint = os.getenv("OSB_CANDIDATE_REQUEST_SIGNATURE_VERIFICATION_URL", "").strip()
    if not endpoint:
        raise OsbCandidateSetError(
            "OSB_CANDIDATE_REQUEST_SIGNATURE_VERIFIER_UNAVAILABLE",
            "Candidate-request signature verification is not configured.",
            503,
        )
    # BY-HASH verification: this service holds the exact canonical bytes it is
    # about to execute, so its OWN hash of its OWN bytes is what the verifier
    # needs — never the bytes themselves. The base64-in-JSON shape shipped the
    # whole request over the wire and put a payload-size ceiling on the round
    # trip: a 20.7 MB request became a 27.6 MB verify body, the dev gateway's
    # fixture ran past this call's former 10-second timeout, and the command
    # failed 503 while the same verification succeeded from a patient caller.
    # The gateway's by-hash mode exists for exactly this (the envelope stays
    # the authority: the claimed hash must equal the SIGNED payloadHash).
    payload_bytes = canonical_json(payload).encode("utf-8")
    request_body = json.dumps({
        "payloadHashValue": sha256_bytes(payload_bytes),
        "payloadByteSize": len(payload_bytes),
        "envelope": signed_envelope,
    }, separators=(",", ":")).encode("utf-8")
    if settings.governed_candidates_enabled:
        try:
            response_body = platform_signing_request(
                endpoint, json.loads(request_body), settings.deployment_environment
            )
        except ValueError as error:
            raise OsbCandidateSetError(
                "OSB_CANDIDATE_REQUEST_SIGNATURE_VERIFICATION_FAILED",
                "Trusted verification is unavailable.",
                503,
            ) from error
        verification = response_body.get("verification")
        if (
            response_body.get("productionEligible") is not True
            or not isinstance(verification, dict)
            or verification.get("verified") is not True
            or _hash_value(verification.get("payloadHash"))
            != sha256_bytes(payload_bytes)
            or not hash_refs_equal(
                verification.get("envelopeHash"),
                canonical_json_hash_ref(
                    signed_envelope, schema_version="SignedArtifactEnvelopeV1@1.0.0"
                ),
            )
        ):
            raise OsbCandidateSetError(
                "OSB_CANDIDATE_REQUEST_SIGNATURE_UNVERIFIED",
                "Trusted verification does not name these exact bytes.",
                422,
            )
        return verification
    remote_request = urllib.request.Request(
        endpoint,
        data=request_body,
        method="POST",
        headers={"content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(remote_request, timeout=30) as response:
            response_body = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        raise OsbCandidateSetError(
            "OSB_CANDIDATE_REQUEST_SIGNATURE_VERIFICATION_FAILED",
            "Candidate-request signature verification failed.",
            503,
        ) from error
    verification = response_body.get("verification") if isinstance(response_body, dict) else None
    if not isinstance(verification, dict) or verification.get("verified") is not True:
        raise OsbCandidateSetError(
            "OSB_CANDIDATE_REQUEST_SIGNATURE_UNVERIFIED",
            "Candidate-request signature is not trusted.",
            422,
        )
    return verification


def _verify_governed_candidate_request(payload, envelope):
    # One read of the retained receipt: the identity check returns the proof it
    # checked, and the signature of that same receipt is verified next.
    proof = assert_governed_candidate_identity(
        payload, payload["tenantId"], payload["platformStudyId"]
    )
    _verify_candidate_request_signature(
        proof["receipt"], proof["signedReceiptEnvelope"]
    )
    return _verify_candidate_request_signature(payload, envelope)


@router.get(
    "/native-study-roots/intents/{intent_id}/receipt",
    dependencies=[platform_security],
    summary="Recover the original signed create receipt for the same study and actor",
)
def get_created_root_receipt(intent_id: str, request: Request) -> dict[str, Any]:
    if not settings.governed_study_creation_enabled:
        raise HTTPException(status_code=503, detail="OSB_NATIVE_IDENTITY_ENDPOINT_DISABLED")
    study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("native-identity:bind", study_id)
    if not {"service", "Study.Read"}.issubset(principal.roles):
        raise HTTPException(status_code=403, detail="OSB_PLATFORM_COMMAND_SCOPE_DENIED")
    origin = (
        principal.actor_chain[0].get("subject")
        if principal.actor_chain else principal.human_subject or principal.sub
    )
    try:
        proof = read_created_root_proof_by_intent(
            tenant_id=principal.tenant_id, platform_study_id=study_id, intent_id=intent_id, actor_subject=origin
        )
        _verify_candidate_request_signature(proof["receipt"], proof["signedReceiptEnvelope"])
        return {"ok": True, "data": proof}
    except OsbCandidateSetError as error:
        raise HTTPException(status_code=error.status_code, detail={"code": error.code, "message": str(error)}) from error


@router.get(
    "/native-study-bindings/{receipt_id}",
    dependencies=[platform_security],
    summary="Read one retained native identity receipt with its exact current state proof",
)
def get_native_study_binding(receipt_id: str, request: Request) -> dict[str, Any]:
    _candidate_review_enabled()
    study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("candidate:read", study_id)
    try:
        proof = read_native_binding_proof(
            tenant_id=principal.tenant_id,
            platform_study_id=study_id,
            receipt_id=receipt_id,
            include_binding_metadata=True,
        )
        _verify_candidate_request_signature(
            proof["receipt"], proof["signedReceiptEnvelope"]
        )
        return {"ok": True, "data": proof}
    except OsbCandidateSetError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.get(
    "/commands/{command_id}/receipt",
    dependencies=[platform_security],
    summary="Read the immutable original platform-command result",
)
def get_platform_command_receipt(command_id: str, request: Request) -> dict[str, Any]:
    # OP-23: the reads answer 503 wherever the commands that write them do, and a
    # receipt is read only with the capability its command was executed under.
    governed = _candidate_review_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = user()
    if (
        principal.purpose != "workflow-orchestration"
        or platform_study_id not in principal.study_ids
        or not principal.tenant_id
    ):
        raise HTTPException(status_code=403, detail="OSB_PLATFORM_COMMAND_RECEIPT_SCOPE_DENIED")
    lookup_args = {"allowed_actions": CANDIDATE_ACTIONS} if governed else {}
    found = platform_command_store.lookup_with_capability(
        principal.tenant_id, platform_study_id, command_id, **lookup_args
    )
    if found is None:
        raise HTTPException(status_code=404, detail="PLATFORM_COMMAND_RECEIPT_NOT_FOUND")
    target_capability, result = found
    if governed and (
        target_capability != "candidate:generate"
        or result.get("publicationMode") != "signed"
        or not result.get("signedReceiptEnvelope")
    ):
        raise HTTPException(
            status_code=403, detail="OSB_PLATFORM_COMMAND_RECEIPT_SCOPE_DENIED"
        )
    if not target_capability or target_capability not in principal.capabilities:
        raise HTTPException(status_code=403, detail="OSB_PLATFORM_COMMAND_RECEIPT_SCOPE_DENIED")
    return {"ok": True, "data": result}


@router.get(
    "/native-study-roots",
    dependencies=[platform_security],
    summary="Inventory tenant-scoped legacy OSB roots for human review",
)
def inventory_native_study_roots() -> dict[str, Any]:
    if (
        not settings.native_identity_inventory_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_NATIVE_IDENTITY_INVENTORY_DISABLED")
    principal = user()
    if (
        principal.purpose != "workflow-orchestration"
        or "native-identity:inventory" not in principal.capabilities
        or "Admin.Read" not in principal.roles
    ):
        raise HTTPException(status_code=403, detail="NATIVE_IDENTITY_INVENTORY_DENIED")
    rows, _ = db.cypher_query(
        """
        MATCH (scope:DomainStudyScope {tenant_id: $tenant_id, status: 'active'})
        MATCH (study:StudyRoot {uid: scope.study_uid})
        OPTIONAL MATCH (study)-[version_rel:LATEST_DRAFT|LATEST|LATEST_LOCKED|LATEST_RELEASED]->(value:StudyValue)
        OPTIONAL MATCH (binding:PlatformNativeStudyBinding {
          tenant_id: $tenant_id, namespace: 'accuratrials-osb',
          object_type: 'study-draft-root', native_study_id: study.uid, status: 'active'})
        RETURN study.uid, type(version_rel), version_rel.version, version_rel.status,
               value.study_title, value.study_number, value.study_acronym,
               value.project_number, binding.binding_id, binding.platform_study_id,
               binding.native_version
        ORDER BY study.uid,
          CASE type(version_rel)
            WHEN 'LATEST_DRAFT' THEN 0
            WHEN 'LATEST' THEN 1
            WHEN 'LATEST_LOCKED' THEN 2
            WHEN 'LATEST_RELEASED' THEN 3
            ELSE 4
          END
        """,
        {"tenant_id": principal.tenant_id},
    )
    roots: list[dict[str, Any]] = []
    observed: set[str] = set()
    for row in rows:
        native_identity = str(row[0] or "").strip()
        if not native_identity or native_identity in observed:
            continue
        observed.add(native_identity)
        # THE BOUND CHECKPOINT WINS.
        #
        # `version_rel.version` is NULL on every real OSB draft, so reporting it
        # raw made the inventory answer "no version" for a root whose binding
        # records a perfectly good checkpoint - and a caller that then named that
        # missing version in a candidate request could not produce one at all.
        # The binding's stored value is the checkpoint the rest of the platform
        # compares against, so it is the one to report when a binding exists.
        version = str(row[10] or row[2] or "").strip()
        status = str(row[3] or row[1] or "unknown").strip().lower()
        title = str(row[4] or row[6] or row[5] or row[7] or native_identity).strip()
        identifiers = [
            {"namespace": namespace, "value": str(value).strip()}
            for namespace, value in (
                ("study-number", row[5]),
                ("study-acronym", row[6]),
                ("project-number", row[7]),
            )
            if value is not None and str(value).strip()
        ]
        # THE ACTIVE BINDING IS PART OF THE ANSWER.
        #
        # Without it this inventory could say a root exists but not which platform
        # study it is bound to or under which binding id - and nothing else in the
        # API exposes that. So once a root was bound, a caller that had lost the
        # create-or-bind response had no way to discover the binding it needed to
        # name in a candidate request, short of reading the graph directly. Both
        # keys are omitted rather than nulled when the root is unbound, so "no
        # binding" stays distinguishable from "bound to nothing".
        binding_id = str(row[8] or "").strip()
        bound_platform_study_id = str(row[9] or "").strip()
        roots.append(
            {
                "nativeIdentity": native_identity,
                **({"nativeVersion": version} if version else {}),
                "status": status,
                "label": title,
                "identifiers": identifiers,
                **({"bindingId": binding_id} if binding_id else {}),
                **({"platformStudyId": bound_platform_study_id} if bound_platform_study_id else {}),
            }
        )
    return {
        "ok": True,
        "data": {
            "contractVersion": "prototype-legacy-identity-inventory/1.0",
            "system": "osb",
            "tenantId": principal.tenant_id,
            "observedAt": datetime.now(UTC).isoformat(),
            "roots": roots,
        },
    }


@router.get(
    "/native-study-roots/capabilities",
    dependencies=[platform_security],
    summary="State what this OSB accepts in a study-root intent beyond contract 1.0.0",
)
def get_native_study_root_capabilities() -> dict[str, Any]:
    """Read before building an intent: an older OSB answers 404 here and ignores
    requestedBy, so Command Center sends the member only where it is stated."""
    principal = user()
    if (
        principal.purpose != "workflow-orchestration"
        or "native-identity:bind" not in principal.capabilities
        or not principal.tenant_id
    ):
        raise HTTPException(status_code=403, detail="OSB_PLATFORM_COMMAND_SCOPE_DENIED")
    return {"ok": True, "data": native_identity_capabilities()}


@router.post(
    "/native-study-roots/create-or-bind",
    dependencies=[platform_security],
    summary="Create or bind one exact OSB draft root under its configured posture",
)
def create_or_bind_native_study_root(body: dict[str, Any]) -> dict[str, Any]:
    review_migration = settings.review_workspace_identity_enabled and is_review_workspace_claim(body)
    initial_state = body.get("requestedInitialState")
    governed_creation = (
        settings.governed_study_creation_enabled
        and body.get("expectedAbsence") is True
        and isinstance(initial_state, dict)
        and initial_state.get("operation") == "create"
        and "reviewOnly" not in initial_state
        and "reviewWorkspaceMigrationId" not in initial_state
    )
    # The processor still verifies the complete canonical intent, caller,
    # scope, absence, idempotency and signed publication before committing.
    if not review_migration and not governed_creation and (
        not settings.native_identity_endpoint_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_NATIVE_IDENTITY_ENDPOINT_DISABLED")
    principal = user()
    try:
        result = processor.process(
            cast(ExternalIdentityCreateIntentV1, body),
            NativeIdentityPrincipalV1(
                tenant_id=principal.tenant_id,
                study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub,
                human_subject=principal.human_subject or None,
                actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)),
                purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
        )
        return {"ok": True, "data": result}
    except NativeIdentityCommandError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.post(
    "/commands/conformance",
    dependencies=[platform_security],
    summary="Execute a durable prototype platform conformance command",
)
def execute_conformance_command(body: dict[str, Any]) -> dict[str, Any]:
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    if body.get("action") != "platform.demo.conformance":
        raise HTTPException(status_code=422, detail="OSB_PLATFORM_COMMAND_ACTION_UNSUPPORTED")
    signing_endpoint = os.getenv("OSB_PLATFORM_COMMAND_SIGNING_URL", "").strip()
    if not signing_endpoint:
        raise HTTPException(status_code=503, detail="OSB_SIGNED_PUBLICATION_UNAVAILABLE")
    principal = user()
    try:
        effect = {
            "status": "succeeded", "targetIdentity": body["platformStudyId"],
            "targetVersion": "prototype-v1",
            "targetState": {"system": "osb", "capability": body["targetCapability"], "accepted": True},
            "conservationCounts": {"received": 1, "accepted": 1},
            "effectPayload": {"conformance": True},
        }
        result = execute_signed_platform_command(
            body,
            PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id,
                study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub,
                actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)),
                purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
            "osb",
            "osb.package",
            platform_command_store,
            _SignedConformanceHandler(effect),
            RemotePlatformCommandReceiptPublisherV1(
                signing_endpoint, "osb.package", settings.deployment_environment,
                authorization=lambda: platform_signing_authorization(settings.deployment_environment),
                allow_insecure_prototype=True,
            ),
        )
        return {"ok": True, "data": result}
    except PlatformCommandError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.post(
    "/artifacts/osb-candidate-requests",
    dependencies=[platform_security],
    summary="Store exact canonical CSL candidate-request bytes",
)
async def upload_candidate_request(request: Request) -> dict[str, Any]:
    governed = _candidate_review_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    expected_hash = str(request.headers.get("x-content-sha256") or "").strip()
    principal = _platform_principal("candidate:generate", platform_study_id)
    # READ THE BODY BEFORE OPENING THE TRANSACTION.
    #
    # `await` inside `with db.transaction` suspends the coroutine while a
    # neomodel transaction is open, and neomodel's transaction state is a single
    # shared attribute on the module-level `db`, not per-request state. So the
    # event loop was free to run other work - including the very next request in
    # the same workflow - against a connection that already had a transaction
    # open, and the second one died with `SystemError: Transaction in progress`.
    # Reading the request body first keeps the transaction to code that cannot
    # yield.
    payload_bytes = await request.body()

    def store() -> dict[str, Any]:
        # The governed caller sends the exact base64url canonical envelope.
        signed_envelope = decode_signed_artifact_envelope_header(
            request.headers.get("x-signed-artifact-envelope"),
            exact_base64url=governed,
        )
        with db.transaction:
            return store_candidate_request_bytes(
                tenant_id=principal.tenant_id,
                platform_study_id=platform_study_id,
                bytes_value=payload_bytes,
                expected_hash=expected_hash,
                signed_envelope=signed_envelope,
                verify_signature=(
                    _verify_governed_candidate_request if governed else None
                ),
            )

    try:
        # The governed store calls the signature verifier over HTTPS, twice,
        # with a 60 second timeout each. On the event loop that would stop
        # every other request, the health check included, while a verifier is
        # slow. So it runs on a worker thread, as the sync command routes do;
        # the transaction opens and closes on that one thread. The prototype
        # store makes no network call and stays where it was.
        result = await run_in_threadpool(store) if governed else store()
        return {"ok": True, "data": result}
    except OsbCandidateSetError as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.post(
    "/commands/candidate-set",
    dependencies=[platform_security],
    summary="Generate one immutable OSB candidate set from an exact CSL request",
)
def execute_candidate_set_command(body: dict[str, Any], request: Request) -> dict[str, Any]:
    governed = _candidate_review_enabled()
    publish_candidate = body.get("action") == "osb.candidate-set.publish"
    if body.get("action") not in {"osb.candidate-set.generate", "osb.candidate-set.publish"} \
            or body.get("targetCapability") != "candidate:generate":
        raise HTTPException(status_code=422, detail="OSB_CANDIDATE_SET_COMMAND_UNSUPPORTED")
    principal = _platform_principal("candidate:generate", str(body.get("platformStudyId") or ""))

    def handler(_tx, candidate_artifact_override=None) -> dict[str, Any]:
        input_payload = body.get("inputPayload")
        if not isinstance(input_payload, dict) or not isinstance(input_payload.get("candidateRequestArtifact"), dict):
            raise OsbCandidateSetError("OSB_CANDIDATE_REQUEST_ARTIFACT_REQUIRED", "Candidate request artifact is required.", 422)
        artifact = input_payload["candidateRequestArtifact"]
        signed_envelope = input_payload.get("candidateRequestSignedEnvelope")
        if not isinstance(signed_envelope, dict):
            raise OsbCandidateSetError(
                "OSB_CANDIDATE_REQUEST_SIGNATURE_REQUIRED",
                "Signed candidate-request envelope is required.",
                422,
            )
        payload_hash = artifact.get("payloadHash")
        if not isinstance(payload_hash, dict) or not isinstance(payload_hash.get("value"), str):
            raise OsbCandidateSetError("OSB_CANDIDATE_REQUEST_HASH_REQUIRED", "Candidate request hash is required.", 422)
        request_payload = load_candidate_request(
            payload_hash["value"], principal.tenant_id, body["platformStudyId"]
        )
        signature_verification = (
            _verify_governed_candidate_request
            if governed
            else _verify_candidate_request_signature
        )(request_payload, signed_envelope)
        if publish_candidate or candidate_artifact_override is not None:
            candidate_artifact = candidate_artifact_override or input_payload.get("candidateSetArtifact")
            if not isinstance(candidate_artifact, dict):
                raise OsbCandidateSetError(
                    "OSB_CANDIDATE_PUBLICATION_ARTIFACT_REQUIRED", "An exact candidate artifact is required.", 422,
                )
            generated = read_candidate_set_for_publication(
                request_payload=request_payload, request_artifact=artifact, candidate_artifact=candidate_artifact,
                tenant_id=principal.tenant_id, platform_study_id=body["platformStudyId"],
                osb_openapi_hash=canonical_hash(request.app.openapi()),
                signed_envelope=signed_envelope, signature_verification=signature_verification,
            )
        else:
            generated = generate_candidate_set(
                request_payload=request_payload,
                artifact=artifact,
                tenant_id=principal.tenant_id,
                platform_study_id=body["platformStudyId"],
                osb_openapi_hash=canonical_hash(request.app.openapi()),
                actor=body["requestingActor"]["issuerQualifiedSubject"],
                signed_envelope=signed_envelope,
                signature_verification=signature_verification,
                supersedes_candidate_set_version_id=input_payload.get("supersedesCandidateSetVersionId"),
            )
        candidate_records = generated["payload"]["candidateRecords"]
        if governed:
            _verify_candidate_request_signature(
                generated["payload"], generated["signedEnvelope"]
            )
        deferred_members = generated["payload"].get("deferredMembers") or []
        candidate_blockers = generated["payload"].get("blockers") or []
        blocker_count = len(candidate_blockers)
        return {
            "status": "no_op" if generated.get("replay") else "succeeded",
            "targetIdentity": generated["nativeIdentity"],
            "targetVersion": generated["nativeVersion"],
            "targetState": {
                "candidateSetHash": generated["payloadHash"],
                "candidateSetVersionId": generated["candidateSetVersionId"],
                "blockerCount": blocker_count,
            },
            "consumedArtifacts": [artifact],
            "producedArtifacts": [generated["artifactRef"]],
            "conservationCounts": {
                "sourceIntents": len(candidate_records),
                "candidateRecords": len(candidate_records),
                "deferredMembers": len(deferred_members),
                "dropped": 0,
            },
            # Candidate-set codes are strings; ReceiptEnvelopeV1 requires
            # object records and allows at most 256. One grouped record keeps
            # every code even when a study has more than 256 blocked searches.
            "blockers": [{
                "code": "OSB_CANDIDATE_SET_REQUIRES_REVIEW",
                "candidateSetVersionId": generated["candidateSetVersionId"],
                "count": blocker_count,
                "blockerCodes": candidate_blockers,
            }] if candidate_blockers else [],
            "effectPayload": {
                "candidateSetId": generated["candidateSetId"],
                "candidateSetVersionId": generated["candidateSetVersionId"],
                "candidateSetHash": generated["payloadHash"],
                "candidateSetArtifact": generated["artifactRef"],
                "assignment": generated.get("assignment"),
                "signedArtifactEnvelope": generated.get("signedEnvelope"),
            },
        }

    try:
        command_principal = PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id,
                study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub,
                actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)),
                purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            )
        signing_endpoint = os.getenv("OSB_PLATFORM_COMMAND_SIGNING_URL", "").strip()
        if not signing_endpoint:
            raise PlatformCommandError(
                "OSB_SIGNED_PUBLICATION_UNAVAILABLE", "Candidate publication requires the configured signer.", 503,
            )
        publisher = RemotePlatformCommandReceiptPublisherV1(
            signing_endpoint, "osb.package", settings.deployment_environment,
            authorization=lambda: platform_signing_authorization(settings.deployment_environment),
            allow_insecure_prototype=True, timeout_seconds=60,
        )
        staged_artifact = None
        if not publish_candidate:
            # The ordinary conductor still issues candidate-set.generate.
            # Validate its command/custody BEFORE staging immutable artifacts.
            # Staging does not publish a command effect or change StudyRoot.
            validate_platform_command(body, command_principal, "osb", datetime.now(UTC))

            def stage(tx):
                published = tx.find_by_command_id(body["commandId"]) or tx.find_by_idempotency_key(
                    body["targetCapability"], body["action"], body["idempotencyKey"],
                )
                if published:
                    if published["commandIntentHashValue"] != body["commandIntentHash"]["value"] \
                            or published.get("publicationMode") != "signed" \
                            or not published.get("signedReceiptEnvelope"):
                        raise PlatformCommandError("COMMAND_IDEMPOTENCY_CONFLICT", "Command identity is already owned.")
                    return None  # The signed processor returns the immutable receipt.
                prepared = tx.find_preparation_by_command_id(body["commandId"]) or tx.find_preparation_by_idempotency_key(
                    body["targetCapability"], body["action"], body["idempotencyKey"],
                )
                if prepared:
                    if prepared["commandIntentHashValue"] != body["commandIntentHash"]["value"]:
                        raise PlatformCommandError("COMMAND_IDEMPOTENCY_CONFLICT", "Preparation owns different intent.")
                    artifact = prepared.get("effect", {}).get("effectPayload", {}).get("candidateSetArtifact")
                    if not isinstance(artifact, dict):
                        raise PlatformCommandError("SIGNED_PREPARATION_INVALID", "Prepared candidate reference is missing.", 409)
                    return artifact
                return handler(tx)["effectPayload"]["candidateSetArtifact"]

            staged_artifact = platform_command_store.serializable(body, stage)
        # Both fresh generation and explicit recovery use read-only preparation
        # and a final, transactional re-read after signing. An unsigned staging
        # result is never offered to Command Center as completion.
        result = execute_signed_platform_command(
            body, command_principal, "osb", "osb.package", platform_command_store,
            _SignedCandidatePublicationHandler(lambda: handler(None, staged_artifact)),
            publisher,
        )
        return {"ok": True, "data": result}
    except (PlatformCommandError, OsbCandidateSetError) as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.get(
    "/artifacts/osb-candidate-sets/{candidate_set_version_id}",
    dependencies=[platform_security],
    summary="Read exact canonical OSB candidate-set bytes",
)
def get_candidate_set(candidate_set_version_id: str, request: Request) -> Response:
    governed = _candidate_review_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("candidate:read", platform_study_id)
    rows, _ = db.cypher_query(
        """MATCH (candidate:OsbCandidateSetV1 {tenant_id: $tenant_id,
             platform_study_id: $platform_study_id,
             candidate_set_version_id: $candidate_set_version_id})
           RETURN candidate.payload_json,candidate.payload_hash,
                  candidate.artifact_ref_json,candidate.signed_envelope_json""",
        {
            "tenant_id": principal.tenant_id,
            "platform_study_id": platform_study_id,
            "candidate_set_version_id": candidate_set_version_id,
        },
    )
    if not rows:
        raise HTTPException(status_code=404, detail="OSB_CANDIDATE_SET_NOT_FOUND")
    payload_bytes = str(rows[0][0]).encode("utf-8")
    headers = {"etag": f'"{rows[0][1]}"', "content-length": str(len(payload_bytes))}
    if governed:
        try:
            payload, artifact, envelope = (
                json.loads(str(rows[0][0])),
                json.loads(str(rows[0][2])),
                json.loads(str(rows[0][3])),
            )
            if not all(
                isinstance(value, dict) for value in (payload, artifact, envelope)
            ):
                raise ValueError()
            descriptor = {
                "contractVersion": "ArtifactDescriptorV1@1.0.0",
                **{
                    key: value
                    for key, value in artifact.items()
                    if key not in {"contractVersion", "descriptorHash"}
                },
            }
            if (
                len(rows) != 1
                or canonical_json(payload).encode("utf-8") != payload_bytes
                or sha256_bytes(payload_bytes) != str(rows[0][1])
                or _hash_value(artifact.get("payloadHash")) != str(rows[0][1])
                or artifact.get("byteSize") != len(payload_bytes)
                or artifact.get("tenantId") != principal.tenant_id
                or payload.get("tenantId") != principal.tenant_id
                or payload.get("platformStudyId") != platform_study_id
                or payload.get("candidateSetVersionId") != candidate_set_version_id
                or artifact.get("artifactVersionId") != candidate_set_version_id
                or artifact.get("kind") != "osb-candidate-set"
                or not hash_refs_equal(
                    artifact.get("descriptorHash"),
                    canonical_json_hash_ref(
                        descriptor, schema_version="ArtifactDescriptorV1@1.0.0"
                    ),
                )
                or envelope.get("artifactDescriptor") != descriptor
            ):
                raise ValueError()
            _verify_candidate_request_signature(payload, envelope)
            headers["x-artifact-reference"] = encode_artifact_reference_header(artifact)
            headers["x-signed-artifact-envelope"] = (
                base64.urlsafe_b64encode(canonical_json(envelope).encode("utf-8"))
                .rstrip(b"=")
                .decode("ascii")
            )
        except (ValueError, TypeError, IndexError, OsbCandidateSetError) as error:
            raise HTTPException(
                status_code=409, detail="OSB_CANDIDATE_SET_CUSTODY_INVALID"
            ) from error
    return Response(
        content=payload_bytes,
        media_type=CANDIDATE_SET_MEDIA_TYPE,
        headers=headers,
    )


@router.post(
    "/artifacts/study-mapping-decisions",
    dependencies=[platform_security],
    summary="Store exact canonical CSL mapping-decision bytes",
)
async def upload_mapping_decision(request: Request) -> dict[str, Any]:
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    expected_hash = str(request.headers.get("x-content-sha256") or "").strip()
    principal = _platform_principal("candidate:apply", platform_study_id)
    # READ THE BODY BEFORE OPENING THE TRANSACTION.
    #
    # `await` inside `with db.transaction` suspends the coroutine while a
    # neomodel transaction is open, and neomodel's transaction state is a single
    # shared attribute on the module-level `db`, not per-request state. So the
    # event loop was free to run other work - including the very next request in
    # the same workflow - against a connection that already had a transaction
    # open, and the second one died with `SystemError: Transaction in progress`.
    # Reading the request body first keeps the transaction to code that cannot
    # yield.
    payload_bytes = await request.body()
    try:
        with db.transaction:
            result = store_mapping_decision_bytes(
                tenant_id=principal.tenant_id,
                platform_study_id=platform_study_id,
                bytes_value=payload_bytes,
                expected_hash=expected_hash,
            )
        return {"ok": True, "data": result}
    except OsbCandidateSetError as error:
        raise HTTPException(status_code=error.status_code,
                            detail={"code": error.code, "message": str(error)}) from error


@router.post(
    "/commands/mapping-decision",
    dependencies=[platform_security],
    summary="Apply one CSL mapping decision and emit exact native read-back evidence",
)
def execute_mapping_decision_command(body: dict[str, Any], request: Request) -> dict[str, Any]:
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    if body.get("action") != "osb.mapping-decision.apply" or body.get("targetCapability") != "candidate:apply":
        raise HTTPException(status_code=422, detail="OSB_MAPPING_DECISION_COMMAND_UNSUPPORTED")
    principal = _platform_principal("candidate:apply", str(body.get("platformStudyId") or ""))

    def handler(_tx) -> dict[str, Any]:
        input_payload = body.get("inputPayload")
        if not isinstance(input_payload, dict) or not isinstance(input_payload.get("decisionArtifact"), dict):
            raise OsbCandidateSetError("OSB_MAPPING_DECISION_ARTIFACT_REQUIRED", "Decision artifact is required.", 422)
        artifact = input_payload["decisionArtifact"]
        applied = apply_mapping_decision(
            tenant_id=principal.tenant_id,
            platform_study_id=body["platformStudyId"],
            decision_artifact=artifact,
            actor=body["requestingActor"]["issuerQualifiedSubject"],
            osb_openapi_hash=canonical_hash(request.app.openapi()),
        )
        evidence_records = applied["payload"]["evidenceRecords"]
        blockers = [
            {"code": "OSB_MAPPING_DECISION_DEFERRED", "evidenceId": record["evidence"]["evidenceId"]}
            for record in evidence_records
            if record["evidence"].get("disposition") == "deferred_blocking"
        ]
        return {
            "status": "no_op" if applied.get("replay") else "succeeded",
            "targetIdentity": applied["nativeIdentity"],
            "targetVersion": applied["nativeVersion"],
            "targetState": {"nativeEvidenceSetHash": applied["payloadHash"],
                            "managedTargetCheckpointHash": applied["payload"]["managedTargetCheckpointHash"]},
            "consumedArtifacts": [artifact], "producedArtifacts": [applied["artifactRef"]],
            "conservationCounts": {"decisions": len(evidence_records), "evidenceRecords": len(evidence_records), "dropped": 0},
            "blockers": blockers,
            "effectPayload": {"evidenceSetId": applied["evidenceSetId"],
                              "evidenceSetVersionId": applied["evidenceSetVersionId"],
                              "nativeEvidenceSetHash": applied["payloadHash"],
                              "nativeEvidenceSetArtifact": applied["artifactRef"]},
        }

    try:
        result = execute_osb_atomic_signed_command(
            body,
            PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id, study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub, actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)), purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
            "osb", platform_command_store, handler,
        )
        return {"ok": True, "data": result}
    except (PlatformCommandError, OsbCandidateSetError) as error:
        raise HTTPException(status_code=error.status_code,
                            detail={"code": error.code, "message": str(error)}) from error


@router.post(
    "/commands/regimen",
    dependencies=[platform_security],
    summary="Add one authored regimen to the bound OSB draft study (osb.regimen.onboard)",
)
def execute_regimen_onboard_command(body: dict[str, Any]) -> dict[str, Any]:
    """Command Center's governed regimen command, through the native regimen service.

    Admitted only for the platform study's single active OSB binding in the
    worker token's scope, with the reviewed draft version and authored document
    hash checked under the study writer lock in the command's transaction. The
    signed receipt carries OsbRegimenOnboardEffectV1. An authored design only.
    """
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    if (
        body.get("action") != REGIMEN_ONBOARD_ACTION
        or body.get("targetCapability") != REGIMEN_ONBOARD_CAPABILITY
    ):
        raise HTTPException(status_code=422, detail="OSB_REGIMEN_COMMAND_UNSUPPORTED")
    principal = _platform_principal(
        REGIMEN_ONBOARD_CAPABILITY, str(body.get("platformStudyId") or "")
    )

    def handler(_tx) -> dict[str, Any]:
        return onboard_regimen(
            body, tenant_id=principal.tenant_id, study_ids=principal.study_ids
        )

    try:
        result = execute_osb_atomic_signed_command(
            body,
            PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id,
                study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub,
                actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)),
                purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
            "osb",
            platform_command_store,
            handler,
        )
        return {"ok": True, "data": result}
    except (PlatformCommandError, OsbCandidateSetError) as error:
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": str(error)},
        ) from error


@router.get(
    "/artifacts/native-evidence-sets/{evidence_set_version_id}",
    dependencies=[platform_security],
    summary="Read exact canonical OSB native-evidence bytes",
)
def get_native_evidence_set(evidence_set_version_id: str, request: Request) -> Response:
    _platform_commands_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("candidate:read", platform_study_id)
    rows, _ = db.cypher_query(
        """MATCH (evidence:OsbNativeEvidenceSetV1 {tenant_id:$tenant_id,
             platform_study_id:$platform_study_id,evidence_set_version_id:$version_id})
           RETURN evidence.payload_json,evidence.payload_hash,evidence.artifact_ref_json""",
        {"tenant_id": principal.tenant_id, "platform_study_id": platform_study_id,
         "version_id": evidence_set_version_id},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="OSB_NATIVE_EVIDENCE_SET_NOT_FOUND")
    payload_bytes = str(rows[0][0]).encode("utf-8")
    headers = {"etag": f'"{rows[0][1]}"', "content-length": str(len(payload_bytes))}
    if "x-artifact-reference" in request.headers:
        if len(rows) != 1:
            raise HTTPException(409, detail="OSB_NATIVE_EVIDENCE_SET_IDENTITY_CONFLICT", headers={"cache-control": "no-store"})
        try:
            headers = retained_artifact_headers(payload_bytes=payload_bytes, artifact_ref_json=rows[0][2],
                tenant_id=principal.tenant_id, platform_study_id=platform_study_id,
                requested_header=request.headers["x-artifact-reference"])
        except OsbCandidateSetError as error:
            raise HTTPException(error.status_code, detail={"code": error.code}, headers={"cache-control": "no-store"}) from error
    return Response(content=payload_bytes, media_type=EVIDENCE_SET_MEDIA_TYPE,
                    headers=headers)


@router.post(
    "/artifacts/release-prerequisites/{artifact_kind}",
    dependencies=[platform_security],
    summary="Store exact canonical release prerequisite bytes",
)
async def upload_release_prerequisite(artifact_kind: str, request: Request) -> dict[str, Any]:
    if "x-artifact-reference" in request.headers:
        try:
            return await upload_carrier_prerequisite(artifact_kind, request)
        except OsbCandidateSetError as error:
            raise HTTPException(error.status_code, detail={"code": error.code, "message": str(error)},
                                headers={"cache-control": "no-store"}) from error
        except TimeoutError as error:
            raise HTTPException(408, detail="OSB_CARRIER_REQUEST_TIMEOUT",
                                headers={"cache-control": "no-store"}) from error
        except HTTPException as error:
            error.headers = {**(error.headers or {}), "cache-control": "no-store"}
            raise
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    expected_hash = str(request.headers.get("x-content-sha256") or "").strip()
    principal = _platform_principal("package:release", platform_study_id)
    # READ THE BODY BEFORE OPENING THE TRANSACTION.
    #
    # `await` inside `with db.transaction` suspends the coroutine while a
    # neomodel transaction is open, and neomodel's transaction state is a single
    # shared attribute on the module-level `db`, not per-request state. So the
    # event loop was free to run other work - including the very next request in
    # the same workflow - against a connection that already had a transaction
    # open, and the second one died with `SystemError: Transaction in progress`.
    # Reading the request body first keeps the transaction to code that cannot
    # yield.
    payload_bytes = await request.body()
    try:
        with db.transaction:
            result = store_release_artifact_bytes(
                kind=artifact_kind,
                tenant_id=principal.tenant_id,
                platform_study_id=platform_study_id,
                bytes_value=payload_bytes,
                expected_hash=expected_hash,
            )
        return {"ok": True, "data": result}
    except OsbCandidateSetError as error:
        raise HTTPException(status_code=error.status_code,
                            detail={"code": error.code, "message": str(error)}) from error


@router.post(
    "/commands/specialist-review",
    dependencies=[platform_security],
    summary="Record immutable OSB specialist review against a transformation checkpoint",
)
def execute_specialist_review_command(body: dict[str, Any]) -> dict[str, Any]:
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    if body.get("action") != "osb.specialist-review.record" or body.get("targetCapability") != "package:release":
        raise HTTPException(status_code=422, detail="OSB_SPECIALIST_REVIEW_COMMAND_UNSUPPORTED")
    principal = _platform_principal("package:release", str(body.get("platformStudyId") or ""))

    def handler(_tx) -> dict[str, Any]:
        input_payload = body.get("inputPayload")
        if not isinstance(input_payload, dict):
            raise OsbCandidateSetError("OSB_SPECIALIST_REVIEW_INPUT_REQUIRED", "Review input is required.", 422)
        review_function = (record_carrier_specialist_review
            if input_payload.get("contractVersion") == "OsbSpecialistReviewCommandInputV2@2.0.0"
            else record_specialist_review)
        reviewed = review_function(
            tenant_id=principal.tenant_id,
            platform_study_id=body["platformStudyId"],
            input_payload=input_payload,
            actor=body["requestingActor"]["issuerQualifiedSubject"],
            expected_target_state=body.get("expectedTargetState"),
        )
        identity = reviewed["payload"]["osbStudyIdentity"]
        return {
            "status": "no_op" if reviewed.get("replay") else "succeeded",
            "targetIdentity": identity["nativeIdentity"],
            "targetVersion": identity["nativeVersion"],
            "targetState": {"specialistReviewHash": reviewed["payloadHash"], "lockState": "checkpoint-locked"},
            "consumedArtifacts": [input_payload["transformationCheckpointArtifact"]],
            "producedArtifacts": [reviewed["artifactRef"]],
            "conservationCounts": {"checkpoint": 1, "reviewEvidence": 1, "dropped": 0},
            "effectPayload": {"specialistReviewHash": reviewed["payloadHash"],
                              "specialistReviewArtifact": reviewed["artifactRef"]},
        }

    try:
        result = execute_osb_atomic_signed_command(
            body,
            PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id, study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub, actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)), purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
            "osb", platform_command_store, handler,
        )
        return {"ok": True, "data": result}
    except (PlatformCommandError, OsbCandidateSetError) as error:
        raise HTTPException(status_code=error.status_code,
                            detail={"code": error.code, "message": str(error)}) from error


@router.get(
    "/artifacts/specialist-reviews/{review_version_id}",
    dependencies=[platform_security],
    summary="Read exact canonical specialist-review bytes",
)
def get_specialist_review(review_version_id: str, request: Request) -> Response:
    _platform_commands_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("package:release", platform_study_id)
    rows, _ = db.cypher_query(
        """MATCH (review {tenant_id:$tenant_id,
             platform_study_id:$platform_study_id,review_version_id:$version_id})
           WHERE review:OsbSpecialistReviewEvidenceV1 OR review:OsbSpecialistReviewEvidenceV2
           RETURN review.payload_json,review.payload_hash,review.artifact_ref_json""",
        {"tenant_id": principal.tenant_id, "platform_study_id": platform_study_id,
         "version_id": review_version_id},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="OSB_SPECIALIST_REVIEW_NOT_FOUND")
    if len(rows) != 1:
        raise HTTPException(status_code=409, detail="OSB_SPECIALIST_REVIEW_IDENTITY_CONFLICT")
    payload_bytes = str(rows[0][0]).encode("utf-8")
    profile = json.loads(payload_bytes).get("contractVersion")
    media = SPECIALIST_V2_MEDIA_TYPE if profile == "OsbSpecialistReviewEvidenceV2@2.0.0" else SPECIALIST_REVIEW_MEDIA_TYPE
    headers = {"etag": f'"{rows[0][1]}"', "content-length": str(len(payload_bytes)), "cache-control": "no-store"}
    if profile == "OsbSpecialistReviewEvidenceV2@2.0.0" or "x-artifact-reference" in request.headers:
        try:
            headers = retained_artifact_headers(payload_bytes=payload_bytes, artifact_ref_json=rows[0][2],
                tenant_id=principal.tenant_id, platform_study_id=platform_study_id,
                requested_header=request.headers.get("x-artifact-reference"))
        except OsbCandidateSetError as error:
            raise HTTPException(error.status_code, detail={"code": error.code}, headers={"cache-control": "no-store"}) from error
    return Response(content=payload_bytes, media_type=media,
                    headers=headers)


@router.post(
    "/commands/native-package-v2",
    dependencies=[platform_security],
    summary="Generate immutable raw-byte OSB-native Package V2",
)
def execute_native_package_v2_command(body: dict[str, Any]) -> dict[str, Any]:
    if (
        not settings.platform_commands_prototype_enabled
        or settings.deployment_environment.strip().lower() in {"prod", "production"}
    ):
        raise HTTPException(status_code=503, detail="OSB_PLATFORM_COMMANDS_DISABLED")
    if body.get("action") != "osb.package-v2.release" or body.get("targetCapability") != "package:release":
        raise HTTPException(status_code=422, detail="OSB_NATIVE_PACKAGE_V2_COMMAND_UNSUPPORTED")
    principal = _platform_principal("package:release", str(body.get("platformStudyId") or ""))

    def handler(_tx) -> dict[str, Any]:
        input_payload = body.get("inputPayload")
        if not isinstance(input_payload, dict):
            raise OsbCandidateSetError("OSB_NATIVE_PACKAGE_V2_INPUT_REQUIRED", "Package input is required.", 422)
        successor = input_payload.get("contractVersion") == "OsbNativePackageReleaseInputV2@2.0.0"
        generate = generate_carrier_native_package if successor else generate_native_package_v2
        generated = generate(
            tenant_id=principal.tenant_id,
            platform_study_id=body["platformStudyId"],
            input_payload=input_payload,
            actor=body["requestingActor"]["issuerQualifiedSubject"],
            **({"expected_target_state": body.get("expectedTargetState")} if successor else {}),
        )
        identity = generated["payload"]["osbStudyIdentity"]
        consumed = [input_payload[key] for key in (
            "transformationCheckpointArtifact", "platformManifestArtifact",
            "preReleaseApprovalArtifact", "specialistReviewArtifact",
        )]
        census_counts = generated["payload"]["conservation"]["counts"]
        return {
            "status": "no_op" if generated.get("replay") else "succeeded",
            "targetIdentity": identity["nativeIdentity"],
            "targetVersion": identity["nativeVersion"],
            "targetState": {"packageHash": generated["payloadHash"],
                            "packageVersionId": generated["packageVersionId"],
                            "productionEligible": False},
            "consumedArtifacts": consumed, "producedArtifacts": [generated["artifactRef"]],
            "conservationCounts": census_counts, "blockers": [],
            "effectPayload": {"packageHash": generated["payloadHash"],
                              "packageArtifact": generated["artifactRef"],
                              "packageVersionId": generated["packageVersionId"]},
        }

    try:
        result = execute_osb_atomic_signed_command(
            body,
            PlatformCommandPrincipalV1(
                tenant_id=principal.tenant_id, study_ids=tuple(sorted(principal.study_ids)),
                subject=principal.sub, actor_chain=tuple(principal.actor_chain),
                roles=tuple(sorted(principal.roles)), purpose=principal.purpose,
                capabilities=tuple(sorted(principal.capabilities)),
            ),
            "osb", platform_command_store, handler,
        )
        return {"ok": True, "data": result}
    except (PlatformCommandError, OsbCandidateSetError) as error:
        raise HTTPException(status_code=error.status_code,
                            detail={"code": error.code, "message": str(error)}) from error


@router.get(
    "/artifacts/native-packages-v2/{package_version_id}",
    dependencies=[platform_security],
    summary="Read exact canonical raw Package V2 bytes",
)
def get_native_package_v2(package_version_id: str, request: Request) -> Response:
    _platform_commands_enabled()
    platform_study_id = str(request.headers.get("x-platform-study-id") or "").strip()
    principal = _platform_principal("package:release", platform_study_id)
    rows, _ = db.cypher_query(
        """MATCH (package:OsbNativePackageV2 {tenant_id:$tenant_id,
             platform_study_id:$platform_study_id,package_version_id:$version_id})
           RETURN package.payload_json,package.payload_hash,package.byte_size,package.artifact_ref_json""",
        {"tenant_id": principal.tenant_id, "platform_study_id": platform_study_id,
         "version_id": package_version_id},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="OSB_NATIVE_PACKAGE_V2_NOT_FOUND")
    if len(rows) != 1:
        raise HTTPException(status_code=409, detail="OSB_NATIVE_PACKAGE_V2_IDENTITY_CONFLICT", headers={"cache-control": "no-store"})
    payload_bytes = str(rows[0][0]).encode("utf-8")
    if len(payload_bytes) != int(rows[0][2]):
        raise HTTPException(status_code=409, detail="OSB_NATIVE_PACKAGE_V2_STORED_SIZE_MISMATCH")
    headers = {"etag": f'"{rows[0][1]}"', "content-length": str(len(payload_bytes)), "cache-control": "no-store"}
    if json.loads(payload_bytes).get("contractVersion") == "OsbNativePackageV2@2.3.0" or "x-artifact-reference" in request.headers:
        try:
            headers = retained_artifact_headers(payload_bytes=payload_bytes, artifact_ref_json=rows[0][3],
                tenant_id=principal.tenant_id, platform_study_id=platform_study_id,
                requested_header=request.headers.get("x-artifact-reference"))
        except OsbCandidateSetError as error:
            raise HTTPException(error.status_code, detail={"code": error.code}, headers={"cache-control": "no-store"}) from error
    return Response(content=payload_bytes, media_type=PACKAGE_V2_MEDIA_TYPE,
                    headers=headers)

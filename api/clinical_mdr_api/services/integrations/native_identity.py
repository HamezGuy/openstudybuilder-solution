"""Atomic, default-off OSB native draft-root identity boundary."""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable
from typing import Any, TypeVar
from uuid import uuid4

from neomodel import db

from clinical_mdr_api.domain_repositories.controlled_terminologies.ct_package_repository import CTPackageRepository
from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import canonical_json
from clinical_mdr_api.generated.platform_contracts.models_v1 import ExternalIdentityCreateIntentV1
from clinical_mdr_api.generated.platform_contracts.native_identity_command_processor_v1 import NativeIdentityCommandError
from clinical_mdr_api.models.study_selections.study import StudyCreateInput
from clinical_mdr_api.models.study_selections.study_standard_version import (
    StudyStandardVersionInput,
)
from clinical_mdr_api.services.integrations.canonical_json import canonical_hash
from clinical_mdr_api.services.integrations.nested_transaction import (
    call_in_ambient_transaction,
)
from clinical_mdr_api.services.integrations.native_study_head import read_current_study_head
from clinical_mdr_api.services.integrations.review_workspace_migration import assert_review_workspace_claim
from clinical_mdr_api.services.studies.study import StudyService
from clinical_mdr_api.services.studies.study_standard_version_selection import (
    StudyStandardVersionService,
)
from common.config import settings

# The catalogues a governed mapping context REQUIRES. MappingContextService
# demands "DDF CT" for every request and adds "SDTM CT"/"CDASH CT" as soon as a
# request asks for the cdash_variables family; without them it skips every
# library search. A platform-created draft root that cannot be mapped is not a
# usable draft root, so the catalogues are selected at creation.
PLATFORM_REQUIRED_CT_CATALOGUES = ("DDF CT", "SDTM CT", "CDASH CT")

T = TypeVar("T")
NAMESPACE = "accuratrials-osb"
OBJECT_TYPE = "study-draft-root"
log = logging.getLogger(__name__)

# WHO ASKED FOR THIS ROOT (capability requested-by@1).
#
# Command Center's worker creates every OSB root under its own service identity,
# so the person who registered the study was recorded nowhere in OSB (OSBN-1):
# an intent could carry requestedInitialState.requestedBy, hash-bound, and OSB
# read only projectNumber, studyNumber, studyAcronym and description. OSB now
# stores the three values on the binding, the identity audit and the study's
# first StudyAction, and returns them as receipt evidence refs. Provenance only:
# no code reads them as a role, an author of later edits or a grant. An intent
# without the member is processed byte for byte as before.
REQUESTED_BY_CAPABILITY = "requested-by@1"
NATIVE_IDENTITY_CAPABILITIES = (REQUESTED_BY_CAPABILITY,)
# (intent member, stored property, receipt evidence-ref prefix)
_REQUESTED_BY_FIELDS = (
    ("subject", "requested_by_subject", "requested-by-subject"),
    ("createDecisionId", "requested_by_create_decision_id", "requested-by-create-decision"),
    ("registrationHash", "requested_by_registration_hash", "requested-by-registration"),
)
_DECISION_ID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
_REGISTRATION_HASH = re.compile(r"sha256:[0-9a-f]{64}")


def requested_by_of(initial: dict[str, Any]) -> dict[str, str] | None:
    """The intent's requestedBy, exactly as signed; None when it sends none."""
    if "requestedBy" not in initial:
        return None
    value = initial["requestedBy"]
    members = {member for member, _, _ in _REQUESTED_BY_FIELDS}
    if (
        not isinstance(value, dict)
        or set(value) != members
        or not all(isinstance(value[member], str) for member in members)
        or not value["subject"]
        or value["subject"] != value["subject"].strip()
        or len(value["subject"]) > 1024
        or not value["subject"].isprintable()
        or not _DECISION_ID.fullmatch(value["createDecisionId"])
        or not _REGISTRATION_HASH.fullmatch(value["registrationHash"])
    ):
        raise NativeIdentityCommandError(
            "IDENTITY_REQUESTED_BY_INVALID",
            "requestedBy names exactly subject, createDecisionId (a UUID) and registrationHash (sha256:<hex>).",
            422,
        )
    return {member: value[member] for member, _, _ in _REQUESTED_BY_FIELDS}


def requested_by_evidence_refs(requested_by: dict[str, str] | None) -> list[str]:
    if not requested_by:
        return []
    return [f"{prefix}:{requested_by[member]}" for member, _, prefix in _REQUESTED_BY_FIELDS]


def native_identity_capabilities() -> dict[str, Any]:
    """What this OSB accepts in a study-root intent beyond contract 1.0.0."""
    return {
        "contractVersion": "osb-native-identity-capabilities/1.0",
        "system": "osb",
        "namespace": NAMESPACE,
        "objectType": OBJECT_TYPE,
        "capabilities": list(NATIVE_IDENTITY_CAPABILITIES),
    }


# EXACTLY-ONCE NEEDS THESE CONSTRAINTS.
#
# The lock, platform-key and native-key writes below are MERGEs and the effect
# and audit writes CREATEs: two concurrent transactions can both perform them
# unless the database refuses the second, and the result is a second root or a
# second binding for one platform study, for good. The constraints are those of
# the fork migration migration_accuratrial_004 (a test pins them equal), which
# nothing ever applied to the estate graph: on 13 Dec 2026 SHOW CONSTRAINTS
# answered none for any PlatformNative* label (OSBN-9). So the API creates them
# at startup, as it does the platform command constraints, and the governed
# store admits a new identity effect only while every one of them is enforced.
NATIVE_IDENTITY_CONSTRAINTS: tuple[tuple[str, str, tuple[str, ...], str], ...] = (
    ("constraint_PlatformNativeIdentityLock_key", "PlatformNativeIdentityLock", ("key",), "NODE KEY"),
    ("constraint_PlatformNativeStudyPlatformKey_key", "PlatformNativeStudyPlatformKey", ("key",), "NODE KEY"),
    ("constraint_PlatformNativeStudyNativeKey_key", "PlatformNativeStudyNativeKey", ("key",), "NODE KEY"),
    ("constraint_PlatformNativeStudyBinding_binding_id", "PlatformNativeStudyBinding", ("binding_id",), "NODE KEY"),
    ("constraint_PlatformNativeIdentityEffect_intent_id", "PlatformNativeIdentityEffect", ("intent_id",), "NODE KEY"),
    (
        "constraint_PlatformNativeIdentityEffect_idempotency_scope",
        "PlatformNativeIdentityEffect",
        ("tenant_id", "namespace", "object_type", "idempotency_key"),
        "NODE KEY",
    ),
    (
        "constraint_PlatformNativeIdentityEffect_creation_scope",
        "PlatformNativeIdentityEffect",
        ("tenant_id", "creation_effect_id"),
        "NODE KEY",
    ),
    ("constraint_PlatformNativeIdentityAudit_audit_id", "PlatformNativeIdentityAudit", ("audit_id",), "NODE KEY"),
    ("constraint_PlatformNativeIdentityAudit_event_hash", "PlatformNativeIdentityAudit", ("event_hash",), "UNIQUE"),
)
# SHOW CONSTRAINTS type names, across Neo4j versions, that enforce each kind.
_ENFORCING_TYPES = {"NODE KEY": {"NODE_KEY"}, "UNIQUE": {"NODE_KEY", "UNIQUENESS", "NODE_PROPERTY_UNIQUENESS"}}


def native_identity_constraint_statement(name: str, label: str, properties: tuple[str, ...], kind: str) -> str:
    keys = ", ".join(f"n.{prop}" for prop in properties)
    return f"CREATE CONSTRAINT {name} IF NOT EXISTS FOR (n:{label}) REQUIRE ({keys}) IS {kind}"


def _constraint_violation(query: Callable, label: str, properties: tuple[str, ...], kind: str) -> str | None:
    """What in the existing nodes would make the constraint fail, or None."""
    problems = []
    if kind == "NODE KEY":
        absent = " OR ".join(f"n.`{prop}` IS NULL" for prop in properties)
        rows, _ = query(f"MATCH (n:`{label}`) WHERE {absent} RETURN count(n)")
        if rows and rows[0][0]:
            problems.append(f"{rows[0][0]} node(s) lack {', '.join(properties)}")
    present = " AND ".join(f"n.`{prop}` IS NOT NULL" for prop in properties)
    keys = ", ".join(f"n.`{prop}`" for prop in properties)
    rows, _ = query(
        f"MATCH (n:`{label}`) WHERE {present} WITH [{keys}] AS key, count(n) AS copies "
        "WHERE copies > 1 RETURN count(key), sum(copies)"
    )
    if rows and rows[0][0]:
        problems.append(f"{rows[0][1]} node(s) share {rows[0][0]} key value(s)")
    return "; ".join(problems) or None


def native_identity_uniqueness_gaps(query: Callable | None = None) -> list[str]:
    """Names of the required constraints the database does not enforce now."""
    rows, _ = (query or db.cypher_query)("SHOW CONSTRAINTS YIELD name, type, labelsOrTypes, properties")
    enforced = [(str(row[1]), tuple(row[2] or ()), tuple(sorted(row[3] or ()))) for row in rows]
    return [
        name
        for name, label, properties, kind in NATIVE_IDENTITY_CONSTRAINTS
        if not any(
            kind_type in _ENFORCING_TYPES[kind] and labels == (label,) and keys == tuple(sorted(properties))
            for kind_type, labels, keys in enforced
        )
    ]


def ensure_native_identity_schema(query: Callable | None = None) -> dict[str, str]:
    """Create the identity uniqueness constraints; report each one by name.

    Idempotent: the statements are migration_accuratrial_004's, IF NOT EXISTS.
    A constraint whose existing nodes would violate it is not attempted; it is
    reported "violated" with what is wrong, and the governed store refuses new
    identity effects naming it until an operator resolves those nodes and
    restarts the API. Never raises, so the rest of OSB keeps serving.
    """
    run = query or db.cypher_query
    report: dict[str, str] = {}
    for name, label, properties, kind in NATIVE_IDENTITY_CONSTRAINTS:
        try:
            violation = _constraint_violation(run, label, properties, kind)
            if violation:
                report[name] = f"violated: {violation}"
                continue
            run(native_identity_constraint_statement(name, label, properties, kind))
        except Exception as error:  # noqa: BLE001 - reported by name, never hidden
            report[name] = f"failed: {type(error).__name__}"
    try:
        gaps, unread = set(native_identity_uniqueness_gaps(run)), None
    except Exception as error:  # noqa: BLE001 - reported by name, never hidden
        gaps, unread = {name for name, *_ in NATIVE_IDENTITY_CONSTRAINTS}, type(error).__name__
    for name, *_ in NATIVE_IDENTITY_CONSTRAINTS:
        # What the database enforces is the answer, whoever created it.
        if name not in gaps:
            report[name] = "enforced"
        elif name not in report:
            report[name] = f"unverified: {unread}" if unread else "missing"
        if report[name] != "enforced":
            log.error("OSB_NATIVE_IDENTITY_CONSTRAINT_NOT_ENFORCED %s %s", name, report[name])
    return report


def _text(value: Any, name: str, *, required: bool = True) -> str | None:
    result = value.strip() if isinstance(value, str) else ""
    if required and not result:
        raise NativeIdentityCommandError("IDENTITY_INITIAL_STATE_INVALID", f"{name} is required.", 422)
    return result or None


def _state(intent: ExternalIdentityCreateIntentV1) -> dict[str, Any]:
    value = intent.get("requestedInitialState")
    if not isinstance(value, dict):
        raise NativeIdentityCommandError(
            "IDENTITY_INITIAL_STATE_INVALID", "requestedInitialState must be an object.", 422
        )
    return value


def _platform_key(tenant_id: str, platform_study_id: str) -> str:
    return f"{tenant_id}|{platform_study_id}|{NAMESPACE}|{OBJECT_TYPE}"


def _native_key(tenant_id: str, native_study_id: str) -> str:
    return f"{tenant_id}|{NAMESPACE}|{OBJECT_TYPE}|{native_study_id}"


class Neo4jOsbNativeIdentityTransactionV1:
    def __init__(self, tenant_id: str, platform_study_id: str, uniqueness_gaps: tuple[str, ...] = ()):
        self.tenant_id = tenant_id
        self.platform_study_id = platform_study_id
        self.actor_subject: str | None = None
        self.requested_by: dict[str, str] | None = None
        self.uniqueness_gaps = uniqueness_gaps

    @staticmethod
    def _published(row: list[Any] | None) -> dict[str, Any] | None:
        if not row:
            return None
        return {
            "intentHashValue": row[0],
            "receipt": json.loads(row[1]),
            "signedReceiptEnvelope": json.loads(row[2]),
        }

    def find_by_intent(self, intent_id: str) -> dict[str, Any] | None:
        rows, _ = db.cypher_query(
            """MATCH (e:PlatformNativeIdentityEffect {
                 intent_id: $intent_id, tenant_id: $tenant_id,
                 platform_study_id: $platform_study_id})
               RETURN e.intent_hash_value, e.receipt_json, e.signed_envelope_json LIMIT 1""",
            {
                "intent_id": intent_id,
                "tenant_id": self.tenant_id,
                "platform_study_id": self.platform_study_id,
            },
        )
        return self._published(rows[0] if rows else None)

    def find_by_idempotency_key(self, key: str) -> dict[str, Any] | None:
        rows, _ = db.cypher_query(
            """MATCH (e:PlatformNativeIdentityEffect {
                 tenant_id: $tenant_id, namespace: $namespace,
                 object_type: $object_type, idempotency_key: $key})
               RETURN e.intent_hash_value, e.receipt_json, e.signed_envelope_json LIMIT 1""",
            {
                "tenant_id": self.tenant_id,
                "namespace": NAMESPACE,
                "object_type": OBJECT_TYPE,
                "key": key,
            },
        )
        return self._published(rows[0] if rows else None)

    def _active_binding(self) -> dict[str, Any] | None:
        rows, _ = db.cypher_query(
            """MATCH (key:PlatformNativeStudyPlatformKey {key: $key})
               MATCH (binding:PlatformNativeStudyBinding {binding_id: key.binding_id})
               RETURN binding.binding_id, binding.native_study_id,
                      binding.native_version, binding.status LIMIT 1""",
            {"key": _platform_key(self.tenant_id, self.platform_study_id)},
        )
        if not rows:
            return None
        return {
            "bindingId": rows[0][0],
            "nativeIdentity": rows[0][1],
            "nativeVersion": rows[0][2],
            "status": rows[0][3],
        }

    @staticmethod
    def _native_checkpoint(native_identity: str) -> tuple[str, str]:
        try:
            head = read_current_study_head(native_identity, query=db.cypher_query)
        except ValueError as error:
            raise NativeIdentityCommandError(
                "IDENTITY_NATIVE_VERSION_UNAVAILABLE",
                "OSB root has no verifiable current native version checkpoint.",
                409,
            ) from error
        if head is None:
            raise NativeIdentityCommandError(
                "IDENTITY_NATIVE_ROOT_NOT_FOUND", "Exact OSB root does not exist.", 404
            )
        return head["nativeVersion"], head["nativeStatus"].lower()

    def _assert_native_available(self, native_identity: str) -> None:
        rows, _ = db.cypher_query(
            """OPTIONAL MATCH (retired:PlatformNativeStudyBinding {
                 tenant_id: $tenant_id, namespace: $namespace,
                 object_type: $object_type, native_study_id: $native_study_id,
                 status: 'retired'})
               OPTIONAL MATCH (key:PlatformNativeStudyNativeKey {key: $native_key})
               RETURN retired IS NOT NULL, key.binding_id""",
            {
                "tenant_id": self.tenant_id,
                "namespace": NAMESPACE,
                "object_type": OBJECT_TYPE,
                "native_study_id": native_identity,
                "native_key": _native_key(self.tenant_id, native_identity),
            },
        )
        if rows and rows[0][0]:
            raise NativeIdentityCommandError("IDENTITY_RETIRED_ROOT_REUSE", "Retired OSB root cannot be rebound.")
        if rows and rows[0][1]:
            raise NativeIdentityCommandError("IDENTITY_NATIVE_ROOT_ALREADY_BOUND", "OSB root is already bound.")

    def _assert_tenant_scope(self, native_identity: str) -> None:
        rows, _ = db.cypher_query(
            """MATCH (:StudyRoot {uid: $uid})
               MATCH (:DomainStudyScope {
                 study_uid: $uid, tenant_id: $tenant_id, status: 'active'})
               RETURN 1 LIMIT 1""",
            {"uid": native_identity, "tenant_id": self.tenant_id},
        )
        if not rows:
            raise NativeIdentityCommandError(
                "IDENTITY_TENANT_STUDY_SCOPE_MISMATCH",
                "OSB root is not actively bound to the exact platform tenant.",
                403,
            )

    def _create_binding(self, native_identity: str, native_version: str) -> str:
        binding_id = str(uuid4())
        parameters = {
            "platform_key": _platform_key(self.tenant_id, self.platform_study_id),
            "native_key": _native_key(self.tenant_id, native_identity),
            "binding_id": binding_id,
            "tenant_id": self.tenant_id,
            "platform_study_id": self.platform_study_id,
            "namespace": NAMESPACE,
            "object_type": OBJECT_TYPE,
            "native_study_id": native_identity,
            "native_version": native_version,
            "actor_subject": self.actor_subject,
        }
        rows, _ = db.cypher_query(
            """MERGE (platform:PlatformNativeStudyPlatformKey {key: $platform_key})
                 ON CREATE SET platform.created_at = datetime()
               MERGE (native:PlatformNativeStudyNativeKey {key: $native_key})
                 ON CREATE SET native.created_at = datetime()
               RETURN platform.binding_id, native.binding_id""",
            parameters,
        )
        if not rows or rows[0][0] is not None or rows[0][1] is not None:
            raise NativeIdentityCommandError(
                "IDENTITY_BINDING_CONFLICT", "An active platform or native OSB binding already exists."
            )
        created, _ = db.cypher_query(
            """MATCH (platform:PlatformNativeStudyPlatformKey {key: $platform_key})
               MATCH (native:PlatformNativeStudyNativeKey {key: $native_key})
               MATCH (study:StudyRoot {uid: $native_study_id})
               CREATE (binding:PlatformNativeStudyBinding {
                 binding_id: $binding_id, tenant_id: $tenant_id,
                 platform_study_id: $platform_study_id, namespace: $namespace,
                 object_type: $object_type, native_study_id: $native_study_id,
                 native_version: $native_version, status: 'active',
                 actor_subject: $actor_subject, created_at: datetime()
               })-[:BINDS_NATIVE_ROOT]->(study)
               SET platform.binding_id = $binding_id, native.binding_id = $binding_id
               RETURN binding.binding_id""",
            parameters,
        )
        if not created or created[0][0] != binding_id:
            raise NativeIdentityCommandError("IDENTITY_NATIVE_ROOT_NOT_FOUND", "Exact OSB root does not exist.", 404)
        return binding_id

    @staticmethod
    def _record_requested_by(requested_by: dict[str, str], match: str, parameters: dict[str, Any]) -> None:
        """Write the signed requestedBy on exactly one node the match names."""
        rows, _ = db.cypher_query(
            match
            + " SET "
            + ", ".join(f"target.{column} = ${column}" for _, column, _ in _REQUESTED_BY_FIELDS)
            + " RETURN count(target)",
            {**parameters, **{column: requested_by[member] for member, column, _ in _REQUESTED_BY_FIELDS}},
        )
        if not rows or rows[0][0] != 1:
            raise NativeIdentityCommandError(
                "IDENTITY_REQUESTED_BY_NOT_RECORDED",
                "OSB could not record who requested this root on exactly one node; nothing was created.",
                500,
            )

    def _rollover(self, intent: ExternalIdentityCreateIntentV1, initial: dict[str, Any], active: dict[str, Any] | None) -> dict[str, Any]:
        native_identity = _text(initial.get("nativeIdentity"), "nativeIdentity")
        native_version = _text(initial.get("nativeVersion"), "nativeVersion")
        previous_binding_id = _text(initial.get("previousBindingId"), "previousBindingId")
        if (
            intent["expectedAbsence"]
            or not active
            or active["nativeIdentity"] != native_identity
            or active["nativeVersion"] == native_version
            or active["bindingId"] != previous_binding_id
        ):
            raise NativeIdentityCommandError(
                "IDENTITY_VERSION_ROLLOVER_PRECONDITION_FAILED", "Version rollover precondition differs."
            )
        actual_version, actual_status = self._native_checkpoint(native_identity)
        if actual_version != native_version:
            raise NativeIdentityCommandError(
                "IDENTITY_NATIVE_VERSION_MISMATCH",
                "OSB root has not reached the requested native version.",
            )
        binding_id = str(uuid4())
        rows, _ = db.cypher_query(
            """MATCH (old:PlatformNativeStudyBinding {binding_id: $previous, status: 'active'})
               MATCH (platform:PlatformNativeStudyPlatformKey {key: $platform_key, binding_id: $previous})
               MATCH (native:PlatformNativeStudyNativeKey {key: $native_key, binding_id: $previous})
               MATCH (study:StudyRoot {uid: $native_study_id})
               SET old.status = 'retired', old.retired_at = datetime()
               CREATE (next:PlatformNativeStudyBinding {
                 binding_id: $binding_id, tenant_id: $tenant_id,
                 platform_study_id: $platform_study_id, namespace: $namespace,
                 object_type: $object_type, native_study_id: $native_study_id,
                 native_version: $native_version, status: 'active',
                 previous_binding_id: $previous, actor_subject: $actor_subject,
                 created_at: datetime()
               })-[:BINDS_NATIVE_ROOT]->(study)
               SET platform.binding_id = $binding_id, native.binding_id = $binding_id
               RETURN next.binding_id""",
            {
                "previous": previous_binding_id,
                "platform_key": _platform_key(self.tenant_id, self.platform_study_id),
                "native_key": _native_key(self.tenant_id, native_identity),
                "binding_id": binding_id,
                "tenant_id": self.tenant_id,
                "platform_study_id": self.platform_study_id,
                "namespace": NAMESPACE,
                "object_type": OBJECT_TYPE,
                "native_study_id": native_identity,
                "native_version": native_version,
                "actor_subject": self.actor_subject,
            },
        )
        if not rows:
            raise NativeIdentityCommandError(
                "IDENTITY_VERSION_ROLLOVER_PRECONDITION_FAILED", "Active OSB binding changed concurrently."
            )
        if self.requested_by:
            self._record_requested_by(
                self.requested_by,
                "MATCH (target:PlatformNativeStudyBinding {binding_id: $binding_id})",
                {"binding_id": binding_id},
            )
        return {
            "nativeIdentity": native_identity,
            "nativeVersion": native_version,
            "effectType": "version_rollover",
            "creationEffectId": str(uuid4()),
            "previousBindingId": previous_binding_id,
            "targetState": {
                "nativeIdentity": native_identity,
                "nativeVersion": native_version,
                "status": actual_status,
                "domainBindingId": binding_id,
            },
            **({"evidenceRefs": requested_by_evidence_refs(self.requested_by)} if self.requested_by else {}),
        }

    def apply_intent(self, intent: ExternalIdentityCreateIntentV1) -> dict[str, Any]:
        if self.uniqueness_gaps:
            raise NativeIdentityCommandError(
                "IDENTITY_UNIQUENESS_NOT_ENFORCED",
                "OSB does not enforce the identity uniqueness constraints "
                + ", ".join(self.uniqueness_gaps)
                + ", so it creates and binds no study root; nothing was created. An OSB operator restarts the"
                " OSB API with the identity switch on, which creates them, after resolving any nodes its"
                " OSB_NATIVE_IDENTITY_CONSTRAINT_NOT_ENFORCED log line names.",
                503,
            )
        self.actor_subject = intent["actorSubject"]
        initial = _state(intent)
        self.requested_by = requested_by_of(initial)
        review_migration = initial.get("reviewOnly") is True or "reviewWorkspaceMigrationId" in initial
        if review_migration:
            assert_review_workspace_claim(intent, self.tenant_id, self.platform_study_id, db.cypher_query)
        operation = str(initial.get("operation") or ("create" if intent["expectedAbsence"] else "claim_existing"))
        active = self._active_binding()
        if operation == "version_rollover":
            return self._rollover(intent, initial, active)
        if active:
            raise NativeIdentityCommandError("IDENTITY_MULTIPLE_NATIVE_ROOTS", "Platform study already has an active OSB root.")

        supplied = _text(initial.get("nativeIdentity"), "nativeIdentity", required=False)
        if intent["expectedAbsence"]:
            if supplied:
                raise NativeIdentityCommandError(
                    "IDENTITY_NATIVE_ID_ASSIGNMENT_UNSUPPORTED",
                    "OSB assigns the native draft identity during expected-absence creation.",
                    422,
                )
            study_number = _text(
                initial.get("studyNumber"), "studyNumber", required=initial.get("studyNumber") is not None
            )
            created = StudyService().create(
                StudyCreateInput(
                    project_number=_text(initial.get("projectNumber"), "projectNumber"),
                    study_number=study_number,
                    study_acronym=_text(initial.get("studyAcronym"), "studyAcronym", required=False),
                    description=_text(initial.get("description"), "description", required=False),
                ),
                platform_study_id=self.platform_study_id,
            )
            native_identity, effect_type = created.uid, "created"
            standards_refs = self._select_required_standards(native_identity)
        else:
            if not supplied:
                raise NativeIdentityCommandError("IDENTITY_NATIVE_ROOT_NOT_FOUND", "Exact OSB root identity is required.", 404)
            native_identity, effect_type = supplied, "claimed_existing"
            standards_refs = []

        self._assert_tenant_scope(native_identity)
        self._assert_native_available(native_identity)
        native_version, native_status = self._native_checkpoint(native_identity)
        if review_migration and native_status != "draft":
            raise NativeIdentityCommandError(
                "REVIEW_WORKSPACE_MIGRATION_ROOT_NOT_DRAFT", "A migrated review root must remain draft.", 403,
            )
        requested_version = _text(initial.get("nativeVersion"), "nativeVersion", required=False)
        if requested_version and requested_version != native_version:
            raise NativeIdentityCommandError(
                "IDENTITY_NATIVE_VERSION_MISMATCH",
                "Requested OSB native version differs from the exact root checkpoint.",
            )
        binding_id = self._create_binding(native_identity, native_version)
        if self.requested_by:
            self._record_requested_by(
                self.requested_by,
                "MATCH (target:PlatformNativeStudyBinding {binding_id: $binding_id})",
                {"binding_id": binding_id},
            )
            if effect_type == "created":
                # The study's first StudyAction is the Create of its StudyValue
                # (StudyDefinitionRepositoryImpl._create). Its author stays the
                # caller that created it; requestedBy records who asked.
                self._record_requested_by(
                    self.requested_by,
                    "MATCH (:StudyRoot {uid: $study_uid})-[:AUDIT_TRAIL]->"
                    "(target:StudyAction:Create)-[:AFTER]->(:StudyValue)",
                    {"study_uid": native_identity},
                )
        return {
            "nativeIdentity": native_identity,
            "nativeVersion": native_version,
            "effectType": effect_type,
            "creationEffectId": str(uuid4()),
            "targetState": {
                "nativeIdentity": native_identity,
                "nativeVersion": native_version,
                "status": native_status,
                "domainBindingId": binding_id,
            },
            "evidenceRefs": [
                f"osb-study:{native_identity}",
                *standards_refs,
                *requested_by_evidence_refs(self.requested_by),
            ],
        }

    def _select_required_standards(self, native_identity: str) -> list[str]:
        """Select the CT standards a governed mapping context requires.

        A draft root created for platform mapping and left with no
        StudyStandardVersion is not merely incomplete — every library search
        against it is skipped, so every fact the platform sends comes back
        unresolved. Measured before this: NCT03167411's 415 typed intents
        against a bare draft returned zero candidates in all seven resource
        families, because this deployment had no StudyStandardVersion at all.

        The latest CDISC base package in each catalogue is chosen, so the
        selection follows the standard terminology the deployment actually
        loaded. Failure here does NOT fail the binding: the study exists and is
        governed either way, and a catalogue this deployment has not imported is
        an operator fact, not a reason to refuse an identity. What must not
        happen is silence — the outcome rides on the receipt's evidence refs,
        and the mapping context now blocks every group it could not search.
        """
        refs: list[str] = []
        for catalogue in PLATFORM_REQUIRED_CT_CATALOGUES:
            try:
                package_uid = CTPackageRepository().latest_standard_uid(catalogue, settings.cdisc_library_name)
                if not package_uid:
                    refs.append(f"osb-standard-version-absent:{catalogue}")
                    continue
                selection = call_in_ambient_transaction(
                    StudyStandardVersionService().create,
                    study_uid=native_identity,
                    study_standard_version_input=StudyStandardVersionInput(
                        ct_package_uid=package_uid,
                        description="Selected at platform native-root creation for governed candidate mapping",
                    ),
                )
                refs.append(f"osb-standard-version:{selection.uid}:{package_uid}")
            except Exception as error:  # noqa: BLE001 - recorded, never raised
                refs.append(f"osb-standard-version-failed:{catalogue}:{type(error).__name__}")
        return refs

    def publish(self, result: dict[str, Any]) -> None:
        if not self.actor_subject:
            raise NativeIdentityCommandError("IDENTITY_AUDIT_ACTOR_MISSING", "Requesting actor was not retained.", 500)
        receipt = result["receipt"]
        event = {
            "tenantId": self.tenant_id,
            "platformStudyId": self.platform_study_id,
            "nativeStudyId": receipt["nativeIdentity"],
            "action": "PLATFORM_NATIVE_IDENTITY_PUBLISHED",
            "receiptId": receipt["receiptId"],
            "actorSubject": self.actor_subject,
            "outcome": "succeeded",
        }
        if self.requested_by:
            event["requestedBy"] = self.requested_by
        audit_id = str(uuid4())
        rows, _ = db.cypher_query(
            """CREATE (effect:PlatformNativeIdentityEffect {
                 intent_id: $intent_id, tenant_id: $tenant_id,
                 platform_study_id: $platform_study_id, namespace: $namespace,
                 object_type: $object_type, idempotency_key: $idempotency_key,
                 intent_hash_value: $intent_hash_value, native_study_id: $native_study_id,
                 effect_type: $effect_type, creation_effect_id: $creation_effect_id,
                 receipt_json: $receipt_json, signed_envelope_json: $envelope_json,
                 published_at: datetime()})
               CREATE (audit:PlatformNativeIdentityAudit {
                 audit_id: $audit_id, event_hash: $event_hash, tenant_id: $tenant_id,
                 platform_study_id: $platform_study_id, native_study_id: $native_study_id,
                 action: 'PLATFORM_NATIVE_IDENTITY_PUBLISHED', actor_subject: $actor_subject,
                 receipt_id: $receipt_id, outcome: 'succeeded', created_at: datetime()})
               CREATE (audit)-[:AUDITS_EFFECT]->(effect)
               RETURN effect.intent_id""",
            {
                "intent_id": receipt["intentId"],
                "tenant_id": receipt["tenantId"],
                "platform_study_id": receipt["platformStudyId"],
                "namespace": receipt["namespace"],
                "object_type": receipt["objectType"],
                "idempotency_key": receipt["idempotencyKey"],
                "intent_hash_value": result["intentHashValue"],
                "native_study_id": receipt["nativeIdentity"],
                "effect_type": receipt["effectType"],
                "creation_effect_id": receipt["creationEffectId"],
                "receipt_json": canonical_json(receipt),
                "envelope_json": canonical_json(result["signedReceiptEnvelope"]),
                "audit_id": audit_id,
                "event_hash": canonical_hash(event),
                "actor_subject": self.actor_subject,
                "receipt_id": receipt["receiptId"],
            },
        )
        if not rows:
            raise NativeIdentityCommandError("IDENTITY_PUBLICATION_FAILED", "OSB identity publication failed.", 500)
        if self.requested_by:
            self._record_requested_by(
                self.requested_by,
                "MATCH (target:PlatformNativeIdentityAudit {audit_id: $audit_id})",
                {"audit_id": audit_id},
            )


class Neo4jOsbNativeIdentityStoreV1:
    def __init__(self, *, require_enforced_uniqueness: bool = False) -> None:
        # The governed route sets this: a NEW identity effect is admitted only
        # while the database enforces NATIVE_IDENTITY_CONSTRAINTS. A replay of a
        # published intent is still answered, since it writes nothing.
        self.require_enforced_uniqueness = require_enforced_uniqueness

    @staticmethod
    def _uniqueness_gaps() -> tuple[str, ...]:
        # Read as its own statement before the write transaction opens; an
        # unreadable answer refuses new effects by name, never admits them.
        try:
            return tuple(native_identity_uniqueness_gaps())
        except Exception as error:  # noqa: BLE001 - becomes a named refusal of new effects
            return (f"(SHOW CONSTRAINTS unreadable: {type(error).__name__})",)

    def serializable(
        self,
        tenant_id: str,
        platform_study_id: str,
        callback: Callable[[Neo4jOsbNativeIdentityTransactionV1], T],
    ) -> T:
        gaps = self._uniqueness_gaps() if self.require_enforced_uniqueness else ()
        with db.transaction:
            db.cypher_query(
                """MERGE (lock:PlatformNativeIdentityLock {key: $key})
                   ON CREATE SET lock.created_at = datetime(), lock.revision = 0
                   SET lock.revision = lock.revision + 1, lock.touched_at = datetime()
                   RETURN lock.revision""",
                {"key": f"{tenant_id}|{platform_study_id}"},
            )
            return callback(Neo4jOsbNativeIdentityTransactionV1(tenant_id, platform_study_id, gaps))


__all__ = [
    "NATIVE_IDENTITY_CONSTRAINTS",
    "Neo4jOsbNativeIdentityStoreV1",
    "ensure_native_identity_schema",
    "native_identity_capabilities",
]

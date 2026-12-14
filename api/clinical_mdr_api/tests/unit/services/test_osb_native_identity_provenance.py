"""Who asked for an OSB root, and one binding per study.

Runs the real Neo4jOsbNativeIdentityTransactionV1 and store against recording
graph doubles: no database, no network.
"""

# exact == [] / == {} comparisons are the assertion
# pylint: disable=use-implicit-booleaness-not-comparison

from __future__ import annotations

import ast
import asyncio
import hashlib
import re
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import canonical_json
from clinical_mdr_api.generated.platform_contracts.native_identity_command_processor_v1 import (
    NativeIdentityCommandError,
    NativeIdentityCommandProcessorV1,
    NativeIdentityPrincipalV1,
    platform_identity_hash,
)
from clinical_mdr_api.routers.integrations import native_identity as route
from clinical_mdr_api.services.integrations import native_identity
from clinical_mdr_api.services.integrations.canonical_json import canonical_hash
from clinical_mdr_api.tests.unit.services.test_osb_native_identity_binding import (
    StubPublisher,
)

API_ROOT = Path(__file__).parents[4]
TENANT = "11111111-1111-4111-8111-111111111111"
STUDY = "22222222-2222-4222-8222-222222222222"
NATIVE = "Study_000099"
WORKER = "service:accuratrial-control-worker"
REQUESTED_BY = {
    "subject": "edc:26",
    "createDecisionId": "33333333-3333-4333-8333-333333333333",
    "registrationHash": "sha256:" + "a" * 64,
}
REQUESTED_BY_REFS = [
    "requested-by-create-decision:33333333-3333-4333-8333-333333333333",
    "requested-by-registration:sha256:" + "a" * 64,
    "requested-by-subject:edc:26",
]
STANDARDS_REFS = [
    "osb-standard-version:StudyStandardVersion_000001:pkg-DDF-CT",
    "osb-standard-version:StudyStandardVersion_000002:pkg-SDTM-CT",
    "osb-standard-version:StudyStandardVersion_000003:pkg-CDASH-CT",
]
# sha256 of the canonical create-or-bind result (receipt, signed envelope, intent
# hash) that HEAD b4302bec, before requestedBy existed, produced for this exact
# double run. An intent without requestedBy must keep producing these bytes.
HEAD_RESULT_SHA256 = "87d79be359e9d7c3978e163c47ecae7b4d764e0f1582910c8c78798dbac0f607"


class CreateGraph:
    """Answers the statements of one governed create; records every one."""

    def __init__(
        self, constraints: list[list[Any]] | None = None, first_actions: int = 1
    ):
        self.writes: list[tuple[str, dict[str, Any]]] = []
        self.constraints = constraints or []
        self.first_actions = first_actions
        self.published: list[Any] | None = None

    @property
    def transaction(self):
        @contextmanager
        def transaction():
            yield

        return transaction()

    def cypher_query(self, query: str, params: dict[str, Any] | None = None):
        text = " ".join(query.split())
        params = params or {}
        self.writes.append((text, params))
        answers = (
            ("SHOW CONSTRAINTS", lambda: self.constraints),
            ("MERGE (lock:PlatformNativeIdentityLock", lambda: [[1]]),
            (
                "RETURN e.intent_hash_value",
                lambda: [self.published] if self.published else [],
            ),
            ("RETURN binding.binding_id, binding.native_study_id", list),
            ("RETURN 1 LIMIT 1", lambda: [[1]]),
            ("retired IS NOT NULL", lambda: [[False, None]]),
            ("RETURN platform.binding_id, native.binding_id", lambda: [[None, None]]),
            (
                "CREATE (binding:PlatformNativeStudyBinding",
                lambda: [[params["binding_id"]]],
            ),
            ("RETURN effect.intent_id", lambda: [[params["intent_id"]]]),
            ("(target:StudyAction:Create)", lambda: [[self.first_actions]]),
            ("SET target.requested_by_subject", lambda: [[1]]),
        )
        for marker, answer in answers:
            if marker in text:
                return answer(), None
        raise AssertionError(f"unexpected statement: {text}")

    def statements(self, marker: str) -> list[tuple[str, dict[str, Any]]]:
        return [(text, params) for text, params in self.writes if marker in text]


@pytest.fixture(name="graph")
def fixture_graph(monkeypatch):
    graph = CreateGraph()
    counter = iter(range(1, 1000))
    selections = iter(range(1, 100))
    created: list[str] = []

    def create(_input, platform_study_id):
        created.append(platform_study_id)
        return SimpleNamespace(uid=NATIVE)

    monkeypatch.setattr(native_identity, "db", graph)
    monkeypatch.setattr(
        native_identity,
        "uuid4",
        lambda: f"00000000-0000-4000-8000-{next(counter):012d}",
    )
    monkeypatch.setattr(
        native_identity,
        "read_current_study_head",
        lambda _uid, query: {"nativeVersion": "draft", "nativeStatus": "DRAFT"},
    )
    monkeypatch.setattr(
        native_identity, "StudyService", lambda: SimpleNamespace(create=create)
    )
    monkeypatch.setattr(
        native_identity,
        "CTPackageRepository",
        lambda: SimpleNamespace(
            latest_standard_uid=lambda catalogue, _library: f"pkg-{catalogue.replace(' ', '-')}"
        ),
    )
    monkeypatch.setattr(
        native_identity,
        "call_in_ambient_transaction",
        lambda *_args, **_kwargs: SimpleNamespace(
            uid=f"StudyStandardVersion_{next(selections):06d}"
        ),
    )
    monkeypatch.setattr(
        native_identity,
        "StudyStandardVersionService",
        lambda: SimpleNamespace(create=None),
    )
    graph.created = created
    return graph


def _intent(initial: dict[str, Any] | None = None) -> dict[str, Any]:
    statement = {
        "contractVersion": "1.0.0",
        "intentId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "tenantId": TENANT,
        "platformStudyId": STUDY,
        "targetSystem": "osb",
        "namespace": "accuratrials-osb",
        "objectType": "study-draft-root",
        "requestedInitialState": initial
        or {"operation": "create", "projectNumber": "P-1"},
        "expectedAbsence": True,
        "commandId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "idempotencyKey": "osb-create-1",
        "actorSubject": WORKER,
        "purpose": "external-identity-create-intent",
        "expiresAt": "2099-12-31T23:59:59.000Z",
    }
    return {
        **statement,
        "intentHash": platform_identity_hash(
            statement, "ExternalIdentityCreateIntentV1@1.0.0"
        ),
    }


def _with_requested_by(value: Any = None) -> dict[str, Any]:
    return _intent(
        {
            "operation": "create",
            "projectNumber": "P-1",
            "requestedBy": REQUESTED_BY if value is None else value,
        }
    )


def _process(
    intent: dict[str, Any], *, require_enforced_uniqueness: bool = False
) -> dict[str, Any]:
    processor = NativeIdentityCommandProcessorV1(
        target_system="osb",
        producer_service="osb.package",
        namespaces=("accuratrials-osb",),
        object_types=("study-draft-root",),
        allowed_roles=("Admin.Write", "Study.Write", "service"),
        store=native_identity.Neo4jOsbNativeIdentityStoreV1(
            require_enforced_uniqueness=require_enforced_uniqueness
        ),
        publisher=StubPublisher(),
        clock=lambda: datetime(2026, 12, 13, 22, 0, tzinfo=UTC),
        new_uuid=lambda: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    )
    principal = NativeIdentityPrincipalV1(
        tenant_id=TENANT,
        study_ids=(STUDY,),
        subject=WORKER,
        human_subject=None,
        actor_chain=({"subject": WORKER, "type": "service"},),
        roles=("Study.Write", "service"),
        purpose="workflow-orchestration",
        capabilities=("native-identity:bind",),
    )
    return processor.process(intent, principal)


# --- requestedBy: stored, returned, provenance only ---------------------------


def test_requested_by_is_stored_on_binding_audit_and_first_study_action_and_returned(
    graph,
):
    result = _process(_with_requested_by())

    binding = graph.statements("CREATE (binding:PlatformNativeStudyBinding")[0][1]
    audit = graph.statements("CREATE (audit:PlatformNativeIdentityAudit")[0][1]
    recorded = graph.statements("SET target.requested_by_subject")
    stored = {
        "requested_by_subject": "edc:26",
        "requested_by_create_decision_id": REQUESTED_BY["createDecisionId"],
        "requested_by_registration_hash": REQUESTED_BY["registrationHash"],
    }
    assert [text.split(" SET ")[0] for text, _ in recorded] == [
        "MATCH (target:PlatformNativeStudyBinding {binding_id: $binding_id})",
        "MATCH (:StudyRoot {uid: $study_uid})-[:AUDIT_TRAIL]->(target:StudyAction:Create)-[:AFTER]->(:StudyValue)",
        "MATCH (target:PlatformNativeIdentityAudit {audit_id: $audit_id})",
    ]
    assert recorded[0][1] == {"binding_id": binding["binding_id"], **stored}
    assert recorded[1][1] == {"study_uid": NATIVE, **stored}
    assert recorded[2][1] == {"audit_id": audit["audit_id"], **stored}
    # The audit hash binds who asked; the actor of every write stays the service.
    assert audit["event_hash"] == canonical_hash(
        {
            "tenantId": TENANT,
            "platformStudyId": STUDY,
            "nativeStudyId": NATIVE,
            "action": "PLATFORM_NATIVE_IDENTITY_PUBLISHED",
            "receiptId": result["receipt"]["receiptId"],
            "actorSubject": WORKER,
            "outcome": "succeeded",
            "requestedBy": REQUESTED_BY,
        }
    )
    assert binding["actor_subject"] == WORKER and audit["actor_subject"] == WORKER
    # Returned inside the signed receipt, within the closed receipt contract.
    assert result["receipt"]["evidenceRefs"] == sorted(
        [*STANDARDS_REFS, f"osb-study:{NATIVE}", *REQUESTED_BY_REFS]
    )
    assert set(result["receipt"]) <= {
        "contractVersion",
        "receiptId",
        "intentId",
        "tenantId",
        "platformStudyId",
        "targetSystem",
        "namespace",
        "objectType",
        "nativeIdentity",
        "nativeVersion",
        "effectType",
        "creationEffectId",
        "idempotencyKey",
        "targetStateHash",
        "createIntentHash",
        "previousBindingId",
        "evidenceRefs",
        "producedAt",
    }
    assert result["signedReceiptEnvelope"]["payloadHash"] == platform_identity_hash(
        result["receipt"], "NativeIdentityBindingReceiptV1@1.0.0"
    )


def test_an_intent_without_requested_by_gives_todays_bytes(graph):
    result = _process(_intent())

    assert (
        hashlib.sha256(canonical_json(result).encode("utf-8")).hexdigest()
        == HEAD_RESULT_SHA256
    )
    assert result["receipt"]["evidenceRefs"] == sorted(
        [*STANDARDS_REFS, f"osb-study:{NATIVE}"]
    )
    assert graph.statements("requested_by") == []
    assert len(graph.writes) == 9  # the same nine statements HEAD issued
    audit = graph.statements("CREATE (audit:PlatformNativeIdentityAudit")[0][1]
    assert audit["event_hash"] == canonical_hash(
        {
            "tenantId": TENANT,
            "platformStudyId": STUDY,
            "nativeStudyId": NATIVE,
            "action": "PLATFORM_NATIVE_IDENTITY_PUBLISHED",
            "receiptId": result["receipt"]["receiptId"],
            "actorSubject": WORKER,
            "outcome": "succeeded",
        }
    )


@pytest.mark.parametrize(
    "value",
    [
        {**REQUESTED_BY, "role": "admin"},
        {
            key: value
            for key, value in REQUESTED_BY.items()
            if key != "registrationHash"
        },
        {**REQUESTED_BY, "createDecisionId": "decision-1"},
        {**REQUESTED_BY, "registrationHash": "a" * 64},
        {**REQUESTED_BY, "subject": ""},
        {**REQUESTED_BY, "subject": " edc:26"},
        {**REQUESTED_BY, "subject": "edc:26\n"},
        {**REQUESTED_BY, "subject": 26},
        "edc:26",
        [],
    ],
)
def test_a_malformed_requested_by_is_refused_before_anything_is_created(graph, value):
    with pytest.raises(NativeIdentityCommandError) as error:
        _process(_with_requested_by(value))
    assert (error.value.code, error.value.status_code) == (
        "IDENTITY_REQUESTED_BY_INVALID",
        422,
    )
    assert graph.created == []
    assert graph.statements("CREATE (") == [] and graph.statements("SET target") == []


def test_a_root_whose_first_study_action_is_not_exactly_one_records_nothing(graph):
    graph.first_actions = 0
    with pytest.raises(NativeIdentityCommandError) as error:
        _process(_with_requested_by())
    assert error.value.code == "IDENTITY_REQUESTED_BY_NOT_RECORDED"
    assert graph.statements("CREATE (effect:PlatformNativeIdentityEffect") == []


def _names_requested_by(node: ast.AST, names: set[str]) -> bool:
    if isinstance(node, ast.Attribute):
        return node.attr in names
    if isinstance(node, ast.keyword):
        return node.arg in names
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        text = node.value
        cypher = any(word in text for word in ("MATCH", "RETURN", "WHERE"))
        return any(
            text == name or text.startswith(f"{name}:") or (cypher and name in text)
            for name in names
        )
    return False


def test_requested_by_is_never_read_as_a_role_an_author_or_a_grant():
    """Only the identity store names the stored values; no other code reads them."""
    names = {
        "requestedBy",
        *(column for _, column, _ in native_identity._REQUESTED_BY_FIELDS),
        *(prefix for _, _, prefix in native_identity._REQUESTED_BY_FIELDS),
    }
    owner = API_ROOT / "clinical_mdr_api/services/integrations/native_identity.py"
    readers = [
        f"{path.relative_to(API_ROOT)}:{node.lineno}"
        for package in ("clinical_mdr_api", "common", "consumer_api", "extensions")
        for path in (API_ROOT / package).rglob("*.py")
        if "tests" not in path.parts and path != owner
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
        if _names_requested_by(node, names)
    ]
    assert readers == []


def test_the_capability_is_stated_to_a_bind_caller_only(monkeypatch):
    caller = SimpleNamespace(
        purpose="workflow-orchestration",
        capabilities={"native-identity:bind"},
        tenant_id=TENANT,
    )
    monkeypatch.setattr(route, "user", lambda: caller)
    assert route.get_native_study_root_capabilities() == {
        "ok": True,
        "data": {
            "contractVersion": "osb-native-identity-capabilities/1.0",
            "system": "osb",
            "namespace": "accuratrials-osb",
            "objectType": "study-draft-root",
            "capabilities": ["requested-by@1"],
        },
    }
    for field, value in (
        ("purpose", "protocol-read"),
        ("capabilities", {"study:read"}),
        ("tenant_id", ""),
    ):
        denied = SimpleNamespace(**{**vars(caller), field: value})
        monkeypatch.setattr(route, "user", lambda denied=denied: denied)
        with pytest.raises(HTTPException) as error:
            route.get_native_study_root_capabilities()
        assert error.value.status_code == 403
    mounted = next(
        item
        for item in route.router.routes
        if getattr(item, "path", None) == "/native-study-roots/capabilities"
    )
    assert route.platform_security in mounted.dependencies


# --- one binding per study: the constraint step and the admission guard -------


class SchemaGraph:
    """Nodes by label and the constraints Neo4j holds; answers the schema step."""

    def __init__(self, nodes: dict[str, list[dict[str, Any]]]):
        self.nodes = nodes
        self.constraints: dict[str, tuple[str, str, tuple[str, ...]]] = {}
        self.statements: list[str] = []

    def cypher_query(self, query: str, params: dict[str, Any] | None = None):
        del params
        self.statements.append(query)
        if query.startswith("SHOW CONSTRAINTS"):
            return [
                [
                    name,
                    "NODE_KEY" if kind == "NODE KEY" else "UNIQUENESS",
                    [label],
                    list(properties),
                ]
                for name, (kind, label, properties) in self.constraints.items()
            ], None
        created = re.fullmatch(
            r"CREATE CONSTRAINT (\w+) IF NOT EXISTS FOR \(n:(\w+)\) REQUIRE \(([^)]*)\) IS (NODE KEY|UNIQUE)",
            query,
        )
        if created:
            name, label, keys, kind = created.groups()
            properties = tuple(
                key.strip().removeprefix("n.") for key in keys.split(",")
            )
            self.constraints.setdefault(name, (kind, label, properties))
            return [], None
        label = re.match(r"MATCH \(n:`(\w+)`\)", query).group(1)
        properties = tuple(re.findall(r"n\.`(\w+)` IS (?:NOT )?NULL", query))
        rows = self.nodes.get(label, [])
        if "IS NULL" in query:
            return [
                [
                    sum(
                        1
                        for row in rows
                        if any(row.get(prop) is None for prop in properties)
                    )
                ]
            ], None
        keys: dict[tuple[Any, ...], int] = {}
        for row in rows:
            if all(row.get(prop) is not None for prop in properties):
                key = tuple(row[prop] for prop in properties)
                keys[key] = keys.get(key, 0) + 1
        shared = [copies for copies in keys.values() if copies > 1]
        return [[len(shared), sum(shared) or None]], None


def _seven_bindings() -> dict[str, list[dict[str, Any]]]:
    """The live graph's shape: seven governed bindings with their records."""
    nodes: dict[str, list[dict[str, Any]]] = {}
    for index in range(7):
        study, native = f"platform-{index}", f"Study_00000{index}"
        for label, row in (
            ("PlatformNativeIdentityLock", {"key": f"{TENANT}|{study}"}),
            (
                "PlatformNativeStudyPlatformKey",
                {"key": f"{TENANT}|{study}|accuratrials-osb|study-draft-root"},
            ),
            (
                "PlatformNativeStudyNativeKey",
                {"key": f"{TENANT}|accuratrials-osb|study-draft-root|{native}"},
            ),
            ("PlatformNativeStudyBinding", {"binding_id": f"binding-{index}"}),
            (
                "PlatformNativeIdentityEffect",
                {
                    "intent_id": f"intent-{index}",
                    "tenant_id": TENANT,
                    "namespace": "accuratrials-osb",
                    "object_type": "study-draft-root",
                    "idempotency_key": f"key-{index}",
                    "creation_effect_id": f"effect-{index}",
                },
            ),
            (
                "PlatformNativeIdentityAudit",
                {"audit_id": f"audit-{index}", "event_hash": f"sha256:{index}"},
            ),
        ):
            nodes.setdefault(label, []).append(row)
    return nodes


def _statements() -> list[str]:
    return [
        native_identity.native_identity_constraint_statement(*constraint)
        for constraint in native_identity.NATIVE_IDENTITY_CONSTRAINTS
    ]


def test_the_constraints_are_those_of_fork_migration_004():
    path = (
        API_ROOT.parent / "db_schema_migration/migrations/migration_accuratrial_004.py"
    )
    if not path.is_file():
        # The API test container mounts api/ only; the migration lives beside it.
        pytest.skip(f"fork migration not in this checkout: {path}")
    tree = ast.parse(path.read_text(encoding="utf-8"))
    queries = next(
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Assign) and node.targets[0].id == "queries"
    )
    assert _statements() == ast.literal_eval(queries.value)


def test_the_constraint_step_is_idempotent_on_a_graph_holding_seven_bindings():
    graph = SchemaGraph(_seven_bindings())
    before = {label: [dict(row) for row in rows] for label, rows in graph.nodes.items()}
    first = native_identity.ensure_native_identity_schema(graph.cypher_query)
    created = dict(graph.constraints)
    first_issued = [
        statement
        for statement in graph.statements
        if statement.startswith("CREATE CONSTRAINT")
    ]
    graph.statements.clear()
    second = native_identity.ensure_native_identity_schema(graph.cypher_query)
    second_issued = [
        statement
        for statement in graph.statements
        if statement.startswith("CREATE CONSTRAINT")
    ]

    expected = {
        name: "enforced" for name, *_ in native_identity.NATIVE_IDENTITY_CONSTRAINTS
    }
    assert first == expected and second == expected
    assert graph.constraints == created and len(created) == 9
    assert first_issued == second_issued == _statements()
    assert all(" IF NOT EXISTS " in statement for statement in first_issued)
    assert graph.nodes == before  # the seven bindings and their records are untouched
    assert native_identity.native_identity_uniqueness_gaps(graph.cypher_query) == []


def test_the_constraint_step_reports_a_violation_by_name_and_creates_the_rest(caplog):
    nodes = _seven_bindings()
    nodes["PlatformNativeStudyPlatformKey"].append(
        dict(nodes["PlatformNativeStudyPlatformKey"][0])
    )
    nodes["PlatformNativeIdentityEffect"][3].pop("creation_effect_id")
    graph = SchemaGraph(nodes)

    report = native_identity.ensure_native_identity_schema(graph.cypher_query)

    assert (
        report.pop("constraint_PlatformNativeStudyPlatformKey_key")
        == "violated: 2 node(s) share 1 key value(s)"
    )
    assert report.pop("constraint_PlatformNativeIdentityEffect_creation_scope") == (
        "violated: 1 node(s) lack tenant_id, creation_effect_id"
    )
    assert set(report.values()) == {"enforced"}
    assert "constraint_PlatformNativeStudyPlatformKey_key" not in graph.constraints
    assert (
        "OSB_NATIVE_IDENTITY_CONSTRAINT_NOT_ENFORCED constraint_PlatformNativeStudyPlatformKey_key violated"
        in caplog.text
    )
    assert native_identity.native_identity_uniqueness_gaps(graph.cypher_query) == [
        "constraint_PlatformNativeStudyPlatformKey_key",
        "constraint_PlatformNativeIdentityEffect_creation_scope",
    ]


def test_an_unreadable_constraint_list_is_reported_not_assumed():
    def query(statement: str, params: dict[str, Any] | None = None):
        del params
        if statement.startswith("SHOW CONSTRAINTS"):
            raise PermissionError("no SHOW CONSTRAINT privilege")
        return [[0, None]], None

    report = native_identity.ensure_native_identity_schema(query)
    assert set(report.values()) == {"unverified: PermissionError"}


def _all_constraints() -> list[list[Any]]:
    return [
        [
            name,
            "NODE_KEY" if kind == "NODE KEY" else "NODE_PROPERTY_UNIQUENESS",
            [label],
            list(reversed(properties)),
        ]
        for name, label, properties, kind in native_identity.NATIVE_IDENTITY_CONSTRAINTS
    ]


def test_the_governed_store_creates_no_root_while_uniqueness_is_not_enforced(graph):
    graph.constraints = _all_constraints()[1:]
    with pytest.raises(NativeIdentityCommandError) as error:
        _process(_with_requested_by(), require_enforced_uniqueness=True)
    assert (error.value.code, error.value.status_code) == (
        "IDENTITY_UNIQUENESS_NOT_ENFORCED",
        503,
    )
    assert "constraint_PlatformNativeIdentityLock_key" in str(error.value)
    assert graph.created == [] and graph.statements("CREATE (") == []
    # The SHOW is its own statement, before the write transaction's lock.
    assert (
        graph.writes[0][0].startswith("SHOW CONSTRAINTS")
        and "PlatformNativeIdentityLock" in graph.writes[1][0]
    )


def test_the_governed_store_still_answers_a_replay_while_uniqueness_is_not_enforced(
    graph,
):
    published = _process(_intent())
    graph.writes.clear()
    graph.published = [
        published["intentHashValue"],
        canonical_json(published["receipt"]),
        canonical_json(published["signedReceiptEnvelope"]),
    ]
    replay = _process(_intent(), require_enforced_uniqueness=True)
    assert replay["replay"] is True and replay["receipt"] == published["receipt"]
    assert graph.statements("CREATE (") == []


def test_the_governed_store_creates_when_every_constraint_is_enforced(graph):
    graph.constraints = _all_constraints()
    result = _process(_with_requested_by(), require_enforced_uniqueness=True)
    assert result["receipt"]["nativeIdentity"] == NATIVE and graph.created == [STUDY]


def test_the_governed_route_requires_enforced_uniqueness():
    assert route.processor.store.require_enforced_uniqueness is True


@pytest.mark.parametrize(
    "switch,expected",
    [
        ("governed_study_creation_enabled", 1),
        ("review_workspace_identity_enabled", 1),
        ("native_identity_endpoint_enabled", 1),
        (None, 0),
    ],
)
def test_startup_creates_the_constraints_wherever_identity_can_be_written(
    monkeypatch, switch, expected
):
    from clinical_mdr_api import main  # pylint: disable=import-outside-toplevel

    calls = []
    for name in (
        "governed_study_creation_enabled",
        "review_workspace_identity_enabled",
        "native_identity_endpoint_enabled",
        "platform_commands_prototype_enabled",
        "governed_candidates_enabled",
        "oauth_enabled",
    ):
        monkeypatch.setattr(main.settings, name, name == switch)
    monkeypatch.setattr(
        native_identity,
        "ensure_native_identity_schema",
        lambda: calls.append("ensure") or {},
    )
    monkeypatch.setattr(main.neomodel_db, "cypher_query", lambda _query: ([[0]], None))

    async def start_and_stop():
        async with main.lifespan(main.app):
            pass

    asyncio.run(start_and_stop())
    assert len(calls) == expected

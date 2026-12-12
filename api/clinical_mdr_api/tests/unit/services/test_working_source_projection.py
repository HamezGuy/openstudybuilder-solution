from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import (
    canonical_json,
    sha256_bytes,
)
from clinical_mdr_api.routers.studies import study_activity_schedule as routes
from clinical_mdr_api.services.studies.working_schedule_links import selected_placements
from clinical_mdr_api.services.studies.working_source_projection import (
    ChunkWrite,
    ProjectionWrite,
    WorkingProjection,
    source_identity,
)
from common.auth.models import WorkingSourceProjectionScope

SCOPE = {
    "platformStudyId": "project",
    "semanticTenantId": "csl-tenant",
    "semanticStudyId": "csl-study",
    "osbStudyUid": "Study_1",
}


def digest(value):
    return sha256_bytes(canonical_json(value))


class MemoryStore:
    def __init__(self):
        self.chunks, self.editions, self.version = {}, {}, 0
        self.active = True
        self.draft = True

    def write_locked(self, _uid, action):
        backup = deepcopy((self.chunks, self.editions, self.version))
        try:
            return action()
        except Exception:
            self.chunks, self.editions, self.version = backup
            raise

    def scope(self, uid):
        if uid != SCOPE["osbStudyUid"] or not self.active:
            return None
        current = self.editions.get(self.version, {})
        return dict(
            bindingId="binding",
            isDraft=self.draft,
            platformStudyId="project",
            tenantId="tenant",
            generation=self.version,
            digest=current.get("digest"),
            revision=current.get("cut", {}).get("revision"),
            semanticStudyId=current.get("semanticStudyId"),
            semanticTenantId=current.get("semanticTenantId"),
        )

    def edition(self, binding, generation):
        assert binding == "binding"
        row = deepcopy(self.editions.get(generation))
        if row:
            row.pop("members")
            row["draftScheduleIndex"] = {
                "version": "working-source-schedule-links/1",
                "materialized": "draft_schedule" in row,
            }
            row.pop("draft_schedule", None)
        return row

    def stage(self, binding, scope, chunk, rows):
        key = binding, scope.semanticStudyId, scope.semanticTenantId, chunk
        self.chunks.setdefault(
            key, [row.model_dump(exclude_unset=True) for row in rows]
        )

    def chunk_members(self, binding, scope, chunk, *, schedule_upgrade=False):
        from clinical_mdr_api.services.studies.schedule_occurrence_upgrade import (
            witness,
        )

        values = self.chunks.get(
            (binding, scope.semanticStudyId, scope.semanticTenantId, chunk), []
        )
        return [
            {
                "id": (chunk, i),
                "unit": row["unitId"],
                "kind": row["kind"],
                "status": row["sourceStatus"],
                "warnings": bool(row["warnings"]),
                "payloadHash": digest(row),
                **source_identity(row),
                **({"scheduleWitness": witness(row)} if schedule_upgrade else {}),
            }
            for i, row in enumerate(values)
        ]

    def previous_members(self, _binding, version):
        return sorted(
            deepcopy(self.editions.get(version, {}).get("members", [])),
            key=lambda row: row["unit"],
        )

    def begin_edition(self, scope, edition, edition_digest, actor):
        assert actor == "worker" and scope == self.scope("Study_1")
        version = self.version + 1
        self.editions[version] = dict(
            members=[],
            digest=edition_digest,
            semanticStudyId=edition.semanticStudyId,
            semanticTenantId=edition.semanticTenantId,
            cut=edition.cut.model_dump(),
        )
        return version

    def link(self, edition, members):
        self.editions[edition]["members"].extend(deepcopy(members))

    def publish(self, _binding, edition, summary):
        self.editions[edition].update(summary)
        self.version = edition

    def draft_schedule(
        self, _binding, generation, offset, limit, visit=None, activity=None, units=None
    ):
        links = self.editions[generation].get("draft_schedule")
        return (
            None
            if links is None
            else selected_placements(
                deepcopy(links.placements), offset, limit, visit, activity, units
            )
        )

    def visit_epoch(self, _binding, generation, unit):
        return next(
            (
                v
                for v in self.editions[generation]["draft_schedule"].visit_epochs
                if v["visitUnitId"] == unit
            ),
            None,
        )

    def store_draft_schedule(self, _binding, generation, placements):
        self.editions[generation]["draft_schedule"] = deepcopy(placements)

    def page(self, binding, generation, offset, limit, kinds):
        members = [
            r
            for r in self.previous_members(binding, generation)
            if not kinds or r["kind"] in kinds
        ]
        result = []
        for member in members[offset : offset + limit]:
            chunk, i = member["id"]
            row = self.chunks[
                (binding, SCOPE["semanticStudyId"], SCOPE["semanticTenantId"], chunk)
            ][i]
            result.append(
                {
                    "row": deepcopy(row),
                    "status": member["status"],
                    "originalStatus": row["sourceStatus"],
                    "payloadHash": member["payloadHash"],
                }
            )
        return result


def row(unit, kind="STUDY_VISIT", **changes):
    return {
        "unitId": unit,
        "kind": kind,
        **({"claimId": unit[6:]} if unit.startswith("claim:") else {}),
        "sourceStatus": "observed",
        "label": None,
        "fields": {"exact": "±3"},
        "evidence": [{"cell": "A:12"}],
        "warnings": [],
        **changes,
    }


def chunk(rows, **scope):
    body = {"bindingId": "binding", "scope": {**SCOPE, **scope}, "rows": rows}
    return digest(rows), ChunkWrite.model_validate(body)


def stage(service, rows):
    key, request = chunk(rows)
    return service.stage("Study_1", "tenant", key, request)


def manifest(
    chunks,
    expected,
    revision,
    active=(),
    withdrawn=(),
    *,
    entities=(),
    relationships=(),
    suppressed=(),
    held=None,
    passage_version=None,
    schedule_version=None,
    **scope,
):
    edition = {
        **SCOPE,
        **scope,
        "authority": "source-observation",
        "cut": {
            "revision": revision,
            "claimPackageHash": digest(revision),
            "activeClaimIds": list(active),
            **({"heldClaimIds": list(held)} if held is not None else {}),
            **({"reviewPassageVersion": passage_version} if passage_version else {}),
            **(
                {"scheduleOccurrenceVersion": schedule_version}
                if schedule_version
                else {}
            ),
            "activeEntityIds": list(entities),
            "activeRelationshipIds": list(relationships),
            "withdrawnClaimIds": list(withdrawn),
            "suppressedPriorDesignClaimIds": list(suppressed),
        },
        "chunks": chunks,
    }
    return ProjectionWrite.model_validate(
        {
            "edition": edition,
            "digest": digest(edition),
            "bindingId": "binding",
            "expectedGeneration": expected,
        }
    )


def put(service, req):
    return service.replace("Study_1", "tenant", "worker", req)


def test_unbound_pending_immutable_chunks_and_complete_cross_family_readback():
    store = MemoryStore()
    service = WorkingProjection(store)
    assert service.read("other", 0, 0)["status"] == "unbound"
    assert service.read("Study_1", 0, 0)["status"] == "awaiting-source"
    values = [
        row("claim:1"),
        row(
            "entity:1",
            "STUDY_ARM",
            exactQuote=" 50 mg ",
            fields={"text": "long" * 80000},
        ),
    ]
    first = stage(service, values)
    assert (
        stage(service, values) == first
        and len(store.chunks) == 1
        and not store.editions
    )
    second = stage(service, [row("relationship:1", "HAS_DOSE")])
    req = manifest(
        [first, second],
        0,
        "9223372036854775790",
        ["1"],
        entities=["1"],
        relationships=["1"],
    )
    head = put(service, req)
    assert (
        head["coverage"],
        head["total"],
        head["incomingTotal"],
        head["missing"],
        head["generation"],
    ) == ("ready", 3, 3, 0, 1)
    assert head["byKind"] == {"STUDY_VISIT": 1, "STUDY_ARM": 1, "HAS_DOSE": 1}
    assert service.read("Study_1", 0, 1, 1)["nextOffset"] == 1
    page = service.read("Study_1", 1, 2, 1)
    assert page["items"][0] == values[1] and page["itemProofs"][0][
        "payloadHash"
    ] == digest(values[1])
    assert service.read("Study_1", 0, 10, 1, schedule_only=True)["items"] == values[:1]
    assert put(service, req) == head and store.version == 1


def test_missing_staging_duplicate_units_stale_or_unsound_cut_keep_previous_head_and_rows():
    store = MemoryStore()
    service = WorkingProjection(store)
    a = stage(service, [row("claim:1"), row("claim:2")])
    req = manifest([a], 0, "1", ["1", "2"])
    head = put(service, req)
    duplicate = stage(service, [row("claim:1")])
    for bad in (
        manifest([a], 0, "2", ["1", "2"]),
        manifest([a, duplicate], 1, "2", ["1", "2"]),
        manifest([{"digest": digest("absent"), "count": 1}], 1, "2", []),
        manifest([a], 1, "0", ["1", "2"]),
        manifest([a], 1, "2", ["1"]),
        manifest([a], 1, "1", ["1"]),
    ):
        with pytest.raises(HTTPException):
            put(service, bad)
        assert service.read("Study_1", 0, 0) == head
        assert len(store.editions) == 1
    store.draft = False
    with pytest.raises(HTTPException):
        put(service, req)


def test_retains_missing_rows_all_families_withdraws_only_explicit_claims_and_reads_prior_generations():
    store = MemoryStore()
    service = WorkingProjection(store)
    original = [
        row("claim:old"),
        row("claim:missing", "ENDPOINT"),
        row("entity:arm", "ARM"),
    ]
    put(
        service,
        manifest(
            [stage(service, original)], 0, "10", ["old", "missing"], entities=["arm"]
        ),
    )
    active = ["missing", "new"]
    partial = put(service, manifest([], 1, "11", active, ["old"], entities=["arm"]))
    assert (
        partial["total"],
        partial["incomingTotal"],
        partial["retained"],
        partial["withdrawn"],
        partial["missing"],
    ) == (3, 0, 2, 1, 3)
    assert partial["coverage"] == "partial" and partial[
        "retainedSourceDigest"
    ].startswith("sha256:")
    page = service.read("Study_1", 0, 20, 2)
    assert sorted((r["unitId"], r["sourceStatus"]) for r in page["items"]) == [
        ("claim:missing", "retained"),
        ("claim:old", "withdrawn"),
        ("entity:arm", "retained"),
    ]

    def prior_hash(r):
        return digest(next(old for old in original if old["unitId"] == r["unitId"]))

    assert partial["retainedSourceDigest"] == sha256_bytes(
        "".join(
            canonical_json([r["unitId"], r["sourceStatus"], prior_hash(r)]) + "\n"
            for r in page["items"]
        )
    )
    assert service.read("Study_1", 0, 20, 1)["items"][0]["sourceStatus"] == "observed"
    next_page = stage(service, [row("claim:new"), original[1]])
    repaired = put(
        service, manifest([next_page], 2, "11", active, ["old"], entities=["arm"])
    )
    assert (repaired["generation"], repaired["missing"], repaired["retained"]) == (
        3,
        1,
        1,
    )
    changed = stage(
        service,
        [row("claim:new", fields={"wrong": 25}), row("other:new", "OTHER_DESIGN")],
    )
    with pytest.raises(HTTPException, match="REPLAY_DIFFERS"):
        put(service, manifest([changed], 3, "11", active, ["old"], entities=["arm"]))
    assert store.version == 3
    with pytest.raises(HTTPException, match="GENERATION_NOT_FOUND"):
        service.read("Study_1", 0, 0, 25)


def test_modified_or_missing_stored_row_is_detected_even_when_manifest_reports_success():
    store = MemoryStore()
    service = WorkingProjection(store)
    first = stage(service, [row("claim:1")])
    put(service, manifest([first], 0, "1", ["1"]))
    saved = next(iter(store.chunks.values()))
    saved[0]["fields"]["exact"] = "wrong"
    with pytest.raises(HTTPException, match="PAGE_DIGEST_DIFFERS"):
        service.read("Study_1", 0, 1)
    with (
        patch.object(store, "page", return_value=[]),
        pytest.raises(HTTPException, match="PAGE_INCOMPLETE"),
    ):
        service.read("Study_1", 0, 1)


def test_only_verified_source_and_destination_can_stage_or_publish_no_cross_tenant_first_writer():
    store = MemoryStore()
    service = WorkingProjection(store)
    signed = WorkingSourceProjectionScope(
        **SCOPE, cslBindingId="csl-receipt", osbBindingId="osb-receipt"
    )
    claims = SimpleNamespace(
        working_source_projection_scope=signed,
        sub="worker",
        tenant_id="tenant",
        subject_type="service",
        purpose="workflow-orchestration",
        study_ids=["Study_1"],
        capabilities=["study:write"],
    )
    identity = SimpleNamespace(authentication_verified=True, access_token_claims=claims)
    key, batch = chunk([row("claim:1")])
    req = manifest([{"digest": key, "count": 1}], 0, "1", ["1"])
    with (
        patch.object(routes, "auth", return_value=identity),
        patch.object(routes, "assert_study_uid_visible") as visible,
    ):
        for scope in (
            None,
            *(signed.model_copy(update={name: "wrong"}) for name in SCOPE),
        ):
            with patch.object(claims, "working_source_projection_scope", scope):
                for call in (
                    lambda: routes.stage_working_source_projection(
                        "Study_1", key, batch, service
                    ),
                    lambda: routes.put_working_source_projection(
                        "Study_1", req, service
                    ),
                ):
                    with pytest.raises(HTTPException) as err:
                        call()
                    assert err.value.status_code == 403
            assert not store.chunks and not store.editions
        with patch.object(claims, "tenant_id", "other"), pytest.raises(HTTPException):
            routes.stage_working_source_projection("Study_1", key, batch, service)
        assert (
            routes.stage_working_source_projection("Study_1", key, batch, service)[
                "count"
            ]
            == 1
        )
        assert (
            routes.put_working_source_projection("Study_1", req, service)["total"] == 1
        )
        assert (
            routes.get_working_source_projection("Study_1", service)["items"][0][
                "unitId"
            ]
            == "claim:1"
        )
        assert routes.get_working_source_schedule("Study_1", service)["total"] == 1
        visible.assert_called_with("Study_1")


def test_malformed_head_or_incomplete_prior_generation_cannot_be_treated_as_converged():
    store = MemoryStore()
    service = WorkingProjection(store)
    put(service, manifest([stage(service, [row("claim:1")])], 0, "1", ["1"]))
    store.editions[1]["total"] = 9
    with pytest.raises(HTTPException, match="HEAD_ACCOUNTING_DIFFERS"):
        service.read("Study_1", 0, 0)
    store.editions[1]["total"] = 1
    with (
        patch.object(store, "previous_members", return_value=[]),
        pytest.raises(HTTPException, match="PREVIOUS_MEMBERS_INCOMPLETE"),
    ):
        put(service, manifest([], 1, "2", ["1"]))
    assert store.version == 1 and len(store.editions) == 1


def test_inconsistent_coverage_or_repeated_members_cannot_hide_a_missing_row():
    store = MemoryStore()
    service = WorkingProjection(store)
    chunk_a = stage(service, [row("claim:a"), row("claim:b")])
    put(service, manifest([chunk_a], 0, "1", ["a", "b"]))
    for changes in (
        {"missing": 3},
        {"missingByUnitKind": {"claim": -1, "entity": 1}},
        {"coverage": "partial"},
        {"outOfScope": -1},
        {"outOfScope": 1},
        {"incomingTotal": 1},
        {"rowsWithWarnings": 1, "coverage": "ready"},
    ):
        with (
            patch.dict(store.editions[1], changes),
            pytest.raises(HTTPException, match="HEAD_ACCOUNTING_DIFFERS"),
        ):
            service.read("Study_1", 0, 0)
    with (
        patch.dict(store.editions[1]["scheduleSummary"], {"missing": 1}),
        pytest.raises(HTTPException, match="HEAD_ACCOUNTING_DIFFERS"),
    ):
        service.read("Study_1", 0, 0, schedule_only=True)
    first = store.page("binding", 1, 0, 1, [])[0]
    with (
        patch.object(store, "page", return_value=[first, first]),
        pytest.raises(HTTPException, match="PAGE_INCOMPLETE"),
    ):
        service.read("Study_1", 0, 2)
    previous = store.previous_members("binding", 1)[0]
    with (
        patch.object(store, "previous_members", return_value=[previous, previous]),
        pytest.raises(HTTPException, match="PREVIOUS_MEMBERS_INCOMPLETE"),
    ):
        put(service, manifest([], 1, "2", ["a", "b"]))
    assert store.version == 1 and len(store.editions) == 1


def test_later_revision_repairs_only_the_retained_fact_without_changing_history():
    store = MemoryStore()
    service = WorkingProjection(store)
    prior = row("claim:a", factId="f", revision=1, fields={"amount": 5})
    put(service, manifest([stage(service, [prior])], 0, "1", ["a"]))
    partial = put(service, manifest([], 1, "2", ["a"]))
    assert partial["retained"] == partial["missing"] == 1
    current = {**prior, "revision": 2, "fields": {"amount": 10}}
    for bad in ({**current, "revision": 1}, {**current, "factId": "another"}):
        with pytest.raises(HTTPException, match="DIFFERS"):
            put(service, manifest([stage(service, [bad])], 2, "2", ["a"]))
        assert store.version == 2
    repaired = put(service, manifest([stage(service, [current])], 2, "2", ["a"]))
    assert repaired["coverage"] == "ready" and repaired["generation"] == 3
    assert service.read("Study_1", 0, 1)["items"] == [current]
    history = service.read("Study_1", 0, 1, 2)
    assert history["items"] == [{**prior, "sourceStatus": "retained"}]
    assert history["itemProofs"] == [
        {
            "unitId": "claim:a",
            "originalStatus": "observed",
            "payloadHash": digest(prior),
        }
    ]


def test_claim_revision_and_design_only_graph_membership_hold_on_newer_package_revision():
    store = MemoryStore()
    service = WorkingProjection(store)
    original = row("claim:a", factId="f", revision=4)
    graph = row("entity:formerly-design", "ARM")
    put(
        service,
        manifest(
            [stage(service, [original, graph])],
            0,
            "1",
            ["a"],
            entities=["formerly-design"],
        ),
    )
    for altered, code in (
        ({**original, "revision": 3}, "REVISION_REGRESSED"),
        ({**original, "fields": {"day": 50}}, "CONTENT_DIFFERS"),
        ({**original, "factId": "unrelated"}, "FACT_IDENTITY_DIFFERS"),
    ):
        with pytest.raises(HTTPException, match=code):
            put(service, manifest([stage(service, [altered])], 1, "2", ["a"]))
        assert store.version == 1
    with pytest.raises(HTTPException, match="OUT_OF_DESIGN_SCOPE"):
        put(
            service,
            manifest(
                [stage(service, [row("entity:conduct", "ENCOUNTER")])], 1, "2", ["a"]
            ),
        )
    result = put(
        service,
        manifest(
            [stage(service, [{**original, "warnings": ["working mapping held"]}])],
            1,
            "2",
            ["a"],
            relationships=["new-design"],
        ),
    )
    assert result["outOfScope"] == 1 and result["missingByUnitKind"] == {
        "claim": 0,
        "entity": 0,
        "relationship": 1,
    }
    assert result["total"] == 1 and service.read("Study_1", 0, 10, 1)["total"] == 2


def test_positive_design_to_conduct_reclassification_is_hidden_only_from_current_edition():
    store = MemoryStore()
    service = WorkingProjection(store)
    put(
        service,
        manifest(
            [stage(service, [row("claim:was-design"), row("claim:unknown")])],
            0,
            "1",
            ["was-design", "unknown"],
        ),
    )
    current = put(service, manifest([], 1, "2", [], suppressed=["was-design"]))
    assert current["outOfScope"] == 1 and current["retained"] == 1
    assert [r["unitId"] for r in service.read("Study_1", 0, 100)["items"]] == [
        "claim:unknown"
    ]
    assert service.read("Study_1", 0, 100, 1)["total"] == 2
    with pytest.raises(ValueError):
        manifest([], 2, "3", ["was-design"], suppressed=["was-design"])


def test_claim_revision_pins_source_envelope_while_native_mapping_can_advance():
    service = WorkingProjection(MemoryStore())
    old = row(
        "claim:a",
        factId="f",
        revision=1,
        mapping={"sourceHash": digest("signed-envelope-a"), "target": "unresolved"},
    )
    put(service, manifest([stage(service, [old])], 0, "1", ["a"]))
    mapped = {**old, "mapping": {**old["mapping"], "target": "study-endpoint"}}
    assert (
        put(service, manifest([stage(service, [mapped])], 1, "2", ["a"]))["total"] == 1
    )
    with pytest.raises(HTTPException, match="CLAIM_REVISION_CONTENT_DIFFERS"):
        put(
            service,
            manifest(
                [
                    stage(
                        service,
                        [
                            {
                                **mapped,
                                "mapping": {"sourceHash": digest("different-subject")},
                            }
                        ],
                    )
                ],
                2,
                "3",
                ["a"],
            ),
        )
    assert service.store.version == 2


def held_observation(ident, *, quote=None, revision=1):
    return row(
        "review:" + ident,
        "sourceReview",
        claimId=ident,
        factId="fact-" + ident,
        revision=revision,
        exactQuote=quote,
        fields={
            "claimRevisionId": "revision-" + ident,
            "claimHash": digest("claim-" + ident),
            "factHash": digest("fact-" + ident),
            "packageVersionId": "original-package",
            "assertionType": "PROTOCOL_STATEMENT",
            "sourceText": "100 mg",
            "sourceFields": {"arm": "Arm A", "dose": "100 mg"},
            "sourceReview": {
                "disposition": "quarantined",
                "reason": "source_review_required",
                "grounding": {
                    "status": "exact" if quote else "mismatch",
                    "matchBasis": "verbatim" if quote else None,
                    "textSha256": sha256_bytes("100 mg") if quote else None,
                },
            },
        },
        warnings=["The original statement requires source review."],
    )


def test_cited_passage_enriches_only_a_verified_physical_span_on_an_unchanged_review():
    service = WorkingProjection(MemoryStore())
    observation = held_observation("pending")
    evidence = {
        "documentVersionId": "doc",
        "documentContentHash": digest("doc"),
        "sourceSpanRef": "span",
    }
    observation["evidence"] = [evidence]
    review = observation["fields"]["sourceReview"]
    review["grounding"]["sourceMapArtifactHash"] = digest("map")
    original = manifest([stage(service, [observation])], 0, "3", held=["pending"])
    put(service, original)
    prior = deepcopy(observation)
    text = "Absolute neutrophil count less than 1,500/\u00b5L at screening"
    passage = {
        "basis": "cited-physical-span",
        **evidence,
        "sourceMapArtifactHash": digest("map"),
        "text": text,
        "textSha256": sha256_bytes(text),
    }
    review["originalPassage"] = passage
    for replacement in (
        dict(passage, text=text.replace("\u00b5", "")),
        dict(passage, sourceSpanRef="other"),
    ):
        review["originalPassage"] = replacement
        with pytest.raises(ValueError, match="source proof"):
            chunk([observation])
    review["originalPassage"] = passage

    def edition(row, generation):
        return manifest(
            [stage(service, [row])],
            generation,
            "3",
            held=["pending"],
            passage_version="cited-physical-span/1",
        )

    with pytest.raises(HTTPException, match="SOURCE_CUT_REPLAY_DIFFERS"):
        put(service, edition(dict(observation, label="unrelated change"), 1))
    put(service, edition(observation, 1))
    updated = service.read("Study_1", 0, 10)["items"][0]
    assert updated["exactQuote"] is None and updated["fields"]["sourceText"] == "100 mg"
    assert updated["fields"]["sourceReview"]["originalPassage"] == passage
    assert service.read("Study_1", 0, 10, 1)["items"][0] == prior
    with pytest.raises(
        HTTPException, match="SOURCE_CUT_REVIEW_PASSAGE_VERSION_MISSING"
    ):
        put(service, manifest([stage(service, [prior])], 2, "3", held=["pending"]))


def test_exact_signed_block_member_repairs_only_its_held_quote_at_the_same_cut():
    service = WorkingProjection(MemoryStore())
    text = "E4. 1,500/µL at screening"
    span_range = f"23-{23 + len(text.encode('utf-16-le')) // 2}"
    original = held_observation("criterion")
    original["fields"]["sourceText"] = text
    original["warnings"] = [
        "SOURCE_REVIEW_REQUIRED",
        "SOURCE_QUOTATION_UNRESOLVED_REFERENCE",
    ]
    review = original["fields"]["sourceReview"]
    review["packageVersionId"] = original["fields"]["packageVersionId"]
    pins = {
        "documentVersionId": "D",
        "documentContentHash": digest("file"),
        "sourceMapArtifactHash": digest("map"),
    }
    review["grounding"] = {"status": "unresolved_reference", **pins}
    original["evidence"] = [
        {
            "documentVersionId": "D",
            "documentContentHash": digest("file"),
            "sourceSpanRef": "paragraph",
            "textRange": span_range,
            "page": 2,
        }
    ]
    active = row("claim:active", revision=1, factId="accepted")

    def edition(rows, generation):
        return manifest(
            [stage(service, rows)], generation, "3", ["active"], held=["criterion"]
        )

    first = put(service, edition([active, original], 0))
    improved = deepcopy(original)
    improved["exactQuote"] = text
    improved["warnings"] = ["SOURCE_REVIEW_REQUIRED"]
    improved["fields"]["sourceReview"]["grounding"] = {
        **pins,
        "status": "exact",
        "matchBasis": "verbatim",
        "textSha256": sha256_bytes(text),
        "targetKind": "span",
        "targetId": "paragraph",
        "semanticChunkId": "chunk",
        "memberProof": {
            "basis": "cited-block-member/1",
            "priorGrounding": review["grounding"],
            "page": 2,
            "blockRange": span_range,
            "sourceSpanRef": "paragraph",
            "blockHash": digest("block"),
        },
    }
    missing_proof = deepcopy(improved)
    del missing_proof["fields"]["sourceReview"]["grounding"]["memberProof"]
    negative_cases = (
        ([active, missing_proof], "SOURCE_CUT_REPLAY_DIFFERS"),
        ([active, dict(improved, label="rewritten")], "SOURCE_CUT_REPLAY_DIFFERS"),
        ([improved], "SOURCE_CUT_REPLAY_DIFFERS"),
        ([dict(active, label="unrelated"), improved], "CLAIM_REVISION_CONTENT_DIFFERS"),
        ([active, improved, row("artifact:extra")], "SOURCE_CUT_REPLAY_DIFFERS"),
    )
    for rows, reason in negative_cases:
        with pytest.raises(HTTPException, match=reason):
            put(service, edition(rows, 1))
        assert service.read("Study_1", 0, 0)["digest"] == first["digest"]
    for key, value in (
        ("page", 1),
        ("sourceSpanRef", "neighbor"),
        ("blockRange", "1-2"),
        ("priorGrounding", {**pins, "status": "mismatch"}),
    ):
        altered = deepcopy(improved)
        altered["fields"]["sourceReview"]["grounding"]["memberProof"][key] = value
        with pytest.raises(ValueError, match="physical block member proof"):
            chunk([altered])
    accepted = edition([active, improved], 1)
    assert put(service, accepted)["generation"] == 2
    assert put(service, accepted)["generation"] == 2

    def by_id(generation):
        return {
            r["unitId"]: r for r in service.read("Study_1", 0, 10, generation)["items"]
        }

    assert by_id(1)[original["unitId"]] == original
    assert by_id(2)[improved["unitId"]] == improved
    assert by_id(2)[active["unitId"]] == active
    with pytest.raises(HTTPException, match="SOURCE_CUT_REPLAY_DIFFERS"):
        put(service, edition([active, original], 2))


def test_source_review_upgrade_preserves_every_prior_observation_and_rejects_misattribution():
    service = WorkingProjection(MemoryStore())
    primary = row("claim:active", revision=1, factId="accepted")
    held = held_observation("pending")
    original = manifest([stage(service, [primary])], 0, "3", ["active"])
    assert "heldClaimIds" not in original.edition.model_dump()["cut"]
    put(service, original)
    for candidate in (
        [held],
        [dict(primary, label="changed"), held],
        [primary, row("artifact:spurious"), held],
    ):
        with pytest.raises(HTTPException, match="SOURCE_CUT_REPLAY_DIFFERS"):
            put(
                service,
                manifest(
                    [stage(service, candidate)], 1, "3", ["active"], held=["pending"]
                ),
            )
        assert service.read("Study_1", 0, 10)["items"] == [primary]
    with pytest.raises(HTTPException, match="SOURCE_REVIEW_CUT_DIFFERS"):
        put(
            service,
            manifest(
                [stage(service, [primary, held])], 1, "3", ["active"], held=["other"]
            ),
        )
    with pytest.raises(ValueError):
        manifest([], 1, "3", ["pending"], held=["pending"])
    with pytest.raises(ValueError):
        stage(service, [dict(held, exactQuote="100 mg")])
    with pytest.raises(ValueError):
        stage(
            service,
            [dict(held_observation("pending", quote="100 mg"), exactQuote="50 mg")],
        )
    accepted = manifest(
        [stage(service, [primary, held])], 1, "3", ["active"], held=["pending"]
    )
    put(service, accepted)
    state = put(service, accepted)
    assert state["generation"] == 2 and state["byKind"]["sourceReview"] == 1
    assert state["missingByUnitKind"]["review"] == 0 and state["rowsWithWarnings"] == 1
    assert (
        "review"
        not in service.read("Study_1", 0, 0, schedule_only=True)["missingByUnitKind"]
    )
    assert {r["unitId"]: r for r in service.read("Study_1", 0, 10)["items"]} == {
        r["unitId"]: r for r in [primary, held]
    }
    assert service.read("Study_1", 0, 10, 1)["items"] == [primary]
    with pytest.raises(HTTPException, match="SOURCE_CUT_REVIEW_INVENTORY_MISSING"):
        put(service, manifest([stage(service, [primary])], 2, "4", ["active"]))


def test_newer_cuts_preserve_review_evidence_and_separate_active_held_and_withdrawn_states():
    service = WorkingProjection(MemoryStore())
    primary = row("claim:dose", revision=1, factId="fact-dose")
    review = held_observation("dose", revision=2)
    put(service, manifest([stage(service, [primary])], 0, "1", ["dose"], held=[]))
    state = put(
        service,
        manifest([stage(service, [review])], 1, "2", [], held=["dose", "missing"]),
    )
    assert state["missingByUnitKind"]["review"] == 1 and state["retained"] == 1
    rows = {r["unitId"]: r for r in service.read("Study_1", 0, 10)["items"]}
    assert (
        rows["claim:dose"]["sourceStatus"] == "retained"
        and rows["review:dose"] == review
    )
    improved = held_observation("dose", quote="100 mg", revision=2)
    improved["fields"]["packageVersionId"] = "next-package"
    put(service, manifest([stage(service, [improved])], 2, "3", [], held=["dose"]))
    for bad in (
        held_observation("dose", revision=1),
        dict(improved, fields={**improved["fields"], "factHash": digest("changed")}),
    ):
        with pytest.raises(HTTPException, match="CLAIM_REVISION"):
            put(service, manifest([stage(service, [bad])], 3, "4", [], held=["dose"]))
    put(
        service,
        manifest(
            [stage(service, [dict(primary, revision=3)])], 3, "4", ["dose"], held=[]
        ),
    )
    rows = {r["unitId"]: r for r in service.read("Study_1", 0, 10)["items"]}
    assert rows["review:dose"] == {**improved, "sourceStatus": "withdrawn"}
    assert rows["claim:dose"]["sourceStatus"] == "observed"
    put(service, manifest([], 4, "5", [], held=[], suppressed=["dose"]))
    assert service.read("Study_1", 0, 10)["items"] == []


def test_draft_schedule_edges_resolve_only_within_the_original_and_keep_uncertainty_and_history():
    store = MemoryStore()
    service = WorkingProjection(store)

    def source(unit, family, original, **fields):
        return row(
            "claim:" + unit,
            family,
            label=unit,
            fields=fields,
            provenance={
                "primaryProvenanceId": "p",
                "citations": [
                    {
                        "provenanceId": "p",
                        "documentVersionId": "version-" + original,
                        "documentContentHash": digest(original),
                        "sourceSpanRef": "source-" + unit,
                    }
                ],
            },
        )

    rows = []
    for doc in ("A", "B"):
        rows.extend(
            [
                source(
                    "visit-" + doc,
                    "STUDY_VISIT",
                    doc,
                    visitId="V1",
                    planningPrerequisites={"contactMode": {"state": "missing"}},
                ),
                source(
                    "activity-" + doc, "STUDY_SOA_ACTIVITY", doc, activityId="measure"
                ),
                source(
                    "assignment-" + doc,
                    "STUDY_ACTIVITY_SCHEDULE",
                    doc,
                    visitId="V1",
                    activityId="measure",
                ),
            ]
        )
    rows += [
        source(
            "alternative",
            "STUDY_VISIT",
            "A",
            visitId="V1",
            planningPrerequisites={"contactMode": {"state": "conditional"}},
        ),
        source("missing", "STUDY_ACTIVITY_SCHEDULE", "B", visitId="unstated-elsewhere"),
        source(
            "unknown",
            "STUDY_ACTIVITY_SCHEDULE",
            "A",
            visitId="V1",
            activityId="measure",
        ),
    ]
    rows[-1]["provenance"]["citations"].append(
        deepcopy(rows[-1]["provenance"]["citations"][0])
    )
    req = manifest([stage(service, rows)], 0, "1", [r["claimId"] for r in rows])
    before = deepcopy(rows)
    head = put(service, req)
    assert head["draftScheduleIndex"]["materialized"]
    page = service.read_draft_placements("Study_1", 0, 10)
    assert page["basis"] == "native-draft-relationships" and page["total"] == 4
    placements = {p["assignmentUnitId"]: p for p in page["items"]}
    a, b = (placements["claim:assignment-" + doc] for doc in ("A", "B"))
    assert a["visit"]["state"] == "ambiguous" and [
        c["claimId"] for c in a["visit"]["candidates"]
    ] == ["alternative", "visit-A"]
    assert a["activity"]["candidates"][0]["claimId"] == "activity-A"
    assert (
        b["visit"]["state"] == "linked"
        and b["visit"]["candidates"][0]["claimId"] == "visit-B"
    )
    assert b["visit"]["candidates"][0]["prerequisiteStates"] == {
        "contactMode": "missing"
    }
    assert b["citation"]["sourceLocator"] == "source-assignment-B"
    assert (
        placements["claim:missing"]["visit"]["state"] == "missing"
        and placements["claim:missing"]["activity"]["state"] == "identifier_unstated"
    )
    assert placements["claim:unknown"]["visit"] == {
        "id": "V1",
        "state": "original_unresolved",
        "candidates": [],
    }
    assert service.read_draft_placements(
        "Study_1", 0, 1, visit="claim:visit-A", activity="claim:activity-A"
    )["items"] == [a]
    assert (
        service.read_draft_placements(
            "Study_1", 0, 1, visit="claim:visit-B", activity="claim:activity-A"
        )["items"]
        == []
    )
    assert service.read_draft_placements("other", 0, 10)["status"] == "unbound"
    assert sorted(
        service.read("Study_1", 0, 20)["items"], key=lambda r: r["unitId"]
    ) == sorted(before, key=lambda r: r["unitId"])
    del store.editions[1]["draft_schedule"]
    legacy = service.read_draft_placements("Study_1", 0, 10, 1)
    assert (
        legacy["basis"] == "verified-edition-observations"
        and legacy["items"] == page["items"]
    )
    assert not service.read("Study_1", 0, 0)["draftScheduleIndex"]["materialized"]
    with patch.object(
        store, "store_draft_schedule", side_effect=RuntimeError("storage unavailable")
    ):
        with pytest.raises(RuntimeError):
            put(service, req)
        assert store.version == 1 and "draft_schedule" not in store.editions[1]
    assert put(service, req) == head and store.version == 1
    # A later edition explicitly withdraws one endpoint. Its former edges stay behind.
    active = [r["claimId"] for r in rows if r["claimId"] != "visit-B"]
    put(
        service,
        manifest(
            [stage(service, [r for r in rows if r["claimId"] != "visit-B"])],
            1,
            "2",
            active,
            withdrawn=["visit-B"],
        ),
    )
    assert (
        service.read_draft_placements("Study_1", 0, 1, units={"claim:assignment-B"})[
            "items"
        ][0]["visit"]["state"]
        == "missing"
    )
    assert service.read_draft_placements("Study_1", 0, 1, 1, visit="claim:visit-B")[
        "items"
    ] == [b]


def test_native_visit_epoch_links_include_both_source_directions_and_only_the_matching_original():
    store = MemoryStore()
    service = WorkingProjection(store)

    def witness(unit, original, kind, **fields):
        return row(
            "claim:" + unit,
            kind,
            label=unit,
            fields=fields,
            provenance={
                "primaryProvenanceId": "p",
                "citations": [
                    {
                        "provenanceId": "p",
                        "documentVersionId": original,
                        "documentContentHash": digest(original),
                        "sourceSpanRef": "span-" + unit,
                    }
                ],
            },
        )

    first = [
        witness("one-visit", "A", "STUDY_VISIT", visitId="V2", epochId="treatment"),
        witness("one-epoch", "A", "STUDY_EPOCH", epochId="treatment", visitIds=["V2"]),
        witness("two-visit", "B", "STUDY_VISIT", visitId="V2"),
        witness("two-epoch", "B", "STUDY_EPOCH", epochId="treatment", visitIds=["V2"]),
        witness("orphan", "C", "STUDY_VISIT", visitId="V2"),
    ]
    put(
        service,
        manifest([stage(service, first)], 0, "1", [r["claimId"] for r in first]),
    )
    original = service.read_visit_epoch("Study_1", "claim:one-visit")["epoch"]
    assert original["state"] == "linked" and len(original["candidates"]) == 1
    assert original["candidates"][0]["unitId"] == "claim:one-epoch" and original[
        "candidates"
    ][0]["declaredBy"] == ["visit.epochId", "epoch.visitIds"]
    other = service.read_visit_epoch("Study_1", "claim:two-visit")["epoch"]
    assert other["candidates"][0]["unitId"] == "claim:two-epoch" and other[
        "candidates"
    ][0]["declaredBy"] == ["epoch.visitIds"]
    assert (
        service.read_visit_epoch("Study_1", "claim:orphan")["epoch"]["state"]
        == "identifier_unstated"
    )
    extra = witness(
        "two-other-epoch", "B", "STUDY_EPOCH", epochId="follow-up", visitIds=["V2"]
    )
    second = [*first, extra]
    put(
        service,
        manifest([stage(service, second)], 1, "2", [r["claimId"] for r in second]),
    )
    current = service.read_visit_epoch("Study_1", "claim:two-visit")["epoch"]
    assert current["state"] == "ambiguous" and {
        v["unitId"] for v in current["candidates"]
    } == {"claim:two-epoch", "claim:two-other-epoch"}
    assert service.read_visit_epoch("Study_1", "claim:two-visit", 1)["epoch"] == other
    del store.editions[1]["draft_schedule"]
    assert service.read_visit_epoch("Study_1", "claim:two-visit", 1)["epoch"] == other
    with pytest.raises(HTTPException):
        service.read_visit_epoch("other", "claim:two-visit", 1)


def test_native_graph_port_checks_edition_scoped_relationships_and_refuses_a_partial_write():
    from clinical_mdr_api.services.studies import working_source_projection as storage
    from clinical_mdr_api.services.studies.working_schedule_links import (
        DraftScheduleGraph,
    )

    node = "claim:assignment"
    visit = "claim:v"
    activity = "claim:a"
    epoch = "claim:e"
    placement = {
        "assignmentUnitId": node,
        "visit": {"state": "linked", "candidates": [{"unitId": visit}]},
        "activity": {"state": "linked", "candidates": [{"unitId": activity}]},
    }
    epoch_reading = {
        "visitUnitId": visit,
        "epoch": {
            "state": "linked",
            "candidates": [{"unitId": epoch, "declaredBy": ["visit.epochId"]}],
        },
    }
    graph = DraftScheduleGraph([placement], [epoch_reading])
    port = storage.NativeProjectionStore()
    statements = []

    def writes(query, params):
        assert (
            params["binding"] == "A"
            and params["generation"] == 7
            and "HAS_SOURCE_PROJECTION" in query
        )
        assert "OsbWorkingProjectionEdition" in query
        statements.append((query, params))
        return [[1]], []

    with patch.object(storage.db, "cypher_query", side_effect=writes):
        port.store_draft_schedule("A", 7, graph)
    edges = [(q, p) for q, p in statements if "CREATE (" in q]
    assert len(edges) == 3 and all("status:'observed'" in q for q, _ in edges)
    assert any(
        "DRAFT_SCHEDULE_VISIT" in q and p["targets"][0]["toUnit"] == visit
        for q, p in edges
    )
    assert any(
        "DRAFT_SCHEDULE_ACTIVITY" in q and p["targets"][0]["toUnit"] == activity
        for q, p in edges
    )
    assert any(
        "DRAFT_VISIT_EPOCH" in q and p["edges"][0]["epoch"] == epoch for q, p in edges
    )
    with patch.object(
        storage.db, "cypher_query", side_effect=[([[1]], []), ([[0]], [])]
    ) as write:
        with pytest.raises(HTTPException, match="DRAFT_SCHEDULE_LINKS_DIFFER"):
            port.store_draft_schedule("A", 7, graph)
        assert write.call_count == 2

    def read(stray=False):
        return [
            ([[1]], []),
            ([[1]], []),
            (
                [
                    [
                        canonical_json(placement),
                        [visit],
                        ["claim:foreign" if stray else activity],
                    ]
                ],
                [],
            ),
        ]

    with patch.object(storage.db, "cypher_query", side_effect=read(False)):
        assert port.draft_schedule("A", 7, 0, 10) == (1, [placement])
    with patch.object(storage.db, "cypher_query", side_effect=read(True)):
        with pytest.raises(HTTPException, match="DRAFT_SCHEDULE_LINKS_DIFFER"):
            port.draft_schedule("A", 7, 0, 10)
    with patch.object(
        storage.db,
        "cypher_query",
        return_value=(
            [[canonical_json(epoch_reading), [[epoch, "linked", ["visit.epochId"]]]]],
            [],
        ),
    ):
        assert port.visit_epoch("A", 7, visit) == epoch_reading


def test_versioned_schedule_upgrade_changes_only_planner_outcomes_in_a_cross_original_bucket():
    from clinical_mdr_api.services.studies.schedule_occurrence_upgrade import VERSION

    def assignment(claim, original):
        unit = "claim:" + claim
        reason = "SAME_IDENTITY_CLAIMS_DIFFER:schedule:sf-project-0001"
        return row(
            unit,
            "STUDY_ACTIVITY_SCHEDULE",
            factId="fact-" + claim,
            revision=1,
            fields={
                "visitId": "visit-1",
                "activityId": "a",
                "scheduleId": "sf-project-0001",
            },
            provenance={
                "primaryProvenanceId": "p",
                "citations": [
                    {
                        "provenanceId": "p",
                        "documentVersionId": "edition",
                        "documentContentHash": digest(original),
                        "cellIdRef": "cell-1",
                    }
                ],
            },
            mapping={
                "unitId": unit,
                "kind": "claim",
                "nativePlan": "deferred",
                "nativeResource": "StudyActivitySchedule",
                "disposition": "carried",
                "carriedInto": ["/deferred/0"],
                "projectedInto": [],
                "reason": reason,
                "sourceHash": digest(claim),
                "claimEnvelope": {"revisionId": "r"},
            },
            warnings=[
                reason,
                "SOURCE_CONFLICT",
                "SOURCE_CARRIED_WITHOUT_NATIVE_PLACEMENT",
            ],
        )

    a, b = assignment("a", "first"), assignment("b", "second")
    changed = deepcopy(a)
    changed["mapping"].update(
        nativePlan="native-structural",
        disposition="projected",
        projectedInto=["/structural/activitySchedules/0"],
        carriedInto=[],
    )
    del changed["mapping"]["reason"]
    changed["warnings"] = ["SOURCE_CONFLICT"]
    store = MemoryStore()
    service = WorkingProjection(store)

    def submit(values, expected, version=None):
        return put(
            service,
            manifest(
                [stage(service, values)],
                expected,
                "1",
                [v["claimId"] for v in values],
                schedule_version=version,
            ),
        )

    prior = submit([a, b], 0)
    for path, value in [
        (("warnings",), []),
        (("mapping", "claimEnvelope"), {"revisionId": "altered"}),
        (("exactQuote",), "tampered"),
        (("fields", "visitId"), "other"),
        (("mapping", "nativeResource"), "StudyVisit"),
    ]:
        bad = deepcopy(changed)
        target = bad
        for key in path[:-1]:
            target = target[key]
        target[path[-1]] = value
        with pytest.raises(HTTPException):
            submit([bad, b], 1, VERSION)
        assert store.version == 1
    with pytest.raises(HTTPException):
        submit([changed, b], 1)
    fresh = submit([changed, b], 1, VERSION)
    assert (
        fresh["generation"] == 2
        and fresh["cut"]["revision"] == prior["cut"]["revision"]
    )
    assert service.read("Study_1", 0, 1, 1)["items"] == [a]
    assert submit([changed, b], 1, VERSION) == fresh
    with pytest.raises(HTTPException):
        submit([a, b], 2)
    for second in [assignment("b", "first"), assignment("b", "second")]:
        service = WorkingProjection(MemoryStore())
        rows = [a, second]
        if second["provenance"] != a["provenance"]:
            rows.append(assignment("duplicate-original-occurrence", "first"))
        submit(rows, 0)
        with pytest.raises(HTTPException):
            submit([changed, *rows[1:]], 1, VERSION)

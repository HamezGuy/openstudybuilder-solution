"""Immutable, study-bound protocol observations staged and read by generation."""

import hashlib
import json
from collections import Counter
from collections.abc import Callable, Iterator
from typing import Annotated, Literal, Protocol

from fastapi import HTTPException
from neomodel import db
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    model_serializer,
    model_validator,
)

from clinical_mdr_api.generated.platform_contracts.hash_signing_v1 import (
    canonical_json,
    sha256_bytes,
)
from clinical_mdr_api.services.integrations.study_metadata_mapping import (
    NativeStudyMetadataPort,
)
from clinical_mdr_api.services.studies.review_member_upgrade import (
    prior_block_member_hash,
)
from clinical_mdr_api.services.studies.schedule_occurrence_upgrade import (
    VERSION as SCHEDULE_OCCURRENCE_VERSION,
    ScheduleUpgrade,
    witness as schedule_upgrade_witness,
)
from clinical_mdr_api.services.studies.working_schedule_links import (
    GRAPH_KINDS,
    GRAPH_VERSION,
    DraftScheduleGraph,
    draft_schedule_links,
    selected_placements,
)

Text = Annotated[str, Field(min_length=1, max_length=1024)]
Digest = Annotated[str, Field(pattern=r"^sha256:[0-9a-f]{64}$")]
Revision = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]{0,18})$")]
METADATA_PAGE_SIZE = 1000
CARRY_BATCH_SIZE = 250
SCHEDULE_KINDS = ["STUDY_VISIT", "STUDY_ACTIVITY_SCHEDULE"]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Scope(Model):
    osbStudyUid: Text
    platformStudyId: Text
    semanticStudyId: Text
    semanticTenantId: Text


class SourceRow(Model):
    unitId: Text
    kind: Text
    claimId: Text | None = None
    factId: Text | None = None
    revision: int | str | None = None
    sourceStatus: Literal["observed", "retained", "withdrawn"]
    label: str | None
    activity: str | None = None
    visitId: str | None = None
    activityId: str | None = None
    fields: dict[str, JsonValue]
    exactQuote: str | None = None
    evidence: list[JsonValue]
    factEvidence: JsonValue = None
    provenance: JsonValue = None
    warnings: list[str]
    mapping: JsonValue = None

    @model_validator(mode="after")
    def claim_identity(self):
        if self.unitId.startswith("claim:") and self.claimId != self.unitId[6:]:
            raise ValueError("claim unit and claim identity differ")
        if self.unitId.startswith("review:") or self.kind == "sourceReview":
            review = self.fields.get("sourceReview")
            if (
                self.kind != "sourceReview"
                or not self.claimId
                or self.unitId != "review:" + self.claimId
                or not self.factId
                or self.revision is None
                or not self.warnings
                or not isinstance(review, dict)
                or review.get("disposition") != "quarantined"
                or not isinstance(review.get("reason"), str)
                or not review["reason"].strip()
                or not all(
                    isinstance(self.fields.get(key), str) and self.fields[key]
                    for key in (
                        "claimRevisionId",
                        "claimHash",
                        "factHash",
                        "packageVersionId",
                    )
                )
            ):
                raise ValueError(
                    "source review observation needs its claim, fact revision and warning"
                )
            if self.exactQuote is not None:
                grounding = review.get("grounding")
                if (
                    not isinstance(grounding, dict)
                    or grounding.get("status") != "exact"
                    or grounding.get("matchBasis") != "verbatim"
                    or self.exactQuote != self.fields.get("sourceText")
                    or grounding.get("textSha256") != sha256_bytes(self.exactQuote)
                ):
                    raise ValueError(
                        "exact review quotation differs from its literal source proof"
                    )
            if "originalPassage" in review:
                verify_cited_passage(review, self.evidence, self.exactQuote)
            if (
                isinstance(review.get("grounding"), dict)
                and "memberProof" in review["grounding"]
            ):
                prior_block_member_hash(payload(self))
        if self.revision is not None and (
            not str(self.revision).isascii()
            or not str(self.revision).isdigit()
            or int(self.revision) < 1
        ):
            raise ValueError("invalid source revision")
        return self


class ChunkRef(Model):
    digest: Digest
    count: Annotated[int, Field(ge=1, le=250)]


class ChunkWrite(Model):
    bindingId: Text
    scope: Scope
    rows: Annotated[list[SourceRow], Field(min_length=1, max_length=250)]


class SourceCut(Model):
    revision: Revision
    claimPackageHash: Digest
    activeClaimIds: list[Text]
    heldClaimIds: list[Text] = Field(default_factory=list)
    scheduleOccurrenceVersion: Literal["cited-original-placement/1"] | None = None
    reviewPassageVersion: Literal["cited-physical-span/1"] | None = None
    activeEntityIds: list[Text]
    activeRelationshipIds: list[Text]
    withdrawnClaimIds: list[Text]
    suppressedPriorDesignClaimIds: list[Text]

    @model_serializer(mode="wrap")
    def serialized_cut(self, serialize):
        # Older cut digests cover precisely the fields originally supplied.
        data = serialize(self)
        if "heldClaimIds" not in self.model_fields_set:
            data.pop("heldClaimIds", None)
        if "scheduleOccurrenceVersion" not in self.model_fields_set:
            data.pop("scheduleOccurrenceVersion", None)
        if "reviewPassageVersion" not in self.model_fields_set:
            data.pop("reviewPassageVersion", None)
        return data

    @model_validator(mode="after")
    def unique_members(self):
        if (
            "scheduleOccurrenceVersion" in self.model_fields_set
            and self.scheduleOccurrenceVersion is None
        ):
            raise ValueError("unknown schedule occurrence version")
        if "reviewPassageVersion" in self.model_fields_set and (
            self.reviewPassageVersion is None
            or "heldClaimIds" not in self.model_fields_set
        ):
            raise ValueError("cited physical spans need a held claim inventory")
        active, withdrawn = set(self.activeClaimIds), set(self.withdrawnClaimIds)
        suppressed = set(self.suppressedPriorDesignClaimIds)
        if (
            self.heldClaimIds != sorted(set(self.heldClaimIds))
            or set(self.heldClaimIds) & (active | withdrawn | suppressed)
            or len(suppressed) != len(self.suppressedPriorDesignClaimIds)
            or suppressed & (active | withdrawn)
            or len(active) != len(self.activeClaimIds)
            or len(withdrawn) != len(self.withdrawnClaimIds)
            or len(set(self.activeEntityIds)) != len(self.activeEntityIds)
            or len(set(self.activeRelationshipIds)) != len(self.activeRelationshipIds)
            or active & withdrawn
        ):
            raise ValueError(
                "source cut contains repeated or contradictory claim identities"
            )
        return self


class SourceEdition(Scope):
    authority: Literal["source-observation"]
    cut: SourceCut
    chunks: list[ChunkRef]


class ProjectionWrite(Model):
    edition: SourceEdition
    digest: Digest
    bindingId: Text
    expectedGeneration: Annotated[int, Field(ge=0)]


class ItemProof(Model):
    unitId: Text
    originalStatus: Literal["observed", "retained", "withdrawn"]
    payloadHash: Digest


class DraftScheduleIndex(Model):
    version: Literal["working-source-schedule-links/1"]
    materialized: bool


class ProjectionPage(Model):
    supportedScheduleOccurrenceVersion: Literal["cited-original-placement/1"] | None = (
        None
    )
    draftScheduleIndex: DraftScheduleIndex | None = None
    authority: Literal["source-observation"]
    status: Literal["unbound", "awaiting-source", "available"]
    coverage: Literal["ready", "partial"]
    bindingId: str | None = None
    platformStudyId: str | None = None
    isDraft: bool | None = None
    generation: int | None = None
    digest: Digest | None = None
    total: int
    incomingTotal: int = 0
    byKind: dict[str, int] = Field(default_factory=dict)
    retained: int = 0
    withdrawn: int = 0
    missing: int = 0
    missingByUnitKind: dict[str, int] = Field(default_factory=dict)
    outOfScope: int = 0
    rowsWithWarnings: int = 0
    semanticStudyId: str | None = None
    semanticTenantId: str | None = None
    cut: SourceCut | None = None
    retainedSourceDigest: Digest | None = None
    itemProofs: list[ItemProof] = Field(default_factory=list)
    items: list[SourceRow]
    nextOffset: int | None = None


class ProjectionStore(Protocol):
    def scope(self, uid: str) -> dict | None: ...
    def edition(self, binding: str, generation: int) -> dict | None: ...
    def page(
        self, binding: str, generation: int, offset: int, limit: int, kinds: list[str]
    ) -> list[dict]: ...
    def stage(
        self, binding: str, scope: Scope, digest: str, rows: list[SourceRow]
    ) -> None: ...
    def chunk_members(
        self, binding: str, scope: Scope, digest: str, *, schedule_upgrade: bool = False
    ) -> list[dict]: ...
    def previous_members(self, binding: str, generation: int) -> Iterator[dict]: ...
    def begin_edition(
        self, scope: dict, edition: SourceEdition, digest: str, actor: str
    ) -> str: ...
    def link(self, edition_id: str, members: list[dict]) -> None: ...
    def draft_schedule(
        self,
        binding: str,
        generation: int,
        offset: int,
        limit: int,
        visit=None,
        activity=None,
        units=None,
    ) -> tuple[int, list[dict]] | None: ...
    def visit_epoch(self, binding: str, generation: int, unit: str) -> dict | None: ...

    def store_draft_schedule(
        self, binding: str, generation: int, graph: DraftScheduleGraph
    ) -> None: ...
    def publish(self, binding: str, edition_id: str, summary: dict) -> None: ...
    def write_locked(self, uid: str, operation: Callable[[], dict]) -> dict: ...


def refuse(code, status=409):
    raise HTTPException(status, "OSB_SOURCE_PROJECTION_" + code)


def payload(row):
    # Optional, omitted fields participate in the digest exactly as supplied.
    return row.model_dump(exclude_unset=True)


def verify_cited_passage(review, evidence, exact_quote):
    p, g = review["originalPassage"], review.get("grounding")
    e = evidence[0] if len(evidence) == 1 else None
    if not isinstance(p, dict) or not isinstance(g, dict) or not isinstance(e, dict):
        raise ValueError("cited physical span has no unique source evidence")
    text = p.get("text")
    if (
        exact_quote is not None
        or g.get("status") != "mismatch"
        or p.get("basis") != "cited-physical-span"
        or not isinstance(text, str)
        or not text.strip()
        or sha256_bytes(text) != p.get("textSha256")
        or not p.get("sourceMapArtifactHash")
        or p["sourceMapArtifactHash"] != g.get("sourceMapArtifactHash")
        or not p.get("documentVersionId")
        or p["documentVersionId"] != e.get("documentVersionId")
        or not isinstance(p.get("documentContentHash"), str)
        or not p["documentContentHash"]
        or p["documentContentHash"].removeprefix("sha256:")
        != str(e.get("documentContentHash")).removeprefix("sha256:")
        or not p.get("sourceSpanRef")
        or p["sourceSpanRef"] != e.get("sourceSpanRef")
        or p.get("tableId") != e.get("tableId")
        or p.get("cellIdRef") != e.get("cellIdRef")
        or (
            p.get("cellIdRef") is not None
            and any(
                type(p.get(axis)) is not int
                or p[axis] < 0
                or (e.get(axis) is not None and e[axis] != p[axis])
                for axis in ("rowIndex", "columnIndex")
            )
        )
    ):
        raise ValueError("cited physical span differs from its source proof")


def source_identity(row):
    content = {
        name: value
        for name, value in row.items()
        if name not in {"warnings", "mapping", "sourceStatus"}
    }
    mapping = row.get("mapping")
    if isinstance(mapping, dict) and "sourceHash" in mapping:
        content["mapping"] = {"sourceHash": mapping["sourceHash"]}
    if row.get("kind") == "sourceReview":
        # A later signed package can improve locator information for the same
        # immutable reading. The complete row still participates in its chunk hash.
        fields = row["fields"]
        content = {
            "claimId": row["claimId"],
            "factId": row["factId"],
            "revision": row["revision"],
            **{
                key: fields.get(key)
                for key in (
                    "claimRevisionId",
                    "claimHash",
                    "factHash",
                    "assertionType",
                    "sourceFields",
                    "sourceText",
                )
            },
        }
    without_passage = None
    if (
        row.get("kind") == "sourceReview"
        and "originalPassage" in fields["sourceReview"]
    ):
        prior_review = {
            k: v for k, v in fields["sourceReview"].items() if k != "originalPassage"
        }
        prior_row = {**row, "fields": {**fields, "sourceReview": prior_review}}
        without_passage = sha256_bytes(canonical_json(prior_row))
    return {
        "withoutPassage": without_passage,
        "priorBlockMember": prior_block_member_hash(row),
        "factId": row.get("factId"),
        "revision": str(row["revision"]) if row.get("revision") is not None else None,
        "sourceHash": sha256_bytes(canonical_json(content)),
    }


def verify_claim_revision(before, after):
    if before["factId"] is not None and before["factId"] != after["factId"]:
        refuse("CLAIM_FACT_IDENTITY_DIFFERS")
    if before["revision"] is not None:
        if after["revision"] is None or int(after["revision"]) < int(
            before["revision"]
        ):
            refuse("CLAIM_REVISION_REGRESSED")
        if (
            int(after["revision"]) == int(before["revision"])
            and before["sourceHash"] != after["sourceHash"]
        ):
            refuse("CLAIM_REVISION_CONTENT_DIFFERS")


class NativeProjectionStore:
    def draft_schedule(
        self, binding, generation, offset, limit, visit=None, activity=None, units=None
    ):
        params = {
            "binding": binding,
            "generation": generation,
            "version": GRAPH_VERSION,
            "visit": visit,
            "activity": activity,
            "units": sorted(units) if units is not None else None,
            "offset": offset,
            "limit": limit,
        }
        scope = """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
                         (e:OsbWorkingProjectionEdition {generation:$generation,draft_schedule_version:$version}) """
        marker, _ = db.cypher_query(scope + "RETURN e.draft_schedule_count", params)
        if not marker:
            return None
        selected = (
            scope
            + """MATCH (e)-[m:HAS_EFFECTIVE_UNIT]->(a:OsbWorkingProjectionRow)
            WHERE m.draft_schedule_placement IS NOT NULL
              AND ($units IS NULL OR a.unit_id IN $units)
              AND ($visit IS NULL OR EXISTS { MATCH (a)-[:DRAFT_SCHEDULE_VISIT {binding_id:$binding,generation:$generation}]->(:OsbWorkingProjectionRow {unit_id:$visit}) })
              AND ($activity IS NULL OR EXISTS { MATCH (a)-[:DRAFT_SCHEDULE_ACTIVITY {binding_id:$binding,generation:$generation}]->(:OsbWorkingProjectionRow {unit_id:$activity}) })
        """
        )
        counts, _ = db.cypher_query(selected + " RETURN count(a)", params)
        if (
            len(marker) != 1
            or len(counts) != 1
            or (
                not visit
                and not activity
                and units is None
                and counts[0][0] != marker[0][0]
            )
        ):
            refuse("DRAFT_SCHEDULE_CENSUS_DIFFERS")
        result, _ = db.cypher_query(
            selected
            + """
            RETURN m.draft_schedule_placement,
              [(a)-[v:DRAFT_SCHEDULE_VISIT]->(visit) WHERE v.binding_id=$binding AND v.generation=$generation | visit.unit_id],
              [(a)-[r:DRAFT_SCHEDULE_ACTIVITY]->(activity) WHERE r.binding_id=$binding AND r.generation=$generation | activity.unit_id]
            ORDER BY a.unit_id SKIP $offset LIMIT $limit""",
            params,
        )
        if len(result) != max(0, min(limit, counts[0][0] - offset)):
            refuse("DRAFT_SCHEDULE_CENSUS_DIFFERS")
        placements = []
        for raw, visits, activities in result:
            placement = json.loads(raw)
            for role, ids in (("visit", visits), ("activity", activities)):
                if sorted(ids) != sorted(
                    x["unitId"] for x in placement[role]["candidates"]
                ):
                    refuse("DRAFT_SCHEDULE_LINKS_DIFFER")
            placements.append(placement)
        return counts[0][0], placements

    def visit_epoch(self, binding, generation, unit):
        rows, _ = db.cypher_query(
            """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
            (e:OsbWorkingProjectionEdition {generation:$generation,draft_schedule_version:$version})-[m:HAS_EFFECTIVE_UNIT {status:'observed'}]->(v:OsbWorkingProjectionRow {unit_id:$unit})
            WHERE m.draft_visit_epoch IS NOT NULL
            RETURN m.draft_visit_epoch, [(v)-[r:DRAFT_VISIT_EPOCH]->(epoch) WHERE r.binding_id=$binding AND r.generation=$generation |
              [epoch.unit_id,r.resolution,r.declared_by]]""",
            {
                "binding": binding,
                "generation": generation,
                "version": GRAPH_VERSION,
                "unit": unit,
            },
        )
        if not rows:
            return None
        if len(rows) != 1:
            refuse("DRAFT_SCHEDULE_CENSUS_DIFFERS")
        payload, edges = rows[0]
        visit = json.loads(payload)
        if sorted(edges) != sorted(
            [e["unitId"], visit["epoch"]["state"], e["declaredBy"]]
            for e in visit["epoch"]["candidates"]
        ):
            refuse("DRAFT_SCHEDULE_LINKS_DIFFER")
        return visit

    def store_draft_schedule(self, binding, generation, graph):
        placements = graph.placements
        scope = """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
                         (e:OsbWorkingProjectionEdition {generation:$generation}) """
        params = {"binding": binding, "generation": generation}
        for start in range(0, len(placements), METADATA_PAGE_SIZE):
            batch = placements[start : start + METADATA_PAGE_SIZE]
            items = [
                {"unit": p["assignmentUnitId"], "payload": canonical_json(p)}
                for p in batch
            ]
            rows, _ = db.cypher_query(
                scope
                + """UNWIND $items AS item
                MATCH (e)-[m:HAS_EFFECTIVE_UNIT {status:'observed'}]->(a:OsbWorkingProjectionRow {unit_id:item.unit})
                SET m.draft_schedule_placement=item.payload RETURN count(a)""",
                {**params, "items": items},
            )
            if rows != [[len(items)]]:
                refuse("DRAFT_SCHEDULE_CENSUS_DIFFERS")
            for role, relationship in (
                ("visit", "DRAFT_SCHEDULE_VISIT"),
                ("activity", "DRAFT_SCHEDULE_ACTIVITY"),
            ):
                targets = [
                    {
                        "fromUnit": p["assignmentUnitId"],
                        "toUnit": c["unitId"],
                        "resolution": p[role]["state"],
                    }
                    for p in batch
                    for c in p[role]["candidates"]
                ]
                if targets:
                    rows, _ = db.cypher_query(
                        scope
                        + """UNWIND $targets AS t
                        MATCH (e)-[:HAS_EFFECTIVE_UNIT {status:'observed'}]->(a:OsbWorkingProjectionRow {unit_id:t.fromUnit}),
                              (e)-[:HAS_EFFECTIVE_UNIT {status:'observed'}]->(endpoint:OsbWorkingProjectionRow {unit_id:t.toUnit})
                        CREATE (a)-[r:"""
                        + relationship
                        + """ {binding_id:$binding,generation:$generation,resolution:t.resolution}]->(endpoint)
                        RETURN count(r)""",
                        {**params, "targets": targets},
                    )
                    if rows != [[len(targets)]]:
                        refuse("DRAFT_SCHEDULE_LINKS_DIFFER")
        for start in range(0, len(graph.visit_epochs), METADATA_PAGE_SIZE):
            visits = graph.visit_epochs[start : start + METADATA_PAGE_SIZE]
            items = [
                {"unit": v["visitUnitId"], "payload": canonical_json(v)} for v in visits
            ]
            rows, _ = db.cypher_query(
                scope
                + """UNWIND $items AS item
                MATCH (e)-[m:HAS_EFFECTIVE_UNIT {status:'observed'}]->(v:OsbWorkingProjectionRow {unit_id:item.unit})
                SET m.draft_visit_epoch=item.payload RETURN count(v)""",
                {**params, "items": items},
            )
            if rows != [[len(items)]]:
                refuse("DRAFT_SCHEDULE_CENSUS_DIFFERS")
            edges = [
                {
                    "visit": v["visitUnitId"],
                    "epoch": c["unitId"],
                    "state": v["epoch"]["state"],
                    "basis": c["declaredBy"],
                }
                for v in visits
                for c in v["epoch"]["candidates"]
            ]
            if edges:
                rows, _ = db.cypher_query(
                    scope
                    + """UNWIND $edges AS item
                  MATCH (e)-[:HAS_EFFECTIVE_UNIT {status:'observed'}]->(v:OsbWorkingProjectionRow {unit_id:item.visit}),
                        (e)-[:HAS_EFFECTIVE_UNIT {status:'observed'}]->(epoch:OsbWorkingProjectionRow {unit_id:item.epoch})
                  CREATE (v)-[r:DRAFT_VISIT_EPOCH {binding_id:$binding,generation:$generation,resolution:item.state,declared_by:item.basis}]->(epoch)
                  RETURN count(r)""",
                    {**params, "edges": edges},
                )
                if rows != [[len(edges)]]:
                    refuse("DRAFT_SCHEDULE_LINKS_DIFFER")
        rows, _ = db.cypher_query(
            scope
            + "SET e.draft_schedule_version=$version,e.draft_schedule_count=$count RETURN count(e)",
            {**params, "version": GRAPH_VERSION, "count": len(placements)},
        )
        if rows != [[1]]:
            refuse("DRAFT_SCHEDULE_EDITION_MISSING")

    def write_locked(self, uid, operation):
        with db.transaction:
            NativeStudyMetadataPort().lock(uid)
            return operation()

    def scope(self, uid):
        rows, _ = db.cypher_query(
            """MATCH (s:StudyRoot {uid:$uid})
               MATCH (b:PlatformNativeStudyBinding {native_study_id:$uid,namespace:'accuratrials-osb',
                    object_type:'study-draft-root',status:'active'})
               MATCH (:DomainStudyScope {study_uid:$uid,tenant_id:b.tenant_id,status:'active'})
               OPTIONAL MATCH (s)-[:LATEST_DRAFT]->(d:StudyValue)<-[:LATEST]-(s)
               OPTIONAL MATCH (b)-[:CURRENT_SOURCE_PROJECTION]->(e:OsbWorkingProjectionEdition)
               RETURN b.binding_id,b.platform_study_id,b.tenant_id,d IS NOT NULL,
                      coalesce(e.generation,0),e.digest,e.semantic_study_id,e.semantic_tenant_id,e.revision
               LIMIT 2""",
            {"uid": uid},
        )
        if len(rows) > 1:
            refuse("BINDING_AMBIGUOUS")
        keys = (
            "bindingId",
            "platformStudyId",
            "tenantId",
            "isDraft",
            "generation",
            "digest",
            "semanticStudyId",
            "semanticTenantId",
            "revision",
        )
        return dict(zip(keys, rows[0], strict=True)) if rows else None

    def edition(self, binding, generation):
        rows, _ = db.cypher_query(
            """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
                      (e:OsbWorkingProjectionEdition {generation:$generation})
               RETURN e.digest,e.semantic_tenant_id,e.semantic_study_id,e.cut,e.summary,e.draft_schedule_version LIMIT 2""",
            {"binding": binding, "generation": generation},
        )
        if len(rows) != 1:
            return None
        digest, tenant, study, cut, summary, graph_version = rows[0]
        return {
            "digest": digest,
            "semanticTenantId": tenant,
            "semanticStudyId": study,
            "cut": json.loads(cut),
            **json.loads(summary),
            "draftScheduleIndex": {
                "version": GRAPH_VERSION,
                "materialized": graph_version == GRAPH_VERSION,
            },
        }

    def page(self, binding, generation, offset, limit, kinds):
        rows, _ = db.cypher_query(
            """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
                      (:OsbWorkingProjectionEdition {generation:$generation})-[member:HAS_EFFECTIVE_UNIT]->(r:OsbWorkingProjectionRow)
               WHERE size($kinds)=0 OR r.kind IN $kinds
               RETURN r.payload,member.status,r.source_status,r.payload_hash ORDER BY r.unit_id SKIP $offset LIMIT $limit""",
            {
                "binding": binding,
                "generation": generation,
                "offset": offset,
                "limit": limit,
                "kinds": kinds,
            },
        )
        return [
            {
                "row": json.loads(value),
                "status": status,
                "originalStatus": original,
                "payloadHash": digest,
            }
            for value, status, original, digest in rows
        ]

    def stage(self, binding, scope, digest, rows):
        stored, _ = db.cypher_query(
            """MATCH (b:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})
               OPTIONAL MATCH (b)-[:HAS_PROJECTION_CHUNK]->(c:OsbWorkingProjectionChunk {digest:$digest,study:$study,tenant:$tenant})
               RETURN elementId(b),c.row_count LIMIT 2""",
            {
                "binding": binding,
                "digest": digest,
                "study": scope.semanticStudyId,
                "tenant": scope.semanticTenantId,
            },
        )
        if len(stored) != 1:
            refuse("BINDING_CHANGED")
        if stored[0][1] is not None:
            if stored[0][1] != len(rows):
                refuse("CHUNK_CHANGED")
            return
        params = {
            "binding": stored[0][0],
            "digest": digest,
            "study": scope.semanticStudyId,
            "tenant": scope.semanticTenantId,
            "count": len(rows),
            "items": [
                {
                    **source_identity(payload(r)),
                    "unit": r.unitId,
                    "kind": r.kind,
                    "status": r.sourceStatus,
                    "warnings": bool(r.warnings),
                    "position": n,
                    "payload": canonical_json(payload(r)),
                    "hash": sha256_bytes(canonical_json(payload(r))),
                }
                for n, r in enumerate(rows)
            ],
        }
        result, _ = db.cypher_query(
            """MATCH (b:PlatformNativeStudyBinding) WHERE elementId(b)=$binding
               CREATE (b)-[:HAS_PROJECTION_CHUNK]->(c:OsbWorkingProjectionChunk {digest:$digest,study:$study,tenant:$tenant,row_count:$count})
               WITH c UNWIND $items AS i
               CREATE (c)-[:HAS_PROJECTION_ROW]->(r:OsbWorkingProjectionRow {unit_id:i.unit,kind:i.kind,source_status:i.status,
                   has_warnings:i.warnings,payload:i.payload,payload_hash:i.hash,position:i.position,fact_id:i.factId,revision:i.revision,
                   source_hash:i.sourceHash,without_passage:i.withoutPassage}) RETURN count(r)""",
            params,
        )
        if result != [[len(rows)]]:
            refuse("CHUNK_WRITE_INCOMPLETE")

    def chunk_members(self, binding, scope, digest, *, schedule_upgrade=False):
        rows, _ = db.cypher_query(
            """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_PROJECTION_CHUNK]->
                    (c:OsbWorkingProjectionChunk {digest:$digest,study:$study,tenant:$tenant})-[:HAS_PROJECTION_ROW]->(r:OsbWorkingProjectionRow)
               RETURN elementId(r),r.unit_id,r.kind,r.source_status,r.has_warnings,r.payload_hash,r.fact_id,r.revision,r.source_hash,r.without_passage,
                      CASE WHEN ($scheduleUpgrade AND r.kind='STUDY_ACTIVITY_SCHEDULE') OR
                        (r.kind='sourceReview' AND r.payload CONTAINS '"memberProof":') THEN r.payload ELSE null END
               ORDER BY r.position""",
            {
                "binding": binding,
                "study": scope.semanticStudyId,
                "tenant": scope.semanticTenantId,
                "digest": digest,
                "scheduleUpgrade": schedule_upgrade,
            },
        )
        result = [
            dict(
                zip(
                    (
                        "id",
                        "unit",
                        "kind",
                        "status",
                        "warnings",
                        "payloadHash",
                        "factId",
                        "revision",
                        "sourceHash",
                        "withoutPassage",
                        "proofPayload",
                    ),
                    row,
                    strict=True,
                )
            )
            for row in rows
        ]

        for member in result:
            raw = member.pop("proofPayload")
            if raw is not None:
                row = json.loads(raw)
                if sha256_bytes(canonical_json(row)) != member["payloadHash"]:
                    refuse("PAGE_DIGEST_DIFFERS")
                if member["kind"] == "sourceReview":
                    try:
                        member["priorBlockMember"] = prior_block_member_hash(row)
                    except ValueError:
                        refuse("REVIEW_MEMBER_PROOF_INVALID", 422)
                else:
                    member["scheduleWitness"] = schedule_upgrade_witness(row)
        return result

    def previous_members(self, binding, generation):
        if not generation:
            return
        cursor = ""
        while True:
            rows, _ = db.cypher_query(
                """MATCH (:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->
                          (:OsbWorkingProjectionEdition {generation:$generation})-[m:HAS_EFFECTIVE_UNIT]->(r:OsbWorkingProjectionRow)
                   WHERE r.unit_id > $cursor RETURN elementId(r),r.unit_id,r.kind,m.status,r.has_warnings,r.payload_hash,r.fact_id,r.revision,r.source_hash
                   ORDER BY r.unit_id LIMIT 1000""",
                {"binding": binding, "generation": generation, "cursor": cursor},
            )
            for row in rows:
                yield dict(
                    zip(
                        (
                            "id",
                            "unit",
                            "kind",
                            "status",
                            "warnings",
                            "payloadHash",
                            "factId",
                            "revision",
                            "sourceHash",
                        ),
                        row,
                        strict=True,
                    )
                )
            if len(rows) < METADATA_PAGE_SIZE:
                return
            cursor = rows[-1][1]

    def begin_edition(self, scope, edition, digest, actor):
        result, _ = db.cypher_query(
            """MATCH (b:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})
               CREATE (b)-[:HAS_SOURCE_PROJECTION]->(e:OsbWorkingProjectionEdition {generation:$generation,digest:$digest,
                 revision:$revision,cut:$cut,semantic_study_id:$study,semantic_tenant_id:$tenant,written_at:datetime(),written_by:$actor})
               RETURN elementId(e)""",
            {
                "binding": scope["bindingId"],
                "generation": scope["generation"] + 1,
                "digest": digest,
                "revision": edition.cut.revision,
                "cut": canonical_json(edition.cut.model_dump()),
                "study": edition.semanticStudyId,
                "tenant": edition.semanticTenantId,
                "actor": actor,
            },
        )
        if len(result) != 1:
            refuse("BINDING_CHANGED")
        return result[0][0]

    def link(self, edition_id, members):
        rows, _ = db.cypher_query(
            """MATCH (e:OsbWorkingProjectionEdition) WHERE elementId(e)=$edition WITH e
               UNWIND $members AS m MATCH (r:OsbWorkingProjectionRow) WHERE elementId(r)=m.id
               CREATE (e)-[l:HAS_EFFECTIVE_UNIT {status:m.status}]->(r) RETURN count(l)""",
            {
                "edition": edition_id,
                "members": [
                    {"id": member["id"], "status": member["status"]}
                    for member in members
                ],
            },
        )
        if rows != [[len(members)]]:
            refuse("MEMBER_WRITE_INCOMPLETE")

    def publish(self, binding, edition_id, summary):
        rows, _ = db.cypher_query(
            """MATCH (b:PlatformNativeStudyBinding {binding_id:$binding,status:'active'})-[:HAS_SOURCE_PROJECTION]->(e)
               WHERE elementId(e)=$edition OPTIONAL MATCH (b)-[old:CURRENT_SOURCE_PROJECTION]->()
               DELETE old SET e.summary=$summary CREATE (b)-[current:CURRENT_SOURCE_PROJECTION]->(e) RETURN count(current)""",
            {
                "binding": binding,
                "edition": edition_id,
                "summary": canonical_json(summary),
            },
        )
        if rows != [[1]]:
            refuse("BINDING_CHANGED")


class WorkingProjection:
    def __init__(self, store: ProjectionStore):
        self.store = store

    def _observations(self, binding, generation, kinds):
        offset = 0
        while True:
            batch = self.store.page(
                binding, generation, offset, METADATA_PAGE_SIZE, kinds
            )
            for member in batch:
                row = member["row"]
                if (
                    member["originalStatus"] != row["sourceStatus"]
                    or sha256_bytes(canonical_json(row)) != member["payloadHash"]
                ):
                    refuse("PAGE_DIGEST_DIFFERS")
                yield {**row, "sourceStatus": member["status"]}
            if len(batch) < METADATA_PAGE_SIZE:
                return
            offset += len(batch)

    def _draft_links(self, binding, generation):
        return draft_schedule_links(
            self._observations(binding, generation, GRAPH_KINDS)
        )

    def read_draft_placements(
        self,
        uid,
        offset,
        limit,
        generation=None,
        *,
        visit=None,
        activity=None,
        units=None,
    ):
        head = self.read(uid, 0, 0, generation)
        base = {
            k: head[k]
            for k in ("bindingId", "platformStudyId", "generation", "digest", "status")
            if k in head
        }
        base.update(authority="source-observation", graphVersion=GRAPH_VERSION)
        if head.get("status") != "available":
            return {**base, "items": [], "total": 0, "nextOffset": None}
        found = self.store.draft_schedule(
            head["bindingId"], head["generation"], offset, limit, visit, activity, units
        )
        materialized = found is not None
        if not materialized:
            links = self._draft_links(head["bindingId"], head["generation"])
            found = selected_placements(
                links.placements, offset, limit, visit, activity, units
            )
        total, items = found
        return {
            **base,
            "basis": "native-draft-relationships"
            if materialized
            else "verified-edition-observations",
            "items": items,
            "total": total,
            "nextOffset": offset + limit if limit and offset + limit < total else None,
        }

    def read_visit_epoch(self, uid, unit, generation=None):
        head = self.read(uid, 0, 0, generation)
        if head.get("status") != "available":
            refuse("DRAFT_VISIT_NOT_FOUND", 404)
        if head.get("draftScheduleIndex", {}).get("materialized") is True:
            result = self.store.visit_epoch(head["bindingId"], head["generation"], unit)
        else:
            result = next(
                (
                    v
                    for v in self._draft_links(
                        head["bindingId"], head["generation"]
                    ).visit_epochs
                    if v["visitUnitId"] == unit
                ),
                None,
            )
        if result is None:
            refuse("DRAFT_VISIT_NOT_FOUND", 404)
        return result

    def read(self, uid, offset, limit, generation=None, *, schedule_only=False):
        scope = self.store.scope(uid)
        base = {
            "authority": "source-observation",
            "supportedScheduleOccurrenceVersion": SCHEDULE_OCCURRENCE_VERSION,
            "coverage": "partial",
            "items": [],
            "total": 0,
        }
        if scope is None:
            return {**base, "status": "unbound"}
        current = scope["generation"]
        version = current if generation is None else generation
        base.update(
            bindingId=scope["bindingId"],
            platformStudyId=scope["platformStudyId"],
            isDraft=scope["isDraft"],
            generation=version,
        )
        if version == 0 and current == 0:
            return {**base, "status": "awaiting-source"}
        edition = self.store.edition(scope["bindingId"], version)
        if edition is None:
            refuse("GENERATION_NOT_FOUND", 404)
        if version == current and any(
            edition.get(key) != scope.get(key)
            for key in ("digest", "semanticTenantId", "semanticStudyId")
        ):
            refuse("HEAD_DIFFERS")
        summary = edition.pop("scheduleSummary", None)
        if schedule_only:
            if not isinstance(summary, dict):
                refuse("HEAD_ACCOUNTING_DIFFERS")
            edition.update(summary)
        missing = edition.get("missingByUnitKind")
        keys = (
            "total",
            "incomingTotal",
            "retained",
            "withdrawn",
            "missing",
            "rowsWithWarnings",
            "outOfScope",
        )
        if (
            any(type(edition.get(key)) is not int or edition[key] < 0 for key in keys)
            # Only later generations can carry or exclude earlier observations.
            or (
                version == 1
                and (
                    edition["incomingTotal"] != edition["total"]
                    or edition["outOfScope"] != 0
                )
            )
            or not isinstance(missing, dict)
            or any(type(n) is not int or n < 0 for n in missing.values())
            or sum(missing.values()) != edition["missing"]
            or edition.get("coverage")
            != (
                "partial"
                if edition["missing"]
                or edition["retained"]
                or edition["rowsWithWarnings"]
                else "ready"
            )
            or not isinstance(edition.get("byKind"), dict)
            or any(
                type(count) is not int or count < 0
                for count in edition["byKind"].values()
            )
            or sum(edition["byKind"].values()) != edition["total"]
            or max(
                edition["incomingTotal"],
                edition["retained"] + edition["withdrawn"],
                edition["rowsWithWarnings"],
            )
            > edition["total"]
        ):
            refuse("HEAD_ACCOUNTING_DIFFERS")
        if limit:
            edition.pop("cut", None)
        total = edition["total"]
        items = (
            self.store.page(
                scope["bindingId"],
                version,
                offset,
                limit,
                SCHEDULE_KINDS if schedule_only else [],
            )
            if limit and offset < total
            else []
        )
        if len(items) != min(limit, max(0, total - offset)) or len(
            {member["row"]["unitId"] for member in items}
        ) != len(items):
            refuse("PAGE_INCOMPLETE")
        proofs, effective = [], []
        for member in items:
            row = member["row"]
            if (
                member["originalStatus"] != row["sourceStatus"]
                or sha256_bytes(canonical_json(row)) != member["payloadHash"]
            ):
                refuse("PAGE_DIGEST_DIFFERS")
            proofs.append(
                {
                    "unitId": row["unitId"],
                    "originalStatus": member["originalStatus"],
                    "payloadHash": member["payloadHash"],
                }
            )
            effective.append({**row, "sourceStatus": member["status"]})
        return {
            **base,
            **edition,
            "status": "available",
            "items": effective,
            "itemProofs": proofs,
            "nextOffset": (
                offset + len(items) if limit and offset + len(items) < total else None
            ),
        }

    def _scope(self, uid, tenant, selection, binding):
        scope = self.store.scope(uid)
        if (
            not scope
            or not scope["isDraft"]
            or scope["bindingId"] != binding
            or scope["tenantId"] != tenant
            or selection.osbStudyUid != uid
            or scope["platformStudyId"] != selection.platformStudyId
        ):
            refuse("DRAFT_SCOPE_CHANGED")
        if scope["generation"] and (
            selection.semanticTenantId,
            selection.semanticStudyId,
        ) != (scope["semanticTenantId"], scope["semanticStudyId"]):
            refuse("SEMANTIC_SCOPE_CHANGED")
        return scope

    def stage(self, uid, tenant, digest, request):
        if (
            sha256_bytes(canonical_json([payload(row) for row in request.rows]))
            != digest
        ):
            refuse("CHUNK_DIGEST_INVALID", 422)
        if len({row.unitId for row in request.rows}) != len(request.rows):
            refuse("UNIT_DUPLICATE", 422)

        def persist():
            self._scope(uid, tenant, request.scope, request.bindingId)
            self.store.stage(request.bindingId, request.scope, digest, request.rows)
            return {"digest": digest, "count": len(request.rows)}

        return self.store.write_locked(uid, persist)

    def replace(self, uid, tenant, actor, request):
        edition = request.edition
        if sha256_bytes(canonical_json(edition.model_dump())) != request.digest:
            refuse("MANIFEST_DIGEST_INVALID", 422)
        if len({c.digest for c in edition.chunks}) != len(edition.chunks):
            refuse("CHUNK_DUPLICATE", 422)

        def persist():
            scope = self._scope(uid, tenant, edition, request.bindingId)
            if scope["digest"] == request.digest:
                if (
                    self.store.draft_schedule(
                        request.bindingId, scope["generation"], 0, 0
                    )
                    is None
                ):
                    self.store.store_draft_schedule(
                        request.bindingId,
                        scope["generation"],
                        self._draft_links(request.bindingId, scope["generation"]),
                    )
                return self.read(uid, 0, 0)
            if request.expectedGeneration != scope["generation"]:
                refuse("HEAD_CHANGED")
            same_cut = bool(
                scope["generation"]
                and int(edition.cut.revision) == int(scope["revision"])
            )
            if scope["generation"] and int(edition.cut.revision) < int(
                scope["revision"]
            ):
                refuse("SOURCE_REVISION_NOT_NEWER")
            prior = self.read(uid, 0, 0) if scope["generation"] else None
            cut = edition.cut.model_dump()
            plan_version = cut.get("scheduleOccurrenceVersion")
            if (
                prior
                and prior["cut"].get("scheduleOccurrenceVersion")
                and not plan_version
            ):
                refuse("SOURCE_CUT_SCHEDULE_VERSION_MISSING")
            unversioned = {
                k: v for k, v in cut.items() if k != "scheduleOccurrenceVersion"
            }
            has_reviews = "heldClaimIds" in cut
            passage_version = cut.get("reviewPassageVersion")
            if prior and "reviewPassageVersion" in prior["cut"] and not passage_version:
                refuse("SOURCE_CUT_REVIEW_PASSAGE_VERSION_MISSING")
            held_cut = {
                k: v for k, v in unversioned.items() if k != "reviewPassageVersion"
            }
            if prior and "heldClaimIds" in prior["cut"] and not has_reviews:
                refuse("SOURCE_CUT_REVIEW_INVENTORY_MISSING")
            review_upgrade = bool(
                same_cut
                and prior
                and has_reviews
                and "heldClaimIds" not in prior["cut"]
                and prior["cut"]
                == {k: v for k, v in held_cut.items() if k != "heldClaimIds"}
            )
            passage_upgrade = bool(
                same_cut and prior and passage_version and prior["cut"] == held_cut
            )
            plan_upgrade = bool(
                same_cut
                and prior
                and plan_version == SCHEDULE_OCCURRENCE_VERSION
                and "scheduleOccurrenceVersion" not in prior["cut"]
                and (unversioned == prior["cut"] or review_upgrade or passage_upgrade)
            )
            schedule_changes = (
                ScheduleUpgrade(
                    self._observations(
                        request.bindingId,
                        scope["generation"],
                        ["STUDY_ACTIVITY_SCHEDULE"],
                    )
                )
                if plan_upgrade
                else None
            )
            if (
                same_cut
                and not review_upgrade
                and not passage_upgrade
                and not plan_upgrade
                and (not prior or prior["cut"] != cut or prior["coverage"] != "partial")
            ):
                refuse("SOURCE_CUT_REPLAY_DIFFERS")
            edition_id = self.store.begin_edition(scope, edition, request.digest, actor)
            observed, seen, retained_proofs, repaired = set(), {}, {}, set()
            active, withdrawn = (
                set(edition.cut.activeClaimIds),
                set(edition.cut.withdrawnClaimIds),
            )
            suppressed = set(edition.cut.suppressedPriorDesignClaimIds)
            eligible = {
                "claim": active,
                "entity": set(edition.cut.activeEntityIds),
                "relationship": set(edition.cut.activeRelationshipIds),
            }
            if has_reviews:
                eligible["review"] = set(edition.cut.heldClaimIds)
            counts, schedule = Counter(), Counter()
            by_kind, schedule_kinds = Counter(), Counter()

            def count(member, incoming_item):
                if member["status"] in ("retained", "withdrawn"):
                    retained_proofs[member["unit"]] = (
                        member["status"],
                        member["payloadHash"],
                        member["kind"],
                    )
                by_kind[member["kind"]] += 1
                for stats in (
                    [counts, schedule] if member["kind"] in SCHEDULE_KINDS else [counts]
                ):
                    stats["total"] += 1
                    stats["incomingTotal"] += int(incoming_item)
                    stats[member["status"]] += 1
                    stats["rowsWithWarnings"] += int(bool(member["warnings"]))
                if member["kind"] in SCHEDULE_KINDS:
                    schedule_kinds[member["kind"]] += 1

            for chunk in edition.chunks:
                members = self.store.chunk_members(
                    request.bindingId,
                    edition,
                    chunk.digest,
                    schedule_upgrade=plan_upgrade,
                )
                if len(members) != chunk.count:
                    refuse("CHUNK_MISSING_OR_INCOMPLETE")
                for member in members:
                    unit = member["unit"]
                    if unit in seen:
                        refuse("UNIT_DUPLICATE", 422)
                    seen[unit] = member
                    family, _, identifier = unit.partition(":")
                    if (
                        family in {"entity", "relationship"}
                        and identifier not in eligible[family]
                    ):
                        refuse("GRAPH_UNIT_OUT_OF_DESIGN_SCOPE", 422)
                    if family == "review" and (
                        identifier not in eligible.get("review", set())
                        or member["status"] != "observed"
                        or member["kind"] != "sourceReview"
                        or not member["warnings"]
                        or (member.get("withoutPassage") and not passage_version)
                    ):
                        refuse("SOURCE_REVIEW_CUT_DIFFERS", 422)
                    if family in eligible and member["status"] == "observed":
                        observed.add(unit)
                    if unit.startswith("claim:"):
                        claim = unit[6:]
                        if (claim in withdrawn) != (
                            member["status"] == "withdrawn"
                        ) or (claim not in active and claim not in withdrawn):
                            refuse("CLAIM_CUT_DIFFERS", 422)
                    count(member, True)
                self.store.link(edition_id, members)
            carry, prior_units = [], set()
            grounded_member_changed = False
            omitted_observed = False
            for member in self.store.previous_members(
                request.bindingId, scope["generation"]
            ):
                unit = member["unit"]
                if unit in prior_units:
                    refuse("PREVIOUS_MEMBERS_INCOMPLETE")
                prior_units.add(unit)
                family, _, identifier = unit.partition(":")
                if unit in seen:
                    if (
                        (review_upgrade or passage_upgrade)
                        and not (
                            schedule_changes
                            and schedule_changes.permits(
                                unit, seen[unit].get("scheduleWitness")
                            )
                        )
                        and family != "review"
                        and (member["payloadHash"], member["status"])
                        != (seen[unit]["payloadHash"], seen[unit]["status"])
                    ):
                        refuse("SOURCE_CUT_REPLAY_DIFFERS")
                    if family in {"claim", "review"}:
                        verify_claim_revision(member, seen[unit])
                    member_upgrade = (
                        same_cut
                        and family == "review"
                        and member["status"] == seen[unit]["status"] == "observed"
                        and seen[unit].get("priorBlockMember") == member["payloadHash"]
                    )
                    if member_upgrade:
                        grounded_member_changed = True
                    if (
                        same_cut
                        and member["status"] == "observed"
                        and (seen[unit]["payloadHash"], seen[unit]["status"])
                        != (member["payloadHash"], "observed")
                        and not member_upgrade
                        and not (
                            passage_upgrade
                            and seen[unit].get("withoutPassage")
                            == member["payloadHash"]
                            and seen[unit]["status"] == "observed"
                        )
                        and not (
                            schedule_changes
                            and seen[unit]["status"] == "observed"
                            and schedule_changes.permits(
                                unit, seen[unit].get("scheduleWitness")
                            )
                        )
                    ):
                        refuse("SOURCE_CUT_REPLAY_DIFFERS")
                    if plan_upgrade and member["status"] != seen[unit]["status"]:
                        refuse("SOURCE_CUT_REPLAY_DIFFERS")
                    if (
                        same_cut
                        and member["status"] != "observed"
                        and seen[unit]["status"] == "observed"
                    ):
                        repaired.add(unit)
                    seen.pop(unit)
                    continue
                if member["status"] == "observed":
                    omitted_observed = True
                if (
                    plan_upgrade
                    or passage_upgrade
                    or (review_upgrade and family != "review")
                ) and member["status"] == "observed":
                    refuse("SOURCE_CUT_REPLAY_DIFFERS")
                if (family in {"claim", "review"} and identifier in suppressed) or (
                    family in {"entity", "relationship"}
                    and identifier not in eligible[family]
                ):
                    counts["outOfScope"] += 1
                    if member["kind"] in SCHEDULE_KINDS:
                        schedule["outOfScope"] += 1
                    continue
                if not same_cut:
                    member["status"] = (
                        "withdrawn"
                        if member["status"] == "withdrawn"
                        or (family == "claim" and identifier in withdrawn)
                        or (
                            family == "review"
                            and (identifier in active or identifier in withdrawn)
                        )
                        else "retained"
                    )
                elif member["status"] == "observed":
                    observed.add(unit)
                count(member, False)
                carry.append(member)
                if len(carry) == CARRY_BATCH_SIZE:
                    self.store.link(edition_id, carry)
                    carry = []
            if prior and len(prior_units) != prior["total"]:
                refuse("PREVIOUS_MEMBERS_INCOMPLETE")
            if carry:
                self.store.link(edition_id, carry)

            if review_upgrade and any(not unit.startswith("review:") for unit in seen):
                refuse("SOURCE_CUT_REPLAY_DIFFERS")
            if (passage_upgrade or (plan_upgrade and not review_upgrade)) and seen:
                refuse("SOURCE_CUT_REPLAY_DIFFERS")
            if grounded_member_changed and (omitted_observed or seen):
                refuse("SOURCE_CUT_REPLAY_DIFFERS")
            if (
                same_cut
                and not review_upgrade
                and not passage_upgrade
                and not plan_upgrade
                and not seen
                and not repaired
                and not grounded_member_changed
            ):
                refuse("SOURCE_CUT_REPLAY_DIFFERS")

            def summary(stats, kinds, missing):
                hasher = hashlib.sha256()
                for unit in sorted(retained_proofs):
                    status, digest, kind = retained_proofs[unit]
                    if kind in kinds:
                        hasher.update(
                            (canonical_json([unit, status, digest]) + "\n").encode(
                                "utf-8"
                            )
                        )
                return {
                    **{
                        key: stats[key]
                        for key in (
                            "total",
                            "incomingTotal",
                            "retained",
                            "withdrawn",
                            "rowsWithWarnings",
                        )
                    },
                    "missing": sum(missing.values()),
                    "missingByUnitKind": missing,
                    "outOfScope": stats["outOfScope"],
                    "byKind": dict(kinds),
                    "retainedSourceDigest": "sha256:" + hasher.hexdigest(),
                    "coverage": (
                        "partial"
                        if any(missing.values())
                        or stats["retained"]
                        or stats["rowsWithWarnings"]
                        else "ready"
                    ),
                }

            missing = {
                family: sum(family + ":" + uid not in observed for uid in ids)
                for family, ids in eligible.items()
            }
            result = summary(counts, by_kind, missing)
            # Missing active claims have unknown kinds until their source arrives.
            result["scheduleSummary"] = summary(
                schedule,
                schedule_kinds,
                {k: v for k, v in missing.items() if k != "review"},
            )
            generation = scope["generation"] + 1
            self.store.store_draft_schedule(
                request.bindingId,
                generation,
                self._draft_links(request.bindingId, generation),
            )
            self.store.publish(request.bindingId, edition_id, result)
            return self.read(uid, 0, 0)

        return self.store.write_locked(uid, persist)

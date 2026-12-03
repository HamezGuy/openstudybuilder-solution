"""Original-bound visit and activity relationships in a working source edition."""

import re
from collections import defaultdict
from typing import Literal, NamedTuple

from pydantic import BaseModel

GRAPH_VERSION = "working-source-schedule-links/1"
ASSIGNMENT = "STUDY_ACTIVITY_SCHEDULE"
ENDPOINTS = {
    "visit": ("STUDY_VISIT", "visitId"),
    "activity": ("STUDY_SOA_ACTIVITY", "activityId"),
}
GRAPH_KINDS = [ASSIGNMENT, "STUDY_EPOCH", *(kind for kind, _ in ENDPOINTS.values())]


class DraftCitation(BaseModel):
    documentVersionId: str
    documentContentHash: str
    sourceLocator: str


class DraftEpochCandidate(BaseModel):
    unitId: str
    label: str | None
    epochId: str | None
    citation: DraftCitation
    declaredBy: list[Literal["visit.epochId", "epoch.visitIds"]]


class DraftEpochReading(BaseModel):
    id: str | None
    state: Literal[
        "original_unresolved", "identifier_unstated", "missing", "linked", "ambiguous"
    ]
    candidates: list[DraftEpochCandidate]


class DraftVisitEpoch(BaseModel):
    visitUnitId: str
    citation: DraftCitation | None
    epoch: DraftEpochReading


class DraftScheduleGraph(NamedTuple):
    placements: list[dict]
    visit_epochs: list[dict]


class DraftEndpointCandidate(BaseModel):
    epoch: DraftEpochReading | None = None
    unitId: str
    claimId: str
    label: str | None
    citation: DraftCitation
    prerequisiteStates: dict[str, str]
    warnings: list[str]


class DraftEndpoint(BaseModel):
    id: str | None
    state: Literal[
        "original_unresolved", "identifier_unstated", "missing", "linked", "ambiguous"
    ]
    candidates: list[DraftEndpointCandidate]


class DraftPlacement(BaseModel):
    assignmentUnitId: str
    citation: DraftCitation | None
    warnings: list[str]
    activity: DraftEndpoint
    visit: DraftEndpoint


class DraftPlacementsPage(BaseModel):
    authority: Literal["source-observation"]
    graphVersion: Literal["working-source-schedule-links/1"]
    status: Literal["unbound", "awaiting-source", "available"]
    basis: (
        Literal["native-draft-relationships", "verified-edition-observations"] | None
    ) = None
    bindingId: str | None = None
    platformStudyId: str | None = None
    generation: int | None = None
    digest: str | None = None
    total: int
    nextOffset: int | None
    items: list[DraftPlacement]


def selected_placements(links, offset, limit, visit=None, activity=None, units=None):
    selected = [
        placement
        for placement in links
        if (units is None or placement["assignmentUnitId"] in units)
        and all(
            not requested
            or any(c["unitId"] == requested for c in placement[role]["candidates"])
            for role, requested in (("visit", visit), ("activity", activity))
        )
    ]
    return len(selected), selected[offset : offset + limit]


def primary_citation(row):
    provenance = row.get("provenance")
    if not isinstance(provenance, dict) or not isinstance(
        provenance.get("citations"), list
    ):
        return None
    key = provenance.get("primaryProvenanceId")
    if not isinstance(key, str) or not key:
        return None
    primary = [
        c
        for c in provenance["citations"]
        if isinstance(c, dict) and c.get("provenanceId") == key
    ]
    if len(primary) != 1:
        return None
    citation = primary[0]
    version, digest = (
        citation.get("documentVersionId"),
        citation.get("documentContentHash"),
    )
    if not isinstance(version, str) or not version or not isinstance(digest, str):
        return None
    digest = digest.removeprefix("sha256:").lower()
    if not re.fullmatch("[0-9a-f]{64}", digest):
        return None
    locator = next(
        (
            citation[key]
            for key in ("cellIdRef", "sourceSpanRef", "documentPartRef")
            if isinstance(citation.get(key), str) and citation[key]
        ),
        None,
    )
    if not locator:
        return None
    return {
        "documentVersionId": version,
        "documentContentHash": "sha256:" + digest,
        "sourceLocator": locator,
    }


def endpoint_reading(identifier, candidates, scoped):
    if not scoped:
        state = "original_unresolved"
    elif not identifier:
        state = "identifier_unstated"
    elif not candidates:
        state = "missing"
    else:
        state = "linked" if len(candidates) == 1 else "ambiguous"
    return {
        "id": identifier,
        "state": state,
        "candidates": sorted(candidates, key=lambda item: item["unitId"]),
    }


def epoch_readings(visits, epochs):
    by_id = defaultdict(list)
    by_visit = defaultdict(list)
    for row, original, citation in epochs:
        fields = row["fields"]
        epoch_id = fields.get("epochId")
        item = {
            "unitId": row["unitId"],
            "label": row.get("label"),
            "epochId": epoch_id if isinstance(epoch_id, str) else None,
            "citation": citation,
        }
        if isinstance(epoch_id, str) and epoch_id:
            by_id[(original, epoch_id)].append(item)
        if isinstance(fields.get("visitIds"), list):
            for visit_id in {
                value
                for value in fields["visitIds"]
                if isinstance(value, str) and value
            }:
                by_visit[(original, visit_id)].append(item)
    visit_identity_counts = defaultdict(int)
    for row, original, _ in visits:
        visit_id = row["fields"].get("visitId")
        if original and isinstance(visit_id, str) and visit_id:
            visit_identity_counts[(original, visit_id)] += 1
    result = {}
    for row, original, citation in visits:
        fields = row["fields"]
        epoch_id = fields.get("epochId")
        if not isinstance(epoch_id, str) or not epoch_id:
            epoch_id = None
        visit_id = fields.get("visitId")
        direct = by_id.get((original, epoch_id), []) if epoch_id and original else []
        reverse = (
            by_visit.get((original, visit_id), [])
            if isinstance(visit_id, str) and original
            else []
        )
        candidates = {}
        for basis, values in (("visit.epochId", direct), ("epoch.visitIds", reverse)):
            for value in values:
                candidate = candidates.setdefault(
                    value["unitId"], {**value, "declaredBy": []}
                )
                candidate["declaredBy"].append(basis)
        reading = endpoint_reading(epoch_id, candidates.values(), bool(original))
        if candidates:
            unique_reverse = (
                not reverse
                or bool(direct)
                or visit_identity_counts[(original, visit_id)] == 1
            )
            reading["state"] = (
                "linked"
                if len(candidates) == 1 and (not epoch_id or direct) and unique_reverse
                else "ambiguous"
            )
        result[row["unitId"]] = {
            "visitUnitId": row["unitId"],
            "citation": citation,
            "epoch": reading,
        }
    return result


def draft_schedule_links(rows):
    targets = defaultdict(list)
    assignments = []
    visits, epochs = [], []
    for row in rows:
        claim = row.get("claimId")
        if (
            row.get("sourceStatus") != "observed"
            or not isinstance(claim, str)
            or row["unitId"] != "claim:" + claim
        ):
            continue
        fields = row["fields"]
        citation = primary_citation(row)
        original = (
            (citation["documentVersionId"], citation["documentContentHash"])
            if citation
            else None
        )
        if row["kind"] == "STUDY_VISIT":
            visits.append((row, original, citation))
        if row["kind"] == "STUDY_EPOCH" and original:
            epochs.append((row, original, citation))
        if row["kind"] == ASSIGNMENT:
            assignments.append((row, original, citation))
        elif original:
            for role, (kind, field) in ENDPOINTS.items():
                if (
                    row["kind"] != kind
                    or not isinstance(fields.get(field), str)
                    or not fields[field]
                ):
                    continue
                prerequisites = fields.get("planningPrerequisites")
                states = (
                    {
                        key: value["state"]
                        for key, value in prerequisites.items()
                        if isinstance(value, dict)
                        and isinstance(value.get("state"), str)
                    }
                    if isinstance(prerequisites, dict)
                    else {}
                )
                targets[(original, role, fields[field])].append(
                    {
                        "unitId": row["unitId"],
                        "label": row.get("label"),
                        "claimId": claim,
                        "citation": citation,
                        "warnings": row["warnings"],
                        "prerequisiteStates": states,
                    }
                )
    visit_epochs = epoch_readings(visits, epochs)
    for (_, role, _), candidates in targets.items():
        if role == "visit":
            for candidate in candidates:
                candidate["epoch"] = visit_epochs[candidate["unitId"]]["epoch"]
    results = []
    for row, original, citation in assignments:
        placement = {
            "assignmentUnitId": row["unitId"],
            "citation": citation,
            "warnings": row["warnings"],
        }
        for role, (_, field) in ENDPOINTS.items():
            identifier = row["fields"].get(field)
            if not isinstance(identifier, str) or not identifier:
                identifier = None
            placement[role] = endpoint_reading(
                identifier, targets[(original, role, identifier)], bool(original)
            )
        results.append(placement)
    return DraftScheduleGraph(
        sorted(results, key=lambda p: p["assignmentUnitId"]),
        [visit_epochs[key] for key in sorted(visit_epochs)],
    )

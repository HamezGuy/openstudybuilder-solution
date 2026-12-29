"""Request 1.5.0 states the facts that were held before it was built, and only it does."""

import json
from copy import deepcopy
from pathlib import Path
from typing import Any, get_type_hints

import pytest
from jsonschema import Draft202012Validator

from clinical_mdr_api.generated.platform_contracts import (
    osb_candidate_request_v1 as generated,
)
from clinical_mdr_api.services.integrations import candidate_set as module
from clinical_mdr_api.tests.unit.services.test_candidate_set_v1 import (
    STUDY_ID,
    TENANT_ID,
    _code,
    _fixture,
    _refresh,
    _set_contract_version,
)
from clinical_mdr_api.tests.unit.services.test_osb_candidate_set_generation import (
    OPENAPI_HASH,
    STUDY,
    TENANT,
    FakeMapping,
    FakeQuery,
    _request_bundle,
)

SCHEMA = json.loads(
    (
        Path(__file__).resolve().parents[3]
        / "schemas/platform/osb-candidate-request-v1.schema.json"
    ).read_text()
)
# The census and the version conditions of the request. The builders of these
# tests shorten its other members.
VALIDATOR = Draft202012Validator(
    {
        "$defs": SCHEMA["$defs"],
        "allOf": SCHEMA["allOf"],
        "properties": {
            name: SCHEMA["properties"][name]
            for name in ("contractVersion", "inputConservation")
        },
    }
)
VERSION_REQUIRED = "OSB_UPSTREAM_HOLDS_REQUEST_VERSION_REQUIRED"
CENSUS_MISMATCH = "OSB_CANDIDATE_REQUEST_CENSUS_MISMATCH"


def _holds() -> dict[str, Any]:
    """The source held one fact whose first revision stays, the semantic layer held a new one."""
    return {
        "upstreamHeld": {
            "count": 2,
            "byCode": {
                "SOURCE_FACT_CANONICAL_HASH_DRIFT": 1,
                "SOURCE_FACT_REVISION_SEQUENCE_GAP": 1,
            },
            "listed": [
                {
                    "factId": "held-a",
                    "revision": 2,
                    "code": "SOURCE_FACT_CANONICAL_HASH_DRIFT",
                    "rule": "il-produce-member-holds@1",
                },
                {
                    "factId": "held-b",
                    "revision": 1,
                    "code": "SOURCE_FACT_REVISION_SEQUENCE_GAP",
                    "rule": "source-fact-element-holds@1",
                },
            ],
        },
        "upstreamKept": [
            {
                "factId": "held-a",
                "keptRevision": 1,
                "holdCode": "SOURCE_FACT_CANONICAL_HASH_DRIFT",
            }
        ],
    }


def _stating(values: list, version: str, stated: dict[str, Any]) -> list:
    _set_contract_version(values, version)
    values[0]["inputConservation"]["upstreamExclusions"] = {
        "sourcePackageCensusHash": None,
        "excludedSigned": 0,
        "quarantined": 0,
        **stated,
    }
    _refresh(values)
    return values


def test_a_request_that_states_held_and_kept_facts_is_taken_as_it_is():
    values = _stating(list(_fixture()), "1.5.0", _holds())
    before = deepcopy(values)
    module.verify_candidate_request_artifact(
        *values[:2], TENANT_ID, STUDY_ID, *values[2:]
    )
    assert values == before
    VALIDATOR.validate(values[0])


def test_the_siblings_of_a_held_fact_get_their_candidates(monkeypatch):
    """A hold is stated, never answered: the set holds the members and says nothing of the held fact."""
    without = list(_request_bundle())
    _set_contract_version(without, "1.4.0")
    answers = []
    for values in (without, _stating(list(_request_bundle()), "1.5.0", _holds())):
        mapping = FakeMapping()
        monkeypatch.setattr(module, "db", FakeQuery())
        answers.append(
            module.generate_candidate_set(
                request_payload=values[0],
                artifact=values[1],
                tenant_id=TENANT,
                platform_study_id=STUDY,
                osb_openapi_hash=OPENAPI_HASH,
                actor="service:osb",
                signed_envelope=values[2],
                signature_verification=values[3],
                mapping_context_service=mapping,
            )["payload"]
        )
        assert mapping.requested_fact_ids == [["fact-eligibility-age-18"]]
    assert answers[0]["contractVersion"] == answers[1]["contractVersion"]
    assert answers[0]["candidateRecords"] == answers[1]["candidateRecords"]
    assert answers[0]["conservation"]["counts"] == answers[1]["conservation"]["counts"]
    assert "held-a" not in json.dumps(answers[1])


@pytest.mark.parametrize(
    "version,stated",
    [
        ("1.4.0", _holds()),
        ("1.0.0", {"upstreamKept": []}),
        ("1.5.0", {}),
        ("1.5.0", {"upstreamHeld": _holds()["upstreamHeld"]}),
        ("1.5.0", None),
    ],
)
def test_only_request_1_5_0_states_held_facts_and_it_always_does(version, stated):
    values = _stating(list(_fixture()), version, stated or {})
    if stated is None:
        del values[0]["inputConservation"]["upstreamExclusions"]
        _refresh(values)
    assert _code(tuple(values)) == VERSION_REQUIRED
    assert not VALIDATOR.is_valid(values[0])


def test_a_request_without_held_facts_is_taken_as_before():
    values = _stating(list(_fixture()), "1.4.0", {})
    module.verify_candidate_request_artifact(
        *values[:2], TENANT_ID, STUDY_ID, *values[2:]
    )
    VALIDATOR.validate(values[0])


@pytest.mark.parametrize(
    "malform",
    [
        lambda holds: holds.update(upstreamHeld=None),
        lambda holds: holds.update(upstreamKept={}),
        lambda holds: holds["upstreamHeld"].update(count=0, byCode={}, listed=[]),
        lambda holds: holds["upstreamHeld"].update(count="2"),
        lambda holds: holds["upstreamHeld"].update(note="held"),
        lambda holds: holds["upstreamHeld"]["byCode"].update(lower_case=1),
        lambda holds: holds["upstreamHeld"]["byCode"].update(MORE=0),
        lambda holds: holds["upstreamHeld"]["listed"][0].pop("rule"),
        lambda holds: holds["upstreamHeld"]["listed"][0].update(rule="by hand"),
        lambda holds: holds["upstreamHeld"]["listed"][0].update(revision=0),
        lambda holds: holds["upstreamHeld"]["listed"][0].update(quote="private"),
        lambda holds: holds["upstreamKept"][0].pop("holdCode"),
        lambda holds: holds["upstreamKept"][0].update(keptRevision=0),
        lambda holds: holds["upstreamKept"][0].update(factId=""),
    ],
)
def test_schema_and_native_intake_refuse_a_malformed_statement(malform):
    holds = _holds()
    malform(holds)
    values = _stating(list(_fixture()), "1.5.0", holds)
    assert _code(tuple(values)) == CENSUS_MISMATCH
    assert not VALIDATOR.is_valid(values[0])


@pytest.mark.parametrize(
    "contradict",
    [
        lambda holds: holds["upstreamHeld"].update(count=3),
        lambda holds: holds["upstreamHeld"]["listed"].pop(),
        lambda holds: holds["upstreamHeld"]["listed"][1].update(factId="held-a"),
        # fact-0001 is a member of the request, so it cannot be held out of it.
        lambda holds: holds["upstreamHeld"]["listed"][1].update(factId="fact-0001"),
        lambda holds: holds["upstreamKept"][0].update(factId="fact-0001"),
        lambda holds: holds["upstreamKept"][0].update(factId="never-held"),
        lambda holds: holds["upstreamKept"].append(holds["upstreamKept"][0]),
    ],
)
def test_a_statement_that_contradicts_itself_or_the_members_is_refused(contradict):
    holds = _holds()
    contradict(holds)
    assert _code(tuple(_stating(list(_fixture()), "1.5.0", holds))) == CENSUS_MISMATCH


def test_more_held_facts_than_the_list_names_are_counted():
    holds = _holds()
    code = "SOURCE_FACT_CANONICAL_HASH_DRIFT"
    row = holds["upstreamHeld"]["listed"][0]
    holds["upstreamHeld"] = {
        "count": 201,
        "byCode": {code: 201},
        "listed": [{**row, "factId": f"held-{index:03d}"} for index in range(200)],
    }
    holds["upstreamKept"] = [
        {"factId": "held-200", "keptRevision": 1, "holdCode": code}
    ]
    values = _stating(list(_fixture()), "1.5.0", holds)
    module.verify_candidate_request_artifact(
        *values[:2], TENANT_ID, STUDY_ID, *values[2:]
    )
    VALIDATOR.validate(values[0])

    holds["upstreamHeld"]["listed"].append({**row, "factId": "held-200"})
    values = _stating(list(_fixture()), "1.5.0", holds)
    assert _code(tuple(values)) == CENSUS_MISMATCH
    assert not VALIDATOR.is_valid(values[0])


def test_the_generated_types_name_both_statements():
    fields = get_type_hints(generated.OsbCandidateUpstreamExclusionsV1)
    assert fields["upstreamHeld"] is generated.OsbCandidateUpstreamHeldV1
    assert fields["upstreamKept"] == list[generated.OsbCandidateUpstreamKeptFactV1]

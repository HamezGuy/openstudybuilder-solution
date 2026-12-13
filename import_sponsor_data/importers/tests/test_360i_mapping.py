"""Pure-mapper tests for the 360i payload -> OSB API-plan mapping.

No network, no database: these pin the doctrine the importer must not drift
from â€” deterministic identity minting, the carrier-epoch honesty rule, STOP
on unknown vocabulary, and window offsets relative to the scheduled day.
"""

# exact == [] / == {} comparisons are the assertion
# tests exercise private helpers directly
# pylint: disable=use-implicit-booleaness-not-comparison,protected-access

from ..mappings import payload_to_osb as mapping


def _payload(**over):
    base = {
        "formatVersion": "osb360i/1.0",
        "source": {
            "studyId": "proj-05bb9341-study",
            "buildHash": "b" * 64,
            "projectId": "proj-05bb9341",
            "projectName": "Widget Phase 3",
        },
        "study": {
            "name": "WID-301",
            "studyNumberSource": "WID-301",
            "acronym": "WID301",
            "registryIdentifiers": {},
            "attributes": {"sponsor": "Widget Pharma"},
        },
        "studyPurpose": {
            "objectives": [],
            "endpoints": [],
            "criteria": [],
            "blockers": [],
            "reconciliation": {
                "sourceAssertions": 0,
                "mappedAssertions": 0,
                "blockedAssertions": 0,
                "objectives": 0,
                "endpoints": 0,
                "criteria": 0,
                "balanced": True,
            },
        },
        "epochs": [
            {"name": "Screening", "ordinal": 1, "visitRefs": ["V_SCREEN"]},
            {"name": "Treatment Period", "ordinal": 2, "visitRefs": ["V_BASE", "V_W4"]},
        ],
        "visits": [
            {
                "refKey": "V_SCREEN",
                "name": "Screening",
                "ordinal": 1,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "epochRef": 0,
                "scheduleDay": -14,
                "minDay": -16,
                "maxDay": -12,
            },
            {
                "refKey": "V_BASE",
                "name": "Baseline",
                "ordinal": 2,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "epochRef": 1,
                "scheduleDay": 0,
            },
            {
                "refKey": "V_W4",
                "name": "Week 4",
                "ordinal": 3,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "epochRef": 1,
                "scheduleDay": 28,
                "minDay": 25,
                "maxDay": 31,
            },
        ],
        "arms": [{"name": "Widgetinib 10 mg", "description": "Active"}],
        "nonArmGroupClasses": [],
        "odm": {
            "forms": [],
            "codelists": [
                {
                    "name": "X360I_CL_abcd1234",
                    "terms": [
                        {"decode": "Mild", "value": "MILD", "order": 1},
                        {"decode": "Severe", "value": "SEVERE", "order": 2},
                    ],
                }
            ],
            "units": ["mmHg"],
        },
        "formVisitMatrix": [],
        "sourceBundle": {},
        "_mappingCensus": {"observed": {"unmapped": 0}},
    }
    base.update(over)
    return base


def test_project_number_is_deterministic_and_project_scoped():
    p = _payload()
    assert mapping.project_number_for(p) == mapping.project_number_for(p)
    assert mapping.project_number_for(p).startswith("360I-")
    # A different project yields a different number.
    q = _payload(source={**p["source"], "projectId": "proj-other"})
    assert mapping.project_number_for(q) != mapping.project_number_for(p)


def test_study_number_is_deterministic_numeric():
    p = _payload()
    n1 = mapping.study_number_for(p)
    assert n1 == mapping.study_number_for(p)
    assert n1.isdigit()


def test_study_purpose_plan_preserves_dependency_links_and_assertion_balance():
    purpose = {
        "objectives": [
            {
                "refKey": "OBJ-P1",
                "aliasRefKeys": ["OBJ-1"],
                "text": "Compare treatment A with treatment B.",
                "level": "PRIMARY",
                "sourceAssertionIds": ["objective-a", "objective-b"],
                "evidence": [],
            }
        ],
        "endpoints": [
            {
                "refKey": "EP-P1",
                "aliasRefKeys": [],
                "objectiveRef": "OBJ-1",
                "text": "Total insulin used.",
                "level": "PRIMARY",
                "timeframe": "During the final 10 days",
                "sourceAssertionIds": ["endpoint-a"],
                "evidence": [],
            }
        ],
        "criteria": [
            {
                "refKey": "I-01",
                "aliasRefKeys": [],
                "text": "Adults aged 18 years and older.",
                "type": "INCLUSION",
                "sourceAssertionIds": ["criterion-a"],
                "evidence": [],
            }
        ],
        "blockers": [
            {
                "kind": "endpoint",
                "refKey": "EP-X",
                "code": "OSB_ENDPOINT_OBJECTIVE_LINK_REVIEW_REQUIRED",
                "detail": "No reviewed objective link.",
                "sourceAssertionIds": ["endpoint-x"],
            }
        ],
        "reconciliation": {
            "sourceAssertions": 5,
            "mappedAssertions": 4,
            "blockedAssertions": 1,
            "objectives": 1,
            "endpoints": 1,
            "criteria": 1,
            "balanced": True,
        },
    }

    plan = mapping.study_purpose_plan(_payload(studyPurpose=purpose))

    assert plan["objectives"][0]["level_name"] == "Primary Objective"
    assert plan["endpoints"][0]["objective_ref"] == "OBJ-P1"
    assert plan["endpoints"][0]["level_name"] == "Primary Outcome Measure"
    assert plan["criteria"][0]["type_name"] == "Inclusion Criteria"
    assert plan["blockers"][0]["refKey"] == "EP-X"


def test_stated_epochs_pass_through_without_scaffolding():
    plans, scaffolded = mapping.epochs_plan(_payload())
    assert not scaffolded
    assert [p["name"] for p in plans] == ["Screening", "Treatment Period"]
    assert all(not p["scaffolding"] for p in plans)


def test_explicit_withdrawal_criterion_preserves_wording_type_and_evidence():
    text = "Withdrawal of consent. Further observation stops from consent withdrawal."
    evidence = [{"documentId": "protocol", "page": 14, "section": "8.3"}]
    purpose = {
        "objectives": [],
        "endpoints": [],
        "criteria": [
            {
                "refKey": "withdrawal-consent",
                "text": text,
                "type": "WITHDRAWAL",
                "sourceAssertionIds": ["source-withdrawal"],
                "evidence": evidence,
            }
        ],
        "blockers": [],
        "reconciliation": {
            "balanced": True,
            "sourceAssertions": 1,
            "mappedAssertions": 1,
            "blockedAssertions": 0,
            "objectives": 0,
            "endpoints": 0,
            "criteria": 1,
        },
    }
    plan = mapping.study_purpose_plan(_payload(studyPurpose=purpose))
    assert plan["criteria"] == [
        {
            "ref": "withdrawal-consent",
            "text": text,
            "type": "WITHDRAWAL",
            "type_name": "Withdrawal Criteria",
            "category": None,
            "source_assertion_ids": ["source-withdrawal"],
            "evidence": evidence,
        }
    ]


def test_no_epochs_preserves_missing_structure_without_inventing_carrier():
    plans, scaffolded = mapping.epochs_plan(_payload(epochs=[]))
    assert not scaffolded
    assert plans == []


def test_visit_plan_windows_are_offsets_and_anchor_is_day_zero():
    plans = mapping.visit_plan(_payload(), {})
    by_ref = {p["refKey"]: p for p in plans}
    assert by_ref["V_SCREEN"]["min_window"] == -2
    assert by_ref["V_SCREEN"]["max_window"] == 2
    assert by_ref["V_W4"]["min_window"] == -3
    assert by_ref["V_W4"]["max_window"] == 3
    # Baseline (day 0) is the global anchor, not the first visit.
    assert by_ref["V_BASE"]["is_global_anchor_visit"]
    assert not by_ref["V_SCREEN"]["is_global_anchor_visit"]
    # Protocol-stated names ride verbatim (visit-naming doctrine).
    assert by_ref["V_W4"]["visit_name"] == "Week 4"


def test_anchor_is_earliest_visit_and_times_rebase_to_it_when_no_day_zero():
    # OSB requires the anchor at day 0 AND visit_number increasing with time.
    # With no day-0 visit, the EARLIEST dated visit is the anchor and its day
    # becomes the origin: it rebases to 0 and every other visit gets a positive
    # offset (never a negative time before the anchor, which OSB rejects).
    p = _payload(
        epochs=[],
        visits=[
            {
                "refKey": "V_D1",
                "name": "Day 1",
                "ordinal": 1,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "scheduleDay": 1,
            },
            {
                "refKey": "V_DN10",
                "name": "Day -10",
                "ordinal": 2,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "scheduleDay": -10,
            },
            {
                "refKey": "V_D20",
                "name": "Day 20",
                "ordinal": 3,
                "type": "scheduled",
                "visitTypeName": "Treatment",
                "scheduleDay": 20,
            },
        ],
    )
    plans = {pl["refKey"]: pl for pl in mapping.visit_plan(p, {})}
    # Earliest (day -10) is the anchor, rebased to 0.
    assert plans["V_DN10"]["is_global_anchor_visit"] is True
    assert plans["V_DN10"]["time_value"] == 0
    assert plans["V_DN10"]["visit_number"] == 1
    # Others rebased relative to -10: day 1 -> +11, day 20 -> +30.
    assert plans["V_D1"]["time_value"] == 11 and plans["V_D1"]["visit_number"] == 2
    assert plans["V_D20"]["time_value"] == 30 and plans["V_D20"]["visit_number"] == 3
    # No visit sits before the anchor.
    assert all(pl["time_value"] >= 0 for pl in plans.values())
    # visit_number strictly increases with time_value.
    ordered = sorted(plans.values(), key=lambda pl: pl["time_value"])
    assert [pl["visit_number"] for pl in ordered] == [1, 2, 3]


def test_unknown_visit_type_stops_instead_of_coercing():
    p = _payload()
    p["visits"][0] = {**p["visits"][0], "type": "telepathic"}
    plans = mapping.visit_plan(p, {})
    stopped = [x for x in plans if x.get("stop")]
    assert len(stopped) == 1
    assert stopped[0]["refKey"] == "V_SCREEN"
    assert "telepathic" in stopped[0]["stop"]


def test_epoch_subtype_candidates_try_stated_name_first():
    candidates = mapping.epoch_subtype_candidates("Treatment Period")
    assert candidates[0] == "Treatment Period"
    assert "Treatment" in candidates  # the Period-stripped fallback


def test_codelists_and_units_plans():
    p = _payload()
    cls = mapping.codelists_plan(p)
    assert cls[0]["name"] == "X360I_CL_abcd1234"
    assert [t["submission_value"] for t in cls[0]["terms"]] == ["MILD", "SEVERE"]
    assert mapping.units_plan(p) == [{"key": "unresolved:mmHg", "spellings": ["mmHg"]}]


def test_measured_unit_groups_are_versioned_complete_and_preserve_exact_spellings():
    from copy import deepcopy

    import pytest

    odm = {
        "units": ["G/L", "g/L", "BEATS/MIN", "bpm", "breaths/min", " unknown "],
        "unitGovernanceVersion": "measured-unit/1",
        "unitGovernance": [
            {"key": "10^9/L", "spellings": ["G/L"]},
            {"key": "g/L", "spellings": ["g/L"]},
            {"key": "beats/min", "spellings": ["BEATS/MIN", "bpm"]},
            {"key": "breaths/min", "spellings": ["breaths/min"]},
            {"key": "unresolved: unknown ", "spellings": [" unknown "]},
        ],
    }
    before = deepcopy(odm)
    plans = mapping.units_plan({"odm": odm})
    assert next(p for p in plans if p["key"] == "beats/min")["spellings"] == [
        "BEATS/MIN",
        "bpm",
    ]
    assert next(p for p in plans if p["key"].startswith("unresolved:"))[
        "spellings"
    ] == [" unknown "]
    assert odm == before
    for version in [None, "measured-unit/3", ""]:
        with pytest.raises(ValueError, match="OSB_UNIT_GOVERNANCE_VERSION_UNSUPPORTED"):
            mapping.units_plan({"odm": {**odm, "unitGovernanceVersion": version}})
    malformed = deepcopy(odm)
    malformed["unitGovernance"].pop()
    with pytest.raises(ValueError, match="OSB_UNIT_GOVERNANCE_COVERAGE_INVALID"):
        mapping.units_plan({"odm": malformed})
    malformed = deepcopy(odm)
    malformed["unitGovernance"][-1]["catalogueTerm"] = "unknown"
    with pytest.raises(ValueError, match="OSB_UNIT_UNRESOLVED_ALIAS_FORBIDDEN"):
        mapping.units_plan({"odm": malformed})
    malformed = deepcopy(odm)
    malformed["unitGovernance"][-1] = {"key": "other", "spellings": ["bpm"]}
    with pytest.raises(ValueError, match="OSB_UNIT_GOVERNANCE_SPELLING_AMBIGUOUS"):
        mapping.units_plan({"odm": malformed})


def test_current_measured_unit_version_requires_exact_governed_kernel():
    from copy import deepcopy

    import pytest

    odm = {
        "units": ["mg/kg", "milligrams per kilogram", "G/L", "g/L"],
        "unitGovernanceVersion": "measured-unit/2",
        "unitGovernanceKernel": "governed-unit/3",
        "unitGovernance": [
            {"key": "mg/kg", "spellings": ["mg/kg", "milligrams per kilogram"]},
            {"key": "10^9/L", "spellings": ["G/L"]},
            {"key": "g/L", "spellings": ["g/L"]},
        ],
    }
    before = deepcopy(odm)
    current = mapping.units_plan({"odm": odm})
    assert current == mapping.units_plan(
        {"odm": {**odm, "unitGovernanceVersion": "measured-unit/1"}}
    )
    assert odm == before
    assert next(p for p in current if p["key"] == "mg/kg")["spellings"] == [
        "mg/kg",
        "milligrams per kilogram",
    ]
    missing_kernel = {
        key: value for key, value in odm.items() if key != "unitGovernanceKernel"
    }
    for invalid in [missing_kernel] + [
        {**odm, "unitGovernanceKernel": kernel}
        for kernel in [
            None,
            "",
            "governed-unit/1",
            "governed-unit/2",
            "governed-unit/4",
            3,
        ]
    ]:
        with pytest.raises(ValueError, match="OSB_UNIT_GOVERNANCE_VERSION_UNSUPPORTED"):
            mapping.units_plan({"odm": invalid})
    incomplete = deepcopy(odm)
    incomplete["unitGovernance"].pop()
    with pytest.raises(ValueError, match="OSB_UNIT_GOVERNANCE_COVERAGE_INVALID"):
        mapping.units_plan({"odm": incomplete})


def test_legacy_dimension_groups_never_authorize_unit_aliases():
    plans = mapping.units_plan(
        {
            "odm": {
                "units": ["bpm", "breaths/min"],
                "unitGovernance": [
                    {"key": "per-minute", "spellings": ["bpm", "breaths/min"]}
                ],
            }
        }
    )
    assert plans == [
        {"key": "unresolved:bpm", "spellings": ["bpm"]},
        {
            "key": "unresolved:breaths/min",
            "spellings": ["breaths/min"],
        },
    ]


def test_item_units_use_exact_names_and_missing_bindings_never_become_unitless():
    import pytest

    units = {"G/L": "Unit_count", "g/L": "Unit_mass"}
    for name, uid in units.items():
        body = mapping.odm_item_body(
            {
                "name": "Measurement",
                "refKey": "I",
                "datatype": "float",
                "unitName": name,
            },
            {},
            units,
        )
        assert body["unit_definitions"] == [{"uid": uid, "mandatory": False}]
    with pytest.raises(ValueError, match="OSB_UNIT_NATIVE_BINDING_REQUIRED"):
        mapping.odm_item_body(
            {
                "name": "Measurement",
                "refKey": "I",
                "datatype": "float",
                "unitName": "g/l",
            },
            {},
            units,
        )


def test_declared_codelist_requires_a_resolved_binding():
    import pytest

    item = {"name": "Scale", "refKey": "I", "datatype": "integer", "codelistRef": "CL"}
    with pytest.raises(ValueError, match="OSB_CODELIST_NATIVE_BINDING_REQUIRED"):
        mapping.odm_item_body(item, {}, {})


def test_vendor_ext_is_one_sorted_json_blob():
    item = {"vendorExtensions": {"b": "2", "a": "1"}}
    assert mapping.vendor_ext_value(item) == '{"a": "1", "b": "2"}'
    assert mapping.vendor_ext_value({"vendorExtensions": {}}) is None


def test_explicit_empty_prompt_and_numeric_precision_survive_native_body():
    body = mapping.odm_item_body(
        {
            "refKey": "I",
            "name": "Fallback name",
            "prompt": "",
            "datatype": "float",
            "length": 8,
            "significantDigits": 3,
            "sdsVarName": "",
        },
        {},
        {},
    )
    assert body["prompt"] == ""
    assert body["sds_var_name"] == ""
    assert (body["length"], body["significant_digits"]) == (8, 3)


# ----------------------------------------------------------------------------
# Upsert diff â€” the pure classification the importer executes on re-import.
# ----------------------------------------------------------------------------


def _visit_current_from_plan(payload, uid_by_ref, epoch_uid_by_ref=None):
    """Build a 'current OSB state' snapshot that MATCHES the payload's plans,
    so a diff against it is all-unchanged unless the caller perturbs it. Mirrors
    the compare-field extraction the importer's _current_visits_by_ref does."""
    current = {}
    for plan in mapping.visit_plan(payload, epoch_uid_by_ref or {}):
        if plan.get("stop"):
            continue
        ref = plan["refKey"]
        if ref not in uid_by_ref:
            continue
        current[ref] = {"uid": uid_by_ref[ref]}
        for f in mapping.VISIT_COMPARE_FIELDS:
            current[ref][f] = plan.get(f)
    return current


def test_visit_diff_all_unchanged_when_state_matches_payload():
    # Idempotence at the diff level: re-import of the same payload against the
    # state it produced yields zero create/patch/delete â€” the no-op the
    # runbook's idempotence gate requires, now true for CHANGED-structure
    # re-imports too (not just the byte-identical hash-gate short-circuit).
    p = _payload()
    uids = {"V_SCREEN": "Visit_1", "V_BASE": "Visit_2", "V_W4": "Visit_3"}
    current = _visit_current_from_plan(p, uids)
    diff = mapping.visit_diff(p, current)
    assert diff["create"] == []
    assert diff["patch"] == []
    assert diff["delete"] == []
    assert {e["ref"] for e in diff["unchanged"]} == {"V_SCREEN", "V_BASE", "V_W4"}


def test_visit_diff_changed_window_becomes_targeted_patch():
    p = _payload()
    uids = {"V_SCREEN": "Visit_1", "V_BASE": "Visit_2", "V_W4": "Visit_3"}
    current = _visit_current_from_plan(p, uids)
    # OSB currently holds a different max window for Week 4 than the payload now
    # states -> exactly one PATCH, naming the changed field, on the right uid.
    current["V_W4"]["max_window"] = 99
    diff = mapping.visit_diff(p, current)
    assert len(diff["patch"]) == 1
    patch = diff["patch"][0]
    assert patch["ref"] == "V_W4"
    assert patch["uid"] == "Visit_3"
    assert "max_window" in patch["changed"]
    assert {e["ref"] for e in diff["unchanged"]} == {"V_SCREEN", "V_BASE"}
    assert diff["create"] == [] and diff["delete"] == []


def test_visit_diff_changed_epoch_uid_becomes_targeted_patch():
    p = _payload()
    uids = {"V_SCREEN": "Visit_1", "V_BASE": "Visit_2", "V_W4": "Visit_3"}
    old_epochs = {
        "V_SCREEN": "StudyEpoch_old",
        "V_BASE": "StudyEpoch_old",
        "V_W4": "StudyEpoch_old",
    }
    current = _visit_current_from_plan(p, uids, old_epochs)
    new_epochs = {ref: "StudyEpoch_new" for ref in old_epochs}
    diff = mapping.visit_diff(p, current, new_epochs)
    assert {entry["ref"] for entry in diff["patch"]} == set(uids)
    assert all("study_epoch_uid" in entry["changed"] for entry in diff["patch"])


def test_visit_diff_new_visit_creates_removed_visit_deletes():
    p = _payload()
    # OSB holds an extra visit (V_OLD) the payload no longer mentions, and is
    # missing V_W4 which the payload still has -> one create, one delete.
    uids = {"V_SCREEN": "Visit_1", "V_BASE": "Visit_2", "V_OLD": "Visit_9"}
    current = _visit_current_from_plan(p, uids)
    current["V_OLD"] = {"uid": "Visit_9"}  # present in OSB, absent from payload
    diff = mapping.visit_diff(p, current)
    assert [pl["refKey"] for pl in diff["create"]] == ["V_W4"]
    assert [e["ref"] for e in diff["delete"]] == ["V_OLD"]


def test_visit_diff_stop_passes_through_untouched():
    p = _payload()
    p["visits"][0] = {**p["visits"][0], "type": "telepathic"}
    diff = mapping.visit_diff(p, {})
    assert len(diff["stop"]) == 1
    assert diff["stop"][0]["refKey"] == "V_SCREEN"


def test_arm_diff_rename_is_patch_not_recreate():
    p = _payload()
    # OSB holds the arm under its name with an old description -> a PATCH on the
    # same uid, never a duplicate create.
    current = {
        "Widgetinib 10 mg": {
            "uid": "StudyArm_1",
            "name": "Widgetinib 10 mg",
            "short_name": "Widgetinib 10 mg"[:20],
            "description": "OLD description",
        }
    }
    diff = mapping.arm_diff(p, current)
    assert len(diff["patch"]) == 1
    assert diff["patch"][0]["uid"] == "StudyArm_1"
    assert "description" in diff["patch"][0]["changed"]
    assert diff["create"] == [] and diff["delete"] == []


def test_native_arm_element_and_item_names_keep_full_source_identity():
    names = ["Investigational arm " + "x" * 190 + suffix for suffix in (" A", " B")]
    payload = _payload(arms=[{"name": name} for name in names])
    plans = mapping.arms_plan(payload)
    assert [plan["name"] for plan in plans] == names
    assert [plan["short_name"] for plan in plans] == names
    diff = mapping.arm_diff(payload, {})
    assert [plan["refKey"] for plan in diff["create"]] == names
    elements = mapping.design_structure_plan(payload)["elements"]
    assert [plan["arm_ref"] for plan in elements] == names
    assert [plan["name"] for plan in elements] == names
    assert [plan["short_name"] for plan in elements] == names
    item = {"name": names[0], "refKey": "stable-item", "datatype": "float"}
    body = mapping.odm_item_body(item, {}, {})
    assert body["name"] == body["prompt"] == names[0]
    assert body["oid"] == "stable-item"


def test_arm_native_normalization_collision_is_refused_before_a_diff():
    import pytest

    payload = _payload(arms=[{"name": "Arm A"}, {"name": " Arm A "}])
    for project in (mapping.arms_plan, mapping.design_structure_plan):
        with pytest.raises(ValueError, match="OSB_ARM_NATIVE_NAME_COLLISION"):
            project(payload)
    with pytest.raises(ValueError, match="OSB_ARM_NATIVE_NAME_COLLISION"):
        mapping.arm_diff(payload, {})


def test_arm_diff_removed_arm_deletes():
    p = _payload()
    current = {
        "Widgetinib 10 mg": {
            "uid": "StudyArm_1",
            "name": "Widgetinib 10 mg",
            "short_name": "Widgetinib 10 mg"[:20],
            "description": "Active",
        },
        "Placebo": {
            "uid": "StudyArm_2",
            "name": "Placebo",
            "short_name": "Placebo",
            "description": None,
        },
    }
    diff = mapping.arm_diff(p, current)
    assert [e["ref"] for e in diff["delete"]] == ["Placebo"]
    assert {e["ref"] for e in diff["unchanged"]} == {"Widgetinib 10 mg"}


def test_odm_concept_diff_content_compare_skips_unchanged():
    # Same content sha on both sides -> unchanged (no version-churn); a changed
    # sha -> patch on the existing uid; a brand-new ref -> create; a vanished
    # ref -> delete. This is the ODM version->PATCH->approve gate's decision.
    desired = {
        "IT.A": {"content": "sha_same"},
        "IT.B": {"content": "sha_new"},
        "IT.C": {"content": "sha_c"},
    }
    current = {
        "IT.A": {"uid": "OdmItem_1", "content": "sha_same"},
        "IT.B": {"uid": "OdmItem_2", "content": "sha_OLD"},
        "IT.GONE": {"uid": "OdmItem_9", "content": "sha_x"},
    }
    diff = mapping.odm_concept_diff(desired, current)
    assert [e["ref"] for e in diff["unchanged"]] == ["IT.A"]
    assert [e["ref"] for e in diff["patch"]] == ["IT.B"]
    assert [e["ref"] for e in diff["create"]] == ["IT.C"]
    assert [e["ref"] for e in diff["delete"]] == ["IT.GONE"]


def test_odm_concept_diff_missing_stored_sha_forces_patch():
    # A concept imported before content stamping (no stored sha) must be
    # conservatively PATCHed, never silently treated as unchanged.
    desired = {"IT.A": {"content": "sha_a"}}
    current = {"IT.A": {"uid": "OdmItem_1", "content": None}}
    diff = mapping.odm_concept_diff(desired, current)
    assert [e["ref"] for e in diff["patch"]] == ["IT.A"]
    assert diff["unchanged"] == []


def test_odm_item_text_requires_authority_for_native_length_when_unstated():
    import pytest

    with pytest.raises(ValueError, match="OSB_CAPTURE_TEXT_LENGTH_AUTHORITY_REQUIRED"):
        mapping.odm_item_body(
            {"name": "Comment", "refKey": "IT.CMT", "datatype": "text"}, {}, {}
        )
    # A stated length is honored, not overridden.
    body2 = mapping.odm_item_body(
        {"name": "Comment", "refKey": "IT.CMT", "datatype": "string", "length": 40},
        {},
        {},
    )
    assert body2["length"] == 40
    # Non-text datatypes keep whatever was stated (including None).
    body3 = mapping.odm_item_body(
        {"name": "Dose", "refKey": "IT.DOSE", "datatype": "float"}, {}, {}
    )
    assert body3["length"] is None


def test_content_sha_is_stable_and_order_independent():
    a = mapping.content_sha({"x": 1, "y": [1, 2], "z": "q"})
    b = mapping.content_sha({"z": "q", "y": [1, 2], "x": 1})
    assert a == b
    assert a != mapping.content_sha({"x": 2, "y": [1, 2], "z": "q"})


# Item-group ownership â€” OSB enforces one-item-one-group and rejects an item-ref
# batch atomically. A catch-all group that re-lists domain fields must NOT steal
# them, and the items unique to it must still wire (regression: a payload's
# Medical History "MH_OTHER" catch-all silently dropped all 140 of its items).


def _odm_two_groups():
    # AE is a focused domain group (its one shared item AETERM + one unique);
    # MH_OTHER is a catch-all: it re-lists AETERM and AESER (both owned elsewhere)
    # plus one item unique to it. The catch-all has MORE shared items than the
    # domain group, so the primary "fewest shared" rule decides ownership.
    return {
        "forms": [
            {
                "refKey": "F_AE",
                "itemGroups": [
                    {
                        "refKey": "G_AE",
                        "orderNumber": 2,
                        "items": [
                            {"refKey": "AETERM", "orderNumber": 1},
                            {"refKey": "AESER", "orderNumber": 2},
                        ],
                    }
                ],
            },
            {
                "refKey": "F_MH",
                "itemGroups": [
                    {
                        # Deliberately orderNumber 1 and alphabetically-first refKey
                        # so ONLY the shared-count rule (not order/name) can keep the
                        # shared items out of the catch-all.
                        "refKey": "G_AAA_CATCH",
                        "orderNumber": 1,
                        "items": [
                            {
                                "refKey": "AETERM",
                                "orderNumber": 1,
                            },  # shared, owned by AE
                            {
                                "refKey": "AESER",
                                "orderNumber": 2,
                            },  # shared, owned by AE
                            {"refKey": "MH_ONLY", "orderNumber": 3},  # unique here
                        ],
                    }
                ],
            },
        ]
    }


def test_ownership_domain_form_wins_over_catch_all():
    plan = mapping.item_group_ownership(_odm_two_groups())
    # AETERM/AESER are shared; the group with FEWER shared items (the AE domain
    # group) owns them even though the catch-all sorts first by order and name.
    assert plan["owner"]["AETERM"] == "G_AE"
    assert plan["owner"]["AESER"] == "G_AE"
    assert plan["owner"]["MH_ONLY"] == "G_AAA_CATCH"


def test_ownership_tie_breaks_to_smaller_group():
    # Two groups, each with exactly ONE shared item and no other distinguishing
    # signal on that count: the smaller (more focused) group wins the tie, so a
    # large catch-all never outranks a focused domain group.
    odm = {
        "forms": [
            {
                "refKey": "F_D",
                "itemGroups": [
                    {
                        "refKey": "G_DOMAIN",
                        "orderNumber": 2,
                        "items": [{"refKey": "X", "orderNumber": 1}],
                    }
                ],
            },
            {
                "refKey": "F_C",
                "itemGroups": [
                    {
                        "refKey": "G_AAA_BIG",
                        "orderNumber": 1,
                        "items": [
                            {"refKey": "X", "orderNumber": 1},  # the shared item
                            {"refKey": "Y", "orderNumber": 2},
                            {"refKey": "Z", "orderNumber": 3},
                        ],
                    }
                ],
            },
        ]
    }
    plan = mapping.item_group_ownership(odm)
    assert plan["owner"]["X"] == "G_DOMAIN"  # smaller group wins the tie
    assert plan["owner"]["Y"] == "G_AAA_BIG"
    assert plan["owner"]["Z"] == "G_AAA_BIG"


def test_ownership_unique_catch_all_item_still_wires():
    plan = mapping.item_group_ownership(_odm_two_groups())
    # The item unique to the catch-all must still be wired into it â€” the whole
    # point of the fix (previously the atomic-batch rejection dropped it too).
    assert "MH_ONLY" in plan["wired"]["G_AAA_CATCH"]
    # AE keeps both of its items.
    assert plan["wired"]["G_AE"] == ["AETERM", "AESER"]


def test_ownership_duplicate_reference_gets_clone_placement():
    plan = mapping.item_group_ownership(_odm_two_groups())
    # Every duplicate placement receives a deterministic cloned ItemDef; it is
    # no longer merely censused while disappearing from that source form.
    duplicates = plan["duplicates"]
    assert {(c["item"], c["group"], c["owner"]) for c in duplicates} == {
        ("AETERM", "G_AAA_CATCH", "G_AE"),
        ("AESER", "G_AAA_CATCH", "G_AE"),
    }
    assert "AETERM" not in plan["wired"].get("G_AAA_CATCH", [])
    assert "AESER" not in plan["wired"].get("G_AAA_CATCH", [])


def test_ownership_every_item_wired_exactly_once():
    plan = mapping.item_group_ownership(_odm_two_groups())
    wired = [ref for refs in plan["wired"].values() for ref in refs]
    # No item wired twice; every distinct item wired once.
    assert len(wired) == len(set(wired))
    assert set(wired) == {"AETERM", "AESER", "MH_ONLY"}


def test_ownership_is_deterministic():
    odm = _odm_two_groups()
    assert mapping.item_group_ownership(odm) == mapping.item_group_ownership(odm)


def test_placement_item_oid_clones_duplicates_but_preserves_source_ref():
    owner_oid = mapping.placement_item_oid("AETERM", "G_AE", "G_AE")
    clone_oid = mapping.placement_item_oid("AETERM", "G_AAA_CATCH", "G_AE")
    assert owner_oid == "AETERM"
    assert clone_oid.startswith("AETERM__X360I_PL_")
    assert clone_oid == mapping.placement_item_oid("AETERM", "G_AAA_CATCH", "G_AE")
    assert clone_oid != mapping.placement_item_oid("AETERM", "G_OTHER", "G_AE")


def test_exact_source_carriers_preserve_study_form_and_field_data():
    payload = _payload(
        sourceBundle={
            "formatVersion": "1.0",
            "study": {"name": "WID-301", "sponsor": "Widget Pharma"},
            "_provenance": {"build": "abc"},
            "visits": [{"refKey": "V1", "name": "Visit 1"}],
            "forms": {
                "sourceStudyName": "WID-301",
                "exportWarnings": ["none"],
                "forms": [
                    {
                        "refKey": "F1",
                        "name": "Form 1",
                        "editChecks": [{"id": "EC1"}],
                        "fields": [
                            {
                                "refKey": "X",
                                "name": "Original field",
                                "type": "select",
                                "options": [{"label": "Yes", "value": "Y"}],
                            }
                        ],
                    }
                ],
            },
        }
    )
    assert '"sponsor":"Widget Pharma"' in mapping.bundle_meta_value(payload)
    assert '"visits":[{"name":"Visit 1","refKey":"V1"}]' in mapping.bundle_meta_value(
        payload
    )
    assert '"sourceStudyName":"WID-301"' in mapping.bundle_meta_value(payload)
    assert '"exportWarnings":["none"]' in mapping.bundle_meta_value(payload)
    assert '"fields"' not in mapping.bundle_meta_value(payload)
    form_source = mapping.source_form_value(payload, "F1")
    assert '"editChecks":[{"id":"EC1"}]' in form_source
    assert '"fields":[{"name":"Original field"' in form_source
    field_source = mapping.source_field_value(payload, "F1", "X")
    assert '"value":"Y"' in field_source


NCT03167411_SOA_ACTIVITY_NAMES = [
    "Inclusion/Exclusion Criteria",
    "Medical History",
    "Demographics",
    "Vital Signs",
    "Laboratory",
    "ECG",
    "Study Administration",
    "Study Design / Randomization",
    "Concomitant Medications",
    "Exposure",
    "Adverse Events",
    "Procedures",
    "Endpoints",
    "Disposition",
    "Protocol Deviations",
    "Adverse Event Grading",
]


def test_flowchart_groups_cover_nct03167411_activity_labels():
    missing = [
        name
        for name in NCT03167411_SOA_ACTIVITY_NAMES
        if mapping._flowchart_group_name({"name": name}) is None
    ]
    assert missing == []

import unittest
from copy import deepcopy
from datetime import UTC, datetime
from unittest.mock import create_autospec, patch

from clinical_mdr_api.domain_repositories.odms.form_repository import FormRepository
from clinical_mdr_api.domain_repositories.odms.item_group_repository import (
    ItemGroupRepository,
)
from clinical_mdr_api.domain_repositories.odms.item_repository import ItemRepository
from clinical_mdr_api.services.integrations import (
    native_capture_mapping,
    native_observation as native_observation_module,
    study_authority,
)
from clinical_mdr_api.services.integrations.native_observation import (
    NativeObservationError,
    canonical_hash,
    collect_native_observation,
    comparison_record,
)
from clinical_mdr_api.services.studies.study_form_wording import (
    StudyFormWordingService,
)
from common.exceptions import NotFoundException


class NativeObservationTests(unittest.TestCase):
    def test_study_export_families_retain_fields_history_and_operational_instances(
        self,
    ):
        schedule = {
            "study_activity_schedule_uid": "Cell1",
            "study_activity_uid": "Activity1",
            "study_visit_uid": "Visit1",
            "study_activity_instance_uid": None,
        }

        def operational(*, study_uid, operational):
            self.assertEqual((study_uid, operational), ("S1", True))
            return [
                dict(schedule, study_activity_instance_uid="Instance2"),
                schedule,
                schedule,
            ]

        def paged(record):
            def read(*, study_uid, page_size):
                self.assertEqual((study_uid, page_size), ("S1", 0))
                return {"items": [record], "total": 1}

            return read

        footnote = {
            "study_uid": "S1",
            "uid": "F1",
            "referenced_items": [
                {"item_type": "StudyActivitySchedule", "item_uid": "Cell1"},
            ],
        }
        supplier = {
            "study_uid": "S1",
            "study_data_supplier_uid": "D1",
            "blinded": False,
        }
        milestone = {"study_uid": "S1", "uid": "M1", "repetition_indicator": False}
        group = {"study_uid": "S1", "study_soa_group_uid": "G1", "order": 0}
        variable = {"study_uid": "S1", "source_variable_description": None}
        audit = {**footnote, "change_type": "Edit", "author_username": "reviewer"}
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={
                "study_soa_groups": (paged(group), None),
                "study_soa_footnotes": (paged(footnote), lambda **_: [audit]),
                "study_disease_milestones": (paged(milestone), None),
                "study_data_suppliers": (paged(supplier), None),
                "study_source_variable": (lambda *, study_uid: variable, None),
                "study_design_class": (lambda *, study_uid: None, None),
                "study_operational_activity_schedules": (operational, None),
            },
        )
        records = {row["collection"]: row["record"] for row in result["records"]}
        for kind, value in [
            ("study_soa_groups", group),
            ("study_soa_footnotes", footnote),
            ("study_data_suppliers", supplier),
            ("study_disease_milestones", milestone),
            ("study_source_variable", variable),
        ]:
            self.assertEqual(records[kind], value)
        self.assertNotIn("study_design_class", records)
        self.assertCountEqual(
            records["study_operational_activity_schedules"]["readings"],
            [schedule, dict(schedule, study_activity_instance_uid="Instance2")],
        )
        self.assertEqual(result["auditRecords"][0]["record"], audit)
        coverage = {row["collection"]: row for row in result["coverage"]["collections"]}
        self.assertEqual(coverage["study_design_class"]["recordCount"], 0)
        self.assertEqual(
            coverage["study_soa_footnotes"]["resourceType"], "StudySoAFootnote"
        )
        with self.assertRaisesRegex(ValueError, "scope mismatch"):
            collect_native_observation(
                "S1",
                native_study={"uid": "S1"},
                readers={
                    "study_data_suppliers": (
                        paged({**supplier, "study_uid": "other"}),
                        None,
                    ),
                },
            )

    def test_locked_version_decision_retains_authored_source_and_distinguishes_drafts(
        self,
    ):
        amendment = {
            "amendment_type": "arm-metadata-change",
            "affected_arm_uids": ["A-1"],
            "authorizing_decision_ref": "Signed protocol committee record 03",
        }
        locked = {
            "metadata_version": "2",
            "study_status": ["LOCKED"],
            "amendment": amendment,
            "modified_date": "2026-11-01T10:00:00Z",
            "modified_by": "native-reviewer",
            "reason_for_lock_name": "Protocol amendment",
            "description": "Adjusted arm description",
        }

        def observe(versions):
            return collect_native_observation(
                "S1",
                readers={},
                native_study={"uid": "S1"},
                study_audit=[],
                version_history=versions,
            )

        result = observe(
            [
                locked,
                {
                    "metadata_version": "2.1",
                    "study_status": ["DRAFT"],
                    "amendment": None,
                },
            ]
        )
        rows = [
            row
            for row in result["records"]
            if row["collection"] == "study_version_decisions"
        ]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["nativeUid"], "2")
        self.assertEqual(rows[0]["record"], {"study_uid": "S1", **locked})
        self.assertEqual(result["coverage"]["releaseAuthority"], False)
        self.assertEqual(observe([])["coverage"]["collections"][-1]["recordCount"], 0)
        with self.assertRaisesRegex(NativeObservationError, "VERSION_IDENTITY"):
            observe([locked, locked])
        with self.assertRaisesRegex(NativeObservationError, "VERSION_IDENTITY"):
            observe([{**locked, "metadata_version": None}])
        with self.assertRaisesRegex(NativeObservationError, "VERSION_SCOPE"):
            observe([{**locked, "study_uid": "another-study"}])

    def test_profile_11_only_excludes_exact_generated_endpoint_objective_label(self):
        label = "LATEST on 2026-09-06T00:00:00Z"
        source = {
            "study_uid": "S1",
            "study_endpoint_uid": "E1",
            "study_version": label,
            "study_objective": {
                "study_version": label,
                "study_objective_uid": "O1",
                "nested": {"study_version": label},
            },
        }
        original = deepcopy(source)
        compared, paths = comparison_record(source, "study_endpoints")
        self.assertEqual(paths, ["/study_version", "/study_objective/study_version"])
        self.assertNotIn("study_version", compared["study_objective"])
        self.assertEqual(compared["study_objective"]["nested"]["study_version"], label)
        self.assertEqual(
            comparison_record(source, "study_arms")[0]["study_objective"][
                "study_version"
            ],
            label,
        )
        self.assertEqual(
            comparison_record(source)[0]["study_objective"]["study_version"], label
        )
        source["study_objective"]["study_version"] = "2.0"
        self.assertEqual(
            comparison_record(source, "study_endpoints")[0]["study_objective"][
                "study_version"
            ],
            "2.0",
        )
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={"study_endpoints": (lambda **_: [original], lambda **_: [])},
        )
        self.assertEqual(result["comparisonProfile"], "osb-native-read/1.2")
        retained = result["records"][1]
        self.assertEqual(retained["record"], original)
        self.assertEqual(retained["comparisonHash"], canonical_hash(compared))
        self.assertEqual(retained["comparisonExcludedPaths"], paths)

    def test_profile_12_excludes_only_a_latest_epoch_readings_as_of_instant(self):
        # Two consecutive production polls of one epoch differed only in these two
        # read-time values, so every poll recorded the epoch as updated.
        def epoch(read_at, study_value_version=None, label=True):
            return {
                "study_uid": "S1",
                "uid": "StudyEpoch_000001",
                "study_version": f"LATEST on {read_at}" if label else "1.0",
                "epoch_name": "Follow-Up 1",
                "terminology_source": {
                    "mode": "selected-standard-date-observation",
                    "studyUid": "S1",
                    "studyValueVersion": study_value_version,
                    "nativeStudyAsOf": read_at,
                    "cutoff": "2024-09-27T23:59:59.999999+00:00",
                    "terms": {"epoch": {"uid": "CTTerm_001799"}},
                },
            }

        first = epoch("2026-10-04T01:24:59.260208+00:00")
        second = epoch("2026-10-04T01:26:07.841546+00:00")
        compared, paths = comparison_record(first, "study_epochs")
        self.assertEqual(
            paths, ["/study_version", "/terminology_source/nativeStudyAsOf"]
        )
        self.assertNotIn("nativeStudyAsOf", compared["terminology_source"])
        self.assertEqual(
            compared["terminology_source"]["cutoff"],
            "2024-09-27T23:59:59.999999+00:00",
        )
        self.assertEqual(
            canonical_hash(compared),
            canonical_hash(comparison_record(second, "study_epochs")[0]),
        )
        self.assertIn("nativeStudyAsOf", first["terminology_source"])
        # a source change inside the witness is still a change
        changed = deepcopy(second)
        changed["terminology_source"]["terms"]["epoch"]["uid"] = "CTTerm_001800"
        self.assertNotEqual(
            canonical_hash(compared),
            canonical_hash(comparison_record(changed, "study_epochs")[0]),
        )
        # a reading at a selected version, another collection, or an unlabelled
        # reading keeps the instant
        for record, collection in (
            (epoch("2026-10-04T01:24:59Z", study_value_version="1.0"), "study_epochs"),
            (epoch("2026-10-04T01:24:59Z"), "study_visits"),
            (epoch("2026-10-04T01:24:59Z", label=False), "study_epochs"),
        ):
            self.assertIn(
                "nativeStudyAsOf",
                comparison_record(record, collection)[0]["terminology_source"],
            )
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={"study_epochs": (lambda **_: [first], lambda **_: [])},
        )
        self.assertEqual(result["comparisonProfile"], "osb-native-read/1.2")
        retained = next(
            r for r in result["records"] if r["collection"] == "study_epochs"
        )
        self.assertEqual(retained["record"], first)
        self.assertEqual(retained["comparisonExcludedPaths"], paths)

    def test_generated_read_labels_do_not_reorder_retained_audit_revisions(self):
        expected = None
        for minute in range(10):
            label = f"LATEST on 2026-09-06T00:{minute:02d}:00Z"
            audits = [
                {
                    "study_uid": "S1",
                    "arm_uid": "A1",
                    "start_date": f"2026-09-03T01:42:0{revision}Z",
                    "change_type": "Edit",
                    "revision": revision,
                    "study_version": label,
                    "nested": {"study_version": "original source", "false": False},
                }
                for revision in range(3)
            ]
            result = collect_native_observation(
                "S1",
                native_study={"uid": "S1"},
                readers={
                    # pylint: disable-next=cell-var-from-loop
                    "study_arms": (lambda **_: [], lambda **_: audits)
                },
            )
            observed = [entry["record"]["revision"] for entry in result["auditRecords"]]
            if expected is None:
                expected = observed
            self.assertEqual(observed, expected)
            self.assertEqual(sorted(observed), [0, 1, 2])
            self.assertTrue(
                all(
                    entry["record"]["study_version"] == label
                    for entry in result["auditRecords"]
                )
            )
            self.assertTrue(
                all(
                    entry["record"]["nested"]["study_version"] == "original source"
                    for entry in result["auditRecords"]
                )
            )

    def test_missing_historical_projection_retains_all_raw_rows_and_reports_unresolved(
        self,
    ):
        def unavailable(**_):
            raise NotFoundException(
                msg="Historical Study Objective 'StudyObjective_000073' is unavailable"
            )

        raw = [
            {
                "study_selection_uid": "E1",
                "study_objective_uid": "StudyObjective_000073",
                "author_id": "exact-editor",
                "endpoint_version": "1.2",
                "value": {"zero": 0, "null": None},
            },
            {
                "study_selection_uid": "E2",
                "study_objective_uid": "other-objective",
                "author_id": "second-editor",
            },
        ]
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={"study_endpoints": (lambda **_: [], unavailable)},
            raw_history_readers={"study_endpoints": lambda **_: raw},
            raw_actions=[],
        )
        self.assertEqual([row["record"] for row in result["auditRecords"]], raw)
        self.assertTrue(
            all(
                row["projectionStatus"] == "unresolved"
                for row in result["auditRecords"]
            )
        )
        coverage = next(
            row
            for row in result["coverage"]["collections"]
            if row["collection"] == "study_endpoints"
        )
        self.assertTrue(coverage["complete"])
        self.assertEqual(coverage["auditStatus"], "raw-retained")
        self.assertEqual(coverage["auditProjection"]["status"], "unresolved")
        self.assertEqual(coverage["auditProjection"]["rawRecordCount"], 2)
        self.assertIn("StudyObjective_000073", coverage["auditProjection"]["reason"])

    def test_lookup_fallback_never_hides_transport_or_current_inventory_failure(self):
        for failure in [
            RuntimeError("database unavailable"),
            NativeObservationError("scope mismatch"),
        ]:

            def fail(**_):
                raise failure  # pylint: disable=cell-var-from-loop

            with self.assertRaises(type(failure)):
                collect_native_observation(
                    "S1",
                    native_study={"uid": "S1"},
                    readers={"study_endpoints": (lambda **_: [], fail)},
                    raw_history_readers={
                        "study_endpoints": lambda **_: [{"study_selection_uid": "E1"}]
                    },
                )

        def missing(**_):
            raise NotFoundException(msg="missing current reference")

        with self.assertRaises(NotFoundException):
            collect_native_observation(
                "S1",
                native_study={"uid": "S1"},
                readers={"study_endpoints": (missing, None)},
            )
        with self.assertRaisesRegex(NativeObservationError, "RAW_AUDIT_MISSING"):
            collect_native_observation(
                "S1",
                native_study={"uid": "S1"},
                readers={"study_endpoints": (lambda **_: [], missing)},
                raw_history_readers={"study_endpoints": lambda **_: []},
            )

    def test_full_rows_named_editor_delete_history_and_empty_values_are_retained(self):
        row = {
            "study_uid": "S1",
            "arm_uid": "A1",
            "study_version": "LATEST on 2026-09-06T00:00:00Z",
            "description": "文🧪" * 4000,
            "number_of_subjects": 0,
            "flag": False,
            "future": {
                "__proto__": {"source": True},
                "empty": "",
                "nil": None,
                "study_version": "clinical",
            },
        }
        audit = {
            **row,
            "change_type": "Edit",
            "start_date": "2026-09-06T00:00:00Z",
            "author_username": "editor@example.test",
            "author_id": "native-user-7",
        }
        deleted = {**audit, "arm_uid": "deleted-A", "change_type": "Delete"}
        originals = deepcopy([row, audit, deleted])
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            study_audit=[],
            readers={"study_arms": (lambda **_: [row], lambda **_: [audit, deleted])},
        )
        self.assertEqual(result["records"][1]["record"], originals[0])
        self.assertEqual(
            [entry["record"] for entry in result["auditRecords"]], originals[1:]
        )
        self.assertEqual(
            result["records"][1]["comparisonExcludedPaths"], ["/study_version"]
        )
        self.assertEqual([row, audit, deleted], originals)
        content = {key: value for key, value in result.items() if key != "contentHash"}
        self.assertEqual(result["contentHash"], canonical_hash(content))
        self.assertFalse(result["coverage"]["releaseAuthority"])

    def test_only_top_level_generated_read_label_is_excluded_from_comparison(self):
        row = {
            "study_version": "LATEST on 2026-09-06T00:00:00Z",
            "nested": {"study_version": "LATEST on 2026-09-06T00:00:00Z"},
            "zero": 0.0,
        }
        first, _ = comparison_record(row)
        second, _ = comparison_record(
            {**row, "study_version": "LATEST on 2026-09-06T00:10:00Z"}
        )
        self.assertEqual(canonical_hash(first), canonical_hash(second))
        second["nested"]["study_version"] = "different clinical metadata"
        self.assertNotEqual(canonical_hash(first), canonical_hash(second))
        self.assertEqual(
            comparison_record({"study_version": "2.0"}), ({"study_version": "2.0"}, [])
        )
        self.assertEqual(canonical_hash({"zero": 0.0}), canonical_hash({"zero": 0}))

    def test_incomplete_duplicate_or_foreign_scope_cannot_report_deletions(self):
        valid = {"study_uid": "S1", "arm_uid": "A1"}
        for rows in [
            [{**valid, "study_uid": "foreign"}],
            [valid, valid],
            {"items": [valid], "total": 3},
        ]:
            with self.subTest(rows=rows), self.assertRaises(NativeObservationError):
                collect_native_observation(
                    "S1",
                    native_study={"uid": "S1"},
                    readers={
                        # pylint: disable-next=cell-var-from-loop
                        "study_arms": (lambda **_: rows, lambda **_: [])
                    },
                )
        with self.assertRaises(NativeObservationError):
            collect_native_observation(
                "S1",
                native_study={"uid": "S1"},
                readers={
                    "study_arms": (
                        lambda **_: [],
                        lambda **_: [{**valid, "study_uid": "foreign"}],
                    )
                },
            )

    def test_missing_audit_reader_is_explicit_and_does_not_invent_an_editor(self):
        row = {
            "study_uid": "S1",
            "study_activity_instruction_uid": "I1",
            "name": "source",
        }
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={"study_activity_instructions": (lambda **_: [row], None)},
        )
        self.assertEqual(
            result["coverage"]["collections"][1]["auditStatus"], "unavailable"
        )
        self.assertEqual(result["auditRecords"], [])

    def test_scoped_raw_actions_keep_exact_subject_and_both_values_and_reject_shared_ownership(
        self,
    ):
        raw = {
            "study_uid": "S1",
            "owners": ["S1"],
            "actionId": "opaque-native-action",
            "author_id": "native-editor-b",
            "action": {
                "labels": ["Delete", "StudyAction"],
                "properties": {
                    "author_id": "native-editor-b",
                    "date": "2026-09-06T00:00:00.123456789Z",
                },
            },
            "before": [
                {"properties": {"text": "文🧪" * 4000, "flag": False, "zero": 0}}
            ],
            "after": [],
        }
        result = collect_native_observation(
            "S1", native_study={"uid": "S1"}, readers={}, raw_actions=[raw]
        )
        self.assertEqual(result["auditRecords"][0]["record"], raw)
        self.assertEqual(result["coverage"]["collections"][-1]["auditCount"], 1)
        for invalid in [
            {**raw, "owners": ["S1", "foreign"]},
            {**raw, "study_uid": "foreign"},
        ]:
            with self.assertRaises(NativeObservationError):
                collect_native_observation(
                    "S1", native_study={"uid": "S1"}, readers={}, raw_actions=[invalid]
                )


if __name__ == "__main__":
    unittest.main()


class NativeObservationUserProjectionTests(unittest.TestCase):
    def test_user_projection_is_verified_sorted_and_inside_the_observation_hash(self):
        row = {"study_uid": "S1", "arm_uid": "A1", "description": "arm"}
        audit = {
            **row,
            "change_type": "Edit",
            "start_date": "2026-09-06T00:00:00Z",
            "author_username": "james",
            "author_id": "edc:2",
        }
        projection = [
            {
                "userId": "service:command-center",
                "username": "command-center",
                "oid": "service:command-center",
                "subjectType": "service",
                "issuer": "https://cc.local",
                "humanSubject": None,
                "serviceActor": "service:command-center",
            },
            {
                "userId": "edc:2",
                "username": "james",
                "oid": "edc:2",
                "subjectType": "human",
                "issuer": "accuratrials-edc-compat",
                "humanSubject": "edc:2",
                "serviceActor": "",
                "extra": "ignored",
            },
        ]
        result = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            study_audit=[],
            readers={"study_arms": (lambda **_: [row], lambda **_: [audit])},
            user_projection=projection,
        )
        self.assertEqual(
            [entry["userId"] for entry in result["users"]],
            ["edc:2", "service:command-center"],
        )
        self.assertEqual(
            result["users"][0],
            {
                "userId": "edc:2",
                "username": "james",
                "oid": "edc:2",
                "subjectType": "human",
                "issuer": "accuratrials-edc-compat",
                "humanSubject": "edc:2",
                "serviceActor": None,
            },
        )
        content = {key: value for key, value in result.items() if key != "contentHash"}
        self.assertEqual(result["contentHash"], canonical_hash(content))
        self.assertNotEqual(
            result["contentHash"],
            canonical_hash(
                {key: value for key, value in content.items() if key != "users"}
            ),
        )
        without = collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            study_audit=[],
            readers={"study_arms": (lambda **_: [row], lambda **_: [audit])},
        )
        self.assertNotIn("users", without)
        for invalid in (
            [{"userId": ""}],
            [{"userId": "edc:2"}, {"userId": "edc:2"}],
            [{"userId": "edc:2", "issuer": 7}],
            ["edc:2"],
        ):
            with self.assertRaises(NativeObservationError):
                collect_native_observation(
                    "S1",
                    native_study={"uid": "S1"},
                    study_audit=[],
                    readers={"study_arms": (lambda **_: [row], lambda **_: [audit])},
                    user_projection=invalid,
                )

    def test_projection_excludes_reassigned_names_for_historical_ids(self):
        history = [
            {"record": {"author_id": "retired-user", "author_username": "reassigned"}},
            {
                "record": {
                    "author_id": " ",
                    "user_id": "native-2",
                    "version_author": "renamed",
                }
            },
            {"record": {"author_username": "name-only"}},
        ]
        records = [
            {
                "collection": "study_version_decisions",
                "record": {"modified_by": "legacy"},
            }
        ]
        self.assertEqual(
            native_observation_module._editor_projection_keys(history, records),
            ({"retired-user", "native-2", "legacy"}, {"name-only", "legacy"}),
        )

    def test_the_author_of_form_wording_is_projected_without_an_edit_history(self):
        def entry(collection):
            return {
                "collection": collection,
                "record": {"author_id": "edc:7", "author_username": "translator"},
            }

        self.assertEqual(
            native_observation_module._editor_projection_keys(
                [], [entry("study_form_wording"), entry("study_arms")]
            ),
            ({"edc:7"}, set()),
        )
        self.assertEqual(
            native_observation_module._editor_projection_keys(
                [], [entry("study_arms")]
            ),
            (set(), set()),
        )

    def test_user_projection_reads_exactly_the_editors_the_history_names(self):
        captured = {}

        def fake_cypher(query, params):
            captured["query"] = query
            captured["params"] = params
            return (
                [
                    [
                        "edc:2",
                        "james",
                        "edc:2",
                        "human",
                        "accuratrials-edc-compat",
                        "edc:2",
                        None,
                    ]
                ],
                [
                    "userId",
                    "username",
                    "oid",
                    "subjectType",
                    "issuer",
                    "humanSubject",
                    "serviceActor",
                ],
            )

        with patch("neomodel.db.cypher_query", fake_cypher):
            rows = native_observation_module.collect_user_projection(
                {"edc:2"}, {"james", "other"}
            )
        self.assertEqual(
            captured["params"], {"ids": ["edc:2"], "names": ["james", "other"]}
        )
        self.assertIn("u.user_id IN $ids OR u.username IN $names", captured["query"])
        self.assertEqual(
            rows,
            [
                {
                    "userId": "edc:2",
                    "username": "james",
                    "oid": "edc:2",
                    "subjectType": "human",
                    "issuer": "accuratrials-edc-compat",
                    "humanSubject": "edc:2",
                    "serviceActor": None,
                }
            ],
        )
        self.assertEqual(
            native_observation_module.collect_user_projection(set(), set()), []
        )


def caption(language, text, text_type="Description"):
    return {"text_type": text_type, "language": language, "text": text}


def odm_element(uid, name, translated_texts, **fields):
    """One row as the ODM repositories return it for the fields that are selected."""
    return {
        "uid": uid,
        "oid": f"OID.{uid}",
        "name": name,
        "version": "0.2",
        "status": "Draft",
        "start_date": datetime(2026, 12, 27, 3, 4, 5, 678901, UTC),
        "author_id": "edc:7",
        "author_username": "translator",
        "translated_texts": translated_texts,
        **fields,
    }


def choice(code, text, name, order, translations=None):
    return {
        "uid": f"Term_{code}",
        "submission_value": code,
        "display_text": text,
        "name": name,
        "order": order,
        "mandatory": True,
        "display_text_translations": translations,
    }


class StudyFormWordingObservationTests(unittest.TestCase):
    """The Japanese that a person writes on a study's ODM forms, item groups and items."""

    def setUp(self):
        self.forms = [
            odm_element(
                "Form_1",
                "Demographics",
                [caption("ja", "人口統計"), caption("en", "Demographics")],
                # The repository lists a linked element once for each of its versions.
                item_groups=[{"uid": "Group_1"}, {"uid": "Group_1"}],
            )
        ]
        self.groups = [
            odm_element(
                "Group_1",
                "Subject",
                [caption("eng", "Subject"), caption("jpn", "被験者")],
                items=[{"uid": "Item_1"}, {"uid": "Item_2"}, {"uid": "Item_3"}],
            )
        ]
        self.items = [
            odm_element(
                "Item_1",
                "Sex",
                [
                    caption("en", "Sex at birth", "Question"),
                    caption("ja", "出生時の性別", "Question"),
                ],
                prompt="Sex",
                terms=[],
            ),
            odm_element(
                "Item_2",
                "Consent",
                [caption("en", "Consent given")],
                prompt=None,
                terms=[
                    choice("N", "No", "No", 2),
                    choice("Y", "Yes", "Yes", 1, {"ja": "はい"}),
                ],
            ),
            odm_element(
                "Item_3",
                "Initials",
                [caption("en", "Initials"), caption("ja", " ")],
                prompt="Initials",
                terms=[choice("X", "Other", "Other", 1)],
            ),
            odm_element(
                "Item_4",
                "Weight",
                [caption("ja", "体重")],
                prompt=None,
                terms=[],
            ),
        ]

    def wording(self, study_uid):
        """Read through strict doubles of both UID readers and the repositories."""

        def bound(uid):
            self.assertEqual(uid, "S1")
            return {"odm_forms": ["Form_1"]}

        def reachable(uid):
            self.assertEqual(uid, "S1")
            return {"odm_forms": [], "odm_item_groups": [], "odm_items": ["Item_4"]}

        def repository(repository_class, rows):
            def find_all_minimal(*, select_fields, uids):
                self.assertTrue(uids, "No UID would read the whole library.")
                return [
                    {key: row[key] for key in ("uid", *select_fields)}
                    for row in deepcopy(rows)
                    if row["uid"] in uids
                ], 0

            double = create_autospec(repository_class, instance=True, spec_set=True)
            double.find_all_minimal.side_effect = find_all_minimal
            return double

        return StudyFormWordingService(
            uid_readers=(bound, reachable),
            repositories={
                "odm_forms": repository(FormRepository, self.forms),
                "odm_item_groups": repository(ItemGroupRepository, self.groups),
                "odm_items": repository(ItemRepository, self.items),
            },
        ).get_wording(study_uid)

    def observe(self, reader=None):
        arm = {"study_uid": "S1", "arm_uid": "A1", "name": "Arm"}
        return collect_native_observation(
            "S1",
            native_study={"uid": "S1"},
            readers={
                "study_arms": (lambda **_: [arm], lambda **_: []),
                "study_form_wording": (reader or self.wording, None),
            },
        )

    @staticmethod
    def wording_entries(observation):
        return [
            entry
            for entry in observation["records"]
            if entry["collection"] == "study_form_wording"
        ]

    def test_japanese_on_a_form_group_item_and_choice_arrives_as_full_records(self):
        shared = {
            "study_uid": "S1",
            "prompt": None,
            "version": "0.2",
            "status": "Draft",
            "start_date": "2026-12-27T03:04:05.678901+00:00",
            "author_id": "edc:7",
            "author_username": "translator",
            "terms": [],
            "item_group_oids": [],
            "form_oids": [],
        }
        result = self.observe()
        entries = {entry["nativeUid"]: entry for entry in self.wording_entries(result)}
        self.assertEqual(
            {uid: entry["record"] for uid, entry in entries.items()},
            {
                "Form_1": {
                    **shared,
                    "uid": "Form_1",
                    "kind": "form",
                    "oid": "OID.Form_1",
                    "name": "Demographics",
                    "translated_texts": [
                        caption("en", "Demographics"),
                        caption("ja", "人口統計"),
                    ],
                },
                "Group_1": {
                    **shared,
                    "uid": "Group_1",
                    "kind": "item_group",
                    "oid": "OID.Group_1",
                    "name": "Subject",
                    "translated_texts": [
                        caption("eng", "Subject"),
                        caption("jpn", "被験者"),
                    ],
                    "form_oids": ["OID.Form_1"],
                },
                "Item_1": {
                    **shared,
                    "uid": "Item_1",
                    "kind": "item",
                    "oid": "OID.Item_1",
                    "name": "Sex",
                    "prompt": "Sex",
                    "translated_texts": [
                        caption("en", "Sex at birth", "Question"),
                        caption("ja", "出生時の性別", "Question"),
                    ],
                    "item_group_oids": ["OID.Group_1"],
                    "form_oids": ["OID.Form_1"],
                },
                "Item_2": {
                    **shared,
                    "uid": "Item_2",
                    "kind": "item",
                    "oid": "OID.Item_2",
                    "name": "Consent",
                    "translated_texts": [caption("en", "Consent given")],
                    "terms": [
                        {
                            "submission_value": "Y",
                            "display_text": "Yes",
                            "name": "Yes",
                            "display_text_translations": {"ja": "はい"},
                        },
                        {
                            "submission_value": "N",
                            "display_text": "No",
                            "name": "No",
                            "display_text_translations": None,
                        },
                    ],
                    "item_group_oids": ["OID.Group_1"],
                    "form_oids": ["OID.Form_1"],
                },
                # An activity instance alone reaches this item, so it has no parent.
                "Item_4": {
                    **shared,
                    "uid": "Item_4",
                    "kind": "item",
                    "oid": "OID.Item_4",
                    "name": "Weight",
                    "translated_texts": [caption("ja", "体重")],
                },
            },
        )
        for entry in entries.values():
            self.assertEqual(entry["resourceType"], "StudyFormWording")
            self.assertEqual(entry["comparisonHash"], canonical_hash(entry["record"]))
        self.assertEqual(
            result["coverage"]["collections"][-1],
            {
                "collection": "study_form_wording",
                "resourceType": "StudyFormWording",
                "complete": True,
                "recordCount": 5,
                "auditStatus": "unavailable",
                "auditCount": 0,
                "auditReason": "No native audit reader is exposed for this collection",
            },
        )
        self.assertNotIn("unreadCollections", result["coverage"])

    def test_an_element_is_absent_once_its_japanese_is_gone(self):
        for row in [*self.forms, *self.groups, *self.items]:
            row["translated_texts"] = [caption("en", row["name"])]
        self.items[1]["terms"][1]["display_text_translations"] = None
        result = self.observe()
        self.assertEqual(self.wording_entries(result), [])
        # A complete reading of nothing is what lets the reader see the deletions.
        coverage = result["coverage"]["collections"][-1]
        self.assertEqual(
            (coverage["collection"], coverage["complete"], coverage["recordCount"]),
            ("study_form_wording", True, 0),
        )

    def test_the_same_state_gives_the_same_hash_in_any_order_of_the_rows(self):
        def content_hash():
            result = self.observe()
            return canonical_hash(
                {
                    key: value
                    for key, value in result.items()
                    if key not in ("capturedAt", "contentHash")
                }
            )

        first = content_hash()
        for rows in (self.forms, self.groups, self.items):
            rows.reverse()
            for row in rows:
                for key in ("translated_texts", "terms", "item_groups", "items"):
                    row.get(key, []).reverse()
        self.assertEqual(content_hash(), first)
        self.items[0]["translated_texts"][0]["text"] = "Another text"
        self.assertNotEqual(content_hash(), first)

    def test_a_failed_reading_of_the_wording_keeps_the_rest_of_the_study(self):
        def broken(study_uid):
            raise RuntimeError(f"Connection 4711 was lost while reading {study_uid}.")

        def doubled(study_uid):
            return self.wording(study_uid)[:1] * 2

        def foreign(study_uid):
            rows = self.wording(study_uid)
            return [*rows[:-1], {**rows[-1], "study_uid": "S2"}]

        for reader, reason in (
            (broken, "RuntimeError"),
            (
                doubled,
                "NATIVE_OBSERVATION_RECORD_IDENTITY_AMBIGUOUS:study_form_wording",
            ),
            (foreign, "NATIVE_OBSERVATION_RECORD_SCOPE_MISMATCH:study_form_wording"),
        ):
            with (
                self.subTest(reason=reason),
                self.assertLogs(native_observation_module.log, "WARNING"),
            ):
                result = self.observe(reader)
                self.assertEqual(
                    [entry["collection"] for entry in result["records"]],
                    ["native_study", "study_arms"],
                )
                # It is not in the census, where no record would mean a deletion.
                self.assertEqual(
                    [row["collection"] for row in result["coverage"]["collections"]],
                    ["native_study", "study_arms"],
                )
                self.assertEqual(
                    result["coverage"]["unreadCollections"],
                    [
                        {
                            "collection": "study_form_wording",
                            "resourceType": "StudyFormWording",
                            "reason": reason,
                        }
                    ],
                )

    def test_the_two_uid_readers_ask_only_for_the_given_study(self):
        calls = []

        def answer(rows):
            def cypher_query(query, params):
                calls.append((query, params))
                return rows, []

            return cypher_query

        with patch.object(
            native_capture_mapping.db, "cypher_query", answer([["odm_forms", ["F1"]]])
        ):
            bound = native_capture_mapping.NativeCapturePort().bound_odm_element_uids(
                "S1"
            )
        with patch.object(
            study_authority.db, "cypher_query", answer([[["F1"], [], ["I1"]]])
        ):
            reachable = study_authority.study_odm_element_uids("S1")
        self.assertEqual(bound, {"odm_forms": ["F1"]})
        self.assertEqual(
            reachable,
            {"odm_forms": ["F1"], "odm_item_groups": [], "odm_items": ["I1"]},
        )
        self.assertEqual(calls[0][1]["study"], "S1")
        self.assertEqual(calls[1][1], {"study_uid": "S1", "study_value_version": None})

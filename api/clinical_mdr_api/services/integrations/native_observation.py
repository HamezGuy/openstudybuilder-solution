"""Read native study state and edit history without granting mapping authority.

Raw records are retained intact. Comparison excludes only explicitly declared
read-time values (study_version model labels and a latest epoch reading's
nativeStudyAsOf), never arbitrary nested clinical metadata.
"""

import hashlib
import logging
import re
from collections.abc import Callable
from copy import deepcopy
from dataclasses import asdict, dataclass, is_dataclass
from datetime import UTC, datetime
from importlib import import_module
from typing import Any

from clinical_mdr_api.services.integrations.canonical_json import canonical_json
from clinical_mdr_api.services.integrations.edc_native_study_records import (
    COLLECTIONS as STUDY_RECORD_COLLECTIONS,
    collect_study_native_records,
)
from common.exceptions import NotFoundException

log = logging.getLogger(__name__)


class NativeObservationError(ValueError):
    pass


def canonical_hash(value: Any) -> str:
    return "sha256:" + hashlib.sha256(canonical_json(value).encode()).hexdigest()


COMPARISON_PROFILE = "osb-native-read/1.2"


def comparison_record(
    record: dict[str, Any], collection: str | None = None
) -> tuple[dict, list[str]]:
    compared = deepcopy(record)
    ignored = []
    latest_read = isinstance(compared.get("study_version"), str) and bool(
        re.fullmatch(r"LATEST on \d{4}-\d{2}-\d{2}T.+", compared["study_version"])
    )
    if latest_read:
        del compared["study_version"]
        ignored.append("/study_version")
    # Profile 1.1 declares one additional generated model label: the objective
    # model embedded by the endpoint service. Other nested metadata is source.
    objective = compared.get("study_objective")
    if (
        collection == "study_endpoints"
        and isinstance(objective, dict)
        and isinstance(objective.get("study_version"), str)
        and re.fullmatch(r"LATEST on \d{4}-\d{2}-\d{2}T.+", objective["study_version"])
    ):
        del objective["study_version"]
        ignored.append("/study_objective/study_version")
    # Profile 1.2: an epoch read at the latest study version carries the time of
    # the read as its terminology witness's nativeStudyAsOf, so every poll saw
    # each epoch change. Only that instant, only on a latest reading; the
    # packages, cutoff and term observations stay source.
    witness = compared.get("terminology_source")
    if collection == "study_epochs" and latest_read and _latest_witness(witness):
        del witness["nativeStudyAsOf"]
        ignored.append("/terminology_source/nativeStudyAsOf")
    return compared, ignored


def _latest_witness(witness: Any) -> bool:
    """A terminology witness taken at the latest study version, stamped with its read time."""
    if (
        not isinstance(witness, dict)
        or witness.get("studyValueVersion", "") is not None
    ):
        return False
    as_of = witness.get("nativeStudyAsOf")
    return isinstance(as_of, str) and bool(re.match(r"\d{4}-\d{2}-\d{2}T", as_of))


@dataclass(frozen=True)
class NativeCollection:
    collection: str
    resource_type: str
    uid_field: str
    module: str
    service: str
    current: str = "get_all_selection"
    audit: str | None = "get_all_selection_audit_trail"
    paginated: bool = True
    no_brackets: bool = False
    query_scope_only: bool = False
    record_kind: str | None = None
    # A failed read leaves this collection out of the census and names it under
    # unreadCollections, so the rest of the study is still observed.
    may_stay_unread: bool = False


def study_record_collection(kind, collection, resource_type, audit=None):
    """Use the study export's exact native method, scope and selection identity."""
    source = next(item for item in STUDY_RECORD_COLLECTIONS if item.kind == kind)
    return NativeCollection(
        collection,
        resource_type,
        source.identity,
        source.module,
        source.service,
        source.method,
        audit,
        record_kind=kind,
    )


FORM_WORDING_COLLECTION = "study_form_wording"

COLLECTIONS = (
    NativeCollection(
        "study_control_pools",
        "StudyControlPool",
        "uid",
        "study_control_pool",
        "StudyControlPoolService",
        "get_control_pools",
        audit=None,
        paginated=False,
    ),
    NativeCollection(
        "study_adaptation_references",
        "StudyAdaptationReference",
        "uid",
        "study_control_pool",
        "StudyControlPoolService",
        "get_adaptation_references",
        audit=None,
        paginated=False,
    ),
    NativeCollection(
        "study_definition_documents",
        "StudyDefinitionDocument",
        "uid",
        "study_definition_document",
        "StudyDefinitionDocumentService",
        "get_native_selections",
        audit=None,
        paginated=False,
    ),
    study_record_collection("studySoAGroup", "study_soa_groups", "StudySoAGroup"),
    study_record_collection(
        "studySoAFootnote",
        "study_soa_footnotes",
        "StudySoAFootnote",
        "audit_trail_all_soa_footnotes",
    ),
    study_record_collection(
        "studyDiseaseMilestone",
        "study_disease_milestones",
        "StudyDiseaseMilestone",
        "audit_trail_all_disease_milestones",
    ),
    study_record_collection(
        "studyDataSupplier",
        "study_data_suppliers",
        "StudySelectionDataSupplier",
        "get_audit_trail",
    ),
    study_record_collection(
        "studyDesignClass", "study_design_class", "StudyDesignClass"
    ),
    study_record_collection(
        "studySourceVariable", "study_source_variable", "StudySourceVariable"
    ),
    study_record_collection(
        "studyOperationalActivitySchedule",
        "study_operational_activity_schedules",
        "StudyOperationalActivitySchedule",
    ),
    NativeCollection(
        "study_arm_lifecycle_events",
        "StudyArmLifecycleEvent",
        "uid",
        "study_arm_selection",
        "StudyArmSelectionService",
        "get_lifecycle_events",
        audit=None,
        paginated=False,
    ),
    NativeCollection(
        "study_arms",
        "StudySelectionArm",
        "arm_uid",
        "study_arm_selection",
        "StudyArmSelectionService",
    ),
    NativeCollection(
        "study_visits",
        "StudyVisit",
        "uid",
        "study_visit",
        "StudyVisitService",
        "get_all_visits",
        "audit_trail_all_visits",
    ),
    NativeCollection(
        "study_epochs",
        "StudyEpoch",
        "uid",
        "study_epoch",
        "StudyEpochService",
        "get_all_epochs",
        "audit_trail_all_epochs",
    ),
    NativeCollection(
        "study_objectives",
        "StudySelectionObjective",
        "study_objective_uid",
        "study_objective_selection",
        "StudyObjectiveSelectionService",
        no_brackets=True,
    ),
    NativeCollection(
        "study_endpoints",
        "StudySelectionEndpoint",
        "study_endpoint_uid",
        "study_endpoint_selection",
        "StudyEndpointSelectionService",
        no_brackets=True,
    ),
    NativeCollection(
        "study_criteria",
        "StudySelectionCriteria",
        "study_criteria_uid",
        "study_criteria_selection",
        "StudyCriteriaSelectionService",
        no_brackets=True,
    ),
    NativeCollection(
        "study_elements",
        "StudySelectionElement",
        "element_uid",
        "study_element_selection",
        "StudyElementSelectionService",
    ),
    NativeCollection(
        "study_design_cells",
        "StudyDesignCell",
        "design_cell_uid",
        "study_design_cell",
        "StudyDesignCellService",
        "get_all_design_cells",
        "get_all_design_cells_audit_trail",
        paginated=False,
    ),
    NativeCollection(
        "study_cohorts",
        "StudyCohort",
        "cohort_uid",
        "study_cohort_selection",
        "StudyCohortSelectionService",
    ),
    NativeCollection(
        "study_branch_arms",
        "StudyBranchArm",
        "branch_arm_uid",
        "study_branch_arm_selection",
        "StudyBranchArmSelectionService",
    ),
    NativeCollection(
        "study_activity_groups",
        "StudyActivityGroup",
        "study_activity_group_uid",
        "study_activity_group",
        "StudyActivityGroupService",
    ),
    NativeCollection(
        "study_activity_subgroups",
        "StudyActivitySubGroup",
        "study_activity_subgroup_uid",
        "study_activity_subgroup",
        "StudyActivitySubGroupService",
    ),
    NativeCollection(
        "study_activities",
        "StudySelectionActivity",
        "study_activity_uid",
        "study_activity_selection",
        "StudyActivitySelectionService",
    ),
    NativeCollection(
        "study_activity_instances",
        "StudyActivityInstance",
        "study_activity_instance_uid",
        "study_activity_instance_selection",
        "StudyActivityInstanceSelectionService",
    ),
    NativeCollection(
        "study_activity_instructions",
        "StudyActivityInstruction",
        "study_activity_instruction_uid",
        "study_activity_instruction",
        "StudyActivityInstructionService",
        "get_all_instructions",
        None,
        paginated=False,
    ),
    NativeCollection(
        "study_activity_schedules",
        "StudyActivitySchedule",
        "study_activity_schedule_uid",
        "study_activity_schedule",
        "StudyActivityScheduleService",
        "get_all_schedules",
        "get_all_schedules_audit_trail",
        paginated=False,
        query_scope_only=True,
    ),
    NativeCollection(
        "study_standard_versions",
        "StudyStandardVersion",
        "uid",
        "study_standard_version_selection",
        "StudyStandardVersionService",
        "get_standard_versions_in_study",
        "audit_trail_all_standard_versions",
        paginated=False,
    ),
    NativeCollection(
        "study_compounds",
        "StudySelectionCompound",
        "study_compound_uid",
        "study_compound_selection",
        "StudyCompoundSelectionService",
    ),
    NativeCollection(
        "study_compound_dosings",
        "StudyCompoundDosing",
        "study_compound_dosing_uid",
        "study_compound_dosing_selection",
        "StudyCompoundDosingSelectionService",
        "get_all_compound_dosings",
    ),
    NativeCollection(
        FORM_WORDING_COLLECTION,
        "StudyFormWording",
        "uid",
        "study_form_wording",
        "StudyFormWordingService",
        "get_wording",
        audit=None,
        paginated=False,
        may_stay_unread=True,
    ),
)


def _json(value):
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if is_dataclass(value) and not isinstance(value, type):
        from fastapi.encoders import jsonable_encoder

        return jsonable_encoder(asdict(value))
    return deepcopy(value)


def _rows(value, collection="unknown"):
    if isinstance(value, list):
        return value
    items = (
        value.get("items") if isinstance(value, dict) else getattr(value, "items", None)
    )
    if not isinstance(items, list):
        raise NativeObservationError(
            "NATIVE_OBSERVATION_COLLECTION_INCOMPLETE:"
            + collection
            + ":"
            + type(value).__name__
        )
    total = (
        value.get("total") if isinstance(value, dict) else getattr(value, "total", None)
    )
    # These services use total=0 when total_count was not requested.
    if total not in (None, 0, len(items)):
        raise NativeObservationError("NATIVE_OBSERVATION_COLLECTION_TRUNCATED")
    return items


def _raw_action_json(value):
    if isinstance(value, dict):
        return {key: _raw_action_json(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_raw_action_json(item) for item in value]
    # Neo4j temporal properties carry nanoseconds. Keep their source precision.
    if hasattr(value, "iso_format"):
        return value.iso_format()
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def collect_study_actions(study_uid: str) -> list[dict[str, Any]]:
    """Retain the exact owned action, author subject, and directly linked values.

    No inferred username joins or library graph walk. Native action identifiers
    are opaque and scoped to this database/study observation stream.
    """
    from neomodel import db

    rows, columns = db.cypher_query(
        """
        MATCH (sr:StudyRoot {uid: $study_uid})-[:AUDIT_TRAIL]->(action:StudyAction)
        OPTIONAL MATCH (owner:StudyRoot)-[:AUDIT_TRAIL]->(action)
        WITH sr, action, collect(DISTINCT owner.uid) AS owners
        OPTIONAL MATCH (action)-[:BEFORE]->(before)
        WITH sr, action, owners, collect(DISTINCT CASE WHEN before IS NULL THEN null ELSE
            {nodeId: elementId(before), labels: labels(before), properties: properties(before)} END) AS before
        OPTIONAL MATCH (action)-[:AFTER]->(after)
        RETURN sr.uid AS study_uid, elementId(action) AS actionId, owners,
            {labels: labels(action), properties: properties(action)} AS action,
            before, collect(DISTINCT CASE WHEN after IS NULL THEN null ELSE
            {nodeId: elementId(after), labels: labels(after), properties: properties(after)} END) AS after
        ORDER BY actionId
    """,
        {"study_uid": study_uid},
    )
    result = []
    for values in rows:
        row = _raw_action_json(dict(zip(columns, values)))
        if row["study_uid"] != study_uid or row["owners"] != [study_uid]:
            raise NativeObservationError("NATIVE_OBSERVATION_ACTION_SCOPE_AMBIGUOUS")
        # Cypher collection and label ordering has no semantic meaning. Sorting
        # gives repeatable source readings without changing any property value.
        row["action"]["labels"].sort()
        for side in ("before", "after"):
            row[side].sort(key=lambda node: node["nodeId"])
            for node in row[side]:
                node["labels"].sort()
        properties = row["action"]["properties"]
        actions = [
            kind
            for kind in ("Create", "Edit", "Delete")
            if kind in row["action"]["labels"]
        ]
        row.update(
            start_date=properties.get("date"),
            author_id=properties.get("author_id"),
            change_type=actions[0] if len(actions) == 1 else None,
        )
        result.append(row)
    return result


USER_PROJECTION_FIELDS = (
    "username",
    "oid",
    "subjectType",
    "issuer",
    "humanSubject",
    "serviceActor",
)


def _editor_projection_keys(history, records) -> tuple[set[str], set[str]]:
    ids: set[str] = set()
    names: set[str] = set()
    # A form's wording has no edit history here. The author of the version that is
    # current now stands on the record itself.
    authored = [row for row in records if row["collection"] == FORM_WORDING_COLLECTION]
    for entry in [*history, *authored]:
        row = entry.get("record")
        if not isinstance(row, dict):
            continue
        for key in ("author_id", "user_id", "author_username", "version_author"):
            value = row.get(key)
            if isinstance(value, str) and value.strip():
                target = ids if key in ("author_id", "user_id") else names
                target.add(value)
                break
    for entry in records:
        if entry["collection"] == "study_version_decisions":
            # Snapshot history has only modified_by, which can be a name or an ID.
            modified_by = entry["record"].get("modified_by")
            if isinstance(modified_by, str) and modified_by:
                ids.add(modified_by)
                names.add(modified_by)
    return ids, names


def collect_user_projection(
    user_ids: set[str], usernames: set[str]
) -> list[dict[str, Any]]:
    """The User projection rows for the editors an observation names.

    persist_user writes, for every verified token, the platform identity the
    Command Center carried: the issuer-qualified subject (oid), subject type,
    issuer, human subject and service actor. This reads those rows back exactly,
    by author id or by username, so the semantic layer can attribute a native
    edit to a platform subject without guessing from a display name.
    """
    if not user_ids and not usernames:
        return []
    from neomodel import db

    rows, columns = db.cypher_query(
        """
        MATCH (u:User) WHERE u.user_id IN $ids OR u.username IN $names
        RETURN u.user_id AS userId, u.username AS username, u.oid AS oid, u.subject_type AS subjectType,
               u.issuer AS issuer, u.human_subject AS humanSubject, u.service_actor AS serviceActor
        ORDER BY u.user_id
    """,
        {"ids": sorted(user_ids), "names": sorted(usernames)},
    )
    return [dict(zip(columns, values)) for values in rows]


def _verified_user_projection(rows: list[Any]) -> list[dict[str, Any]]:
    result, seen = [], set()
    for row in rows:
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("userId"), str)
            or not row["userId"]
            or row["userId"] in seen
        ):
            raise NativeObservationError("NATIVE_OBSERVATION_USER_PROJECTION_INVALID")
        entry = {"userId": row["userId"]}
        for field in USER_PROJECTION_FIELDS:
            value = row.get(field)
            if value is not None and not isinstance(value, str):
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_USER_PROJECTION_INVALID"
                )
            entry[field] = value or None
        seen.add(entry["userId"])
        result.append(entry)
    return sorted(result, key=lambda entry: entry["userId"])


def _current_readings(spec: NativeCollection, reader: Callable, study_uid: str):
    if spec.record_kind:
        entries, census = collect_study_native_records(
            study_uid, readers={spec.record_kind: reader}
        )
        issues = [row for row in census if row["kind"] == "ambiguous_native_reading"]
        if spec.record_kind == "studyOperationalActivitySchedule":
            # The operational SoA fans one schedule UID out to its selected instances.
            # Preserve every reading. List order must not manufacture a schedule edit.
            schedules: dict[str, list] = {}
            for entry in entries:
                schedules.setdefault(entry["uid"], []).append(entry["record"])
            return [
                {
                    "study_uid": study_uid,
                    spec.uid_field: uid,
                    "readings": sorted(rows, key=canonical_json),
                }
                for uid, rows in schedules.items()
            ], issues
        return [entry["record"] for entry in entries], issues
    options: dict[str, Any] = {"study_uid": study_uid}
    if spec.paginated:
        options["page_size"] = 0
    if spec.no_brackets:
        options["no_brackets"] = False
    return [_json(row) for row in _rows(reader(**options), spec.collection)], []


def collect_native_observation(
    study_uid: str,
    *,
    readers: dict[str, tuple[Callable, Callable | None]] | None = None,
    native_study: dict[str, Any] | None = None,
    study_audit: list[Any] | None = None,
    version_history: list[Any] | None = None,
    raw_actions: list[Any] | None = None,
    raw_history_readers: dict[str, Callable] | None = None,
    user_projection: list[Any] | None = None,
) -> dict[str, Any]:
    if not isinstance(study_uid, str) or not study_uid.strip():
        raise NativeObservationError("NATIVE_OBSERVATION_STUDY_REQUIRED")
    if readers is not None and set(readers) - {row.collection for row in COLLECTIONS}:
        raise NativeObservationError("NATIVE_OBSERVATION_UNKNOWN_COLLECTION")
    if native_study is None:
        from clinical_mdr_api.domains.study_definition_aggregates.study_metadata import (
            StudyComponentEnum,
        )
        from clinical_mdr_api.services.studies.study import StudyService

        study_service = StudyService()
        native_study = _json(
            study_service.get_by_uid(
                uid=study_uid, include_sections=list(StudyComponentEnum)
            )
        )
        study_audit = [
            _json(row)
            for row in (
                study_service.get_fields_audit_trail_by_uid(uid=study_uid) or []
            )
        ]
    if native_study.get("uid") != study_uid:
        raise NativeObservationError("NATIVE_OBSERVATION_STUDY_SCOPE_MISMATCH")
    records, history, coverage, unread = [], [], [], []

    def add_record(collection, resource_type, uid, record):
        compared, ignored = comparison_record(record, collection)
        records.append(
            {
                "collection": collection,
                "resourceType": resource_type,
                "nativeUid": uid,
                "record": _json(record),
                "comparisonHash": canonical_hash(compared),
                "comparisonExcludedPaths": ignored,
            }
        )

    add_record("native_study", "StudyMetadata", study_uid, native_study)
    for row in study_audit or []:
        if row.get("study_uid") not in (None, study_uid):
            raise NativeObservationError("NATIVE_OBSERVATION_AUDIT_SCOPE_MISMATCH")
        history.append(
            {"collection": "native_study", "nativeUid": study_uid, "record": _json(row)}
        )
    coverage.append(
        {
            "collection": "native_study",
            "complete": True,
            "recordCount": 1,
            "auditStatus": "available",
            "auditCount": len(study_audit or []),
        }
    )
    if readers is None and version_history is None:
        from clinical_mdr_api.domain_repositories.study_selections.study_version_repository import (
            StudyVersionRepository,
        )
        from clinical_mdr_api.models.study_selections.study import StudyVersionHistory

        versions, total = StudyVersionRepository().retrieve_study_snapshot_history(
            study_uid=study_uid, page_number=1, page_size=0, total_count=True
        )
        if total != len(versions):
            raise NativeObservationError("NATIVE_OBSERVATION_COLLECTION_TRUNCATED")
        version_history = [
            {
                **StudyVersionHistory.from_repository_output(row).model_dump(
                    mode="json"
                ),
                # History.modified_date can move when a state is closed; these
                # timestamps are the actual starts of the immutable state edges.
                "state_changes": sorted(
                    row["state_changes"],
                    key=lambda state: (
                        state["at"] or "",
                        state["status"],
                        state["nativeActorId"] or "",
                    ),
                ),
            }
            for row in versions
        ]
    if version_history is not None:
        # The version repository verifies ownership of the StudyValue, the authored
        # amendment and its parent pin. Its mutable draft is already read in native_study.
        version_ids = set()
        for value in version_history:
            version = _json(value)
            if (
                not isinstance(version, dict)
                or version.get("study_uid", study_uid) != study_uid
            ):
                raise NativeObservationError("NATIVE_OBSERVATION_VERSION_SCOPE")
            statuses = version.get("study_status")
            if (
                not isinstance(statuses, list)
                or not statuses
                or any(
                    status not in ("DRAFT", "LOCKED", "RELEASED") for status in statuses
                )
            ):
                raise NativeObservationError("NATIVE_OBSERVATION_VERSION_STATUS")
            if all(status == "DRAFT" for status in statuses):
                continue
            version_id = version.get("metadata_version")
            if (
                not isinstance(version_id, str)
                or not version_id.strip()
                or version_id in version_ids
            ):
                raise NativeObservationError("NATIVE_OBSERVATION_VERSION_IDENTITY")
            version_ids.add(version_id)
            add_record(
                "study_version_decisions",
                "StudyVersionHistory",
                version_id,
                {"study_uid": study_uid, **version},
            )
        coverage.append(
            {
                "collection": "study_version_decisions",
                "complete": True,
                "recordCount": len(version_ids),
                "auditCount": 0,
                "auditStatus": "unavailable",
                "scope": "Native snapshot-history rows for locked and released metadata versions",
            }
        )

    def observe_current(spec):
        raw_history_reader = (raw_history_readers or {}).get(spec.collection)
        if readers is None:
            factory = getattr(
                import_module("clinical_mdr_api.services.studies." + spec.module),
                spec.service,
            )
            service = (
                factory(study_uid=study_uid)
                if spec.collection in ("study_visits", "study_epochs")
                else factory()
            )
            current_reader = getattr(service, spec.current)
            # Group/subgroup service history renderers are unimplemented. The
            # study-scoped repository history is complete and retains author_id.
            audit_reader = (
                service.repository.find_selection_history
                if spec.collection
                in (
                    "study_activity_groups",
                    "study_activity_subgroups",
                    "study_soa_groups",
                )
                else getattr(service, spec.audit) if spec.audit else None
            )
            if spec.collection == "study_endpoints":
                raw_history_reader = (
                    service._repos.study_endpoint_repository.find_selection_history
                )
        else:
            current_reader, audit_reader = readers[spec.collection]
        current, reading_issues = _current_readings(spec, current_reader, study_uid)
        seen = set()
        for row in current:
            if ("study_uid" in row and row["study_uid"] != study_uid) or (
                "study_uid" not in row and not spec.query_scope_only
            ):
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_RECORD_SCOPE_MISMATCH:" + spec.collection
                )
            uid = row.get(spec.uid_field)
            if not isinstance(uid, str) or not uid or uid in seen:
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_RECORD_IDENTITY_AMBIGUOUS:" + spec.collection
                )
            seen.add(uid)
            add_record(spec.collection, spec.resource_type, uid, row)
        return current, reading_issues, audit_reader, raw_history_reader

    for spec in COLLECTIONS:
        if readers is not None and spec.collection not in readers:
            continue
        records_before = len(records)
        try:
            current, reading_issues, audit_reader, raw_history_reader = observe_current(
                spec
            )
        except Exception as error:
            if not spec.may_stay_unread:
                raise
            # An empty or partial reading would report wording as deleted.
            del records[records_before:]
            log.warning(
                "native observation of %s left %s unread",
                study_uid,
                spec.collection,
                exc_info=True,
            )
            # The reason is part of what is compared between two observations. A
            # driver message can carry a new identifier each time, so only the
            # stable code or the kind of error is stated.
            unread.append(
                {
                    "collection": spec.collection,
                    "resourceType": spec.resource_type,
                    "reason": (
                        str(error)
                        if isinstance(error, NativeObservationError)
                        else type(error).__name__
                    ),
                }
            )
            continue
        audit_options: dict[str, Any] = {"study_uid": study_uid}
        if spec.collection == "study_criteria":
            audit_options["criteria_type_uid"] = None
        audit_projection_error = None
        try:
            audits = (
                [
                    _json(row)
                    for row in _rows(
                        audit_reader(**audit_options), spec.collection + ".audit"
                    )
                ]
                if audit_reader
                else []
            )
        except NotFoundException as error:
            # A genuinely absent historical lookup must not erase owned audit
            # rows. Only this known lookup failure has a scoped raw-history
            # alternative; transport, database and scope failures still abort.
            if raw_history_reader is None:
                raise
            audits = [
                _json(row)
                for row in _rows(
                    raw_history_reader(study_uid=study_uid),
                    spec.collection + ".raw-audit",
                )
            ]
            if not audits:
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_RAW_AUDIT_MISSING:" + spec.collection
                ) from error
            audit_projection_error = {
                "status": "unresolved",
                "reason": str(error),
                "rawBasis": "exact study-scoped repository selection history",
                "rawRecordCount": len(audits),
            }
        for row in audits:
            if row.get("study_uid") not in (None, study_uid):
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_AUDIT_SCOPE_MISMATCH:" + spec.collection
                )
            uid = row.get(spec.uid_field)
            if uid is None and spec.collection == "study_design_cells":
                uid = row.get("study_design_cell_uid")
            if uid is None and (
                audit_projection_error
                or spec.collection
                in (
                    "study_activity_groups",
                    "study_activity_subgroups",
                    "study_soa_groups",
                )
            ):
                uid = row.get("study_selection_uid")
            if not isinstance(uid, str) or not uid:
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_AUDIT_IDENTITY_MISSING:" + spec.collection
                )
            history.append(
                {
                    "collection": spec.collection,
                    "nativeUid": uid,
                    "record": row,
                    **(
                        {
                            "projectionStatus": "unresolved",
                            "recordBasis": "raw-native-history",
                        }
                        if audit_projection_error
                        else {}
                    ),
                }
            )
        coverage.append(
            {
                "collection": spec.collection,
                "resourceType": spec.resource_type,
                "complete": True,
                "recordCount": len(current),
                **({"readingIssues": reading_issues} if reading_issues else {}),
                "auditStatus": (
                    "raw-retained"
                    if audit_projection_error
                    else "available" if audit_reader else "unavailable"
                ),
                "auditCount": len(audits),
                **(
                    {"auditProjection": audit_projection_error}
                    if audit_projection_error
                    else {}
                ),
                **(
                    {
                        "auditReason": "No native audit reader is exposed for this collection"
                    }
                    if not audit_reader
                    else {}
                ),
            }
        )
    if readers is None and raw_actions is None:
        raw_actions = collect_study_actions(study_uid)
    if raw_actions is not None:
        seen_actions = set()
        for row in raw_actions:
            if row.get("study_uid") != study_uid or row.get("owners") != [study_uid]:
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_ACTION_SCOPE_AMBIGUOUS"
                )
            action_id = row.get("actionId")
            if (
                not isinstance(action_id, str)
                or not action_id
                or action_id in seen_actions
            ):
                raise NativeObservationError(
                    "NATIVE_OBSERVATION_ACTION_IDENTITY_AMBIGUOUS"
                )
            seen_actions.add(action_id)
            history.append(
                {
                    "collection": "native_study_actions",
                    "nativeUid": action_id,
                    "record": _json(row),
                }
            )
        coverage.append(
            {
                "collection": "native_study_actions",
                "complete": True,
                "recordCount": 0,
                "auditStatus": "available",
                "auditCount": len(raw_actions),
                "scope": "StudyRoot AUDIT_TRAIL actions and directly linked BEFORE/AFTER values",
            }
        )
    if readers is None and user_projection is None:
        editor_ids, editor_names = _editor_projection_keys(history, records)
        user_projection = collect_user_projection(editor_ids, editor_names)
    users = (
        _verified_user_projection(user_projection)
        if user_projection is not None
        else None
    )
    records.sort(key=lambda row: (row["collection"], row["nativeUid"]))
    # Generated read labels must not reshuffle otherwise identical audit rows
    # between observations. The original label remains in each retained row.
    history.sort(
        key=lambda row: (
            row["collection"],
            row["nativeUid"],
            canonical_hash(comparison_record(row["record"], row["collection"])[0]),
        )
    )
    content = {
        "schemaVersion": "osb-native-observation/1.0",
        "nativeStudyId": study_uid,
        "capturedAt": datetime.now(UTC).isoformat(),
        "comparisonProfile": COMPARISON_PROFILE,
        "records": records,
        "auditRecords": history,
        **({"users": users} if users is not None else {}),
        "coverage": {
            "collections": coverage,
            **({"unreadCollections": unread} if unread else {}),
            "releaseAuthority": False,
            "excludedSurfaces": [
                "USDM projection",
                "unlinked global library records",
                "clinical participant data",
                "ODM and library definition edit histories outside StudyRoot AUDIT_TRAIL; retained source export remains a separate surface",
            ],
        },
    }
    return {**content, "contentHash": canonical_hash(content)}

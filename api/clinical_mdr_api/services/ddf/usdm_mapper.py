"""Deterministic, version-consistent OSB to CDISC USDM v4 mapping.

Native OpenStudyBuilder data is the editable authority. This mapper projects one
explicit OSB study version and never restores values from an Intelligence Layer
or EDC carrier.
"""

import inspect
import re
from collections.abc import Callable
from datetime import UTC, date, datetime
from itertools import chain
from typing import Any, ClassVar

from neomodel import db
from usdm_info import __model_version__ as usdm_package_version
from usdm_model import (
    Activity as USDMActivity,
    Administration as USDMAdministration,
    AliasCode as USDMAliasCode,
    Code as USDMCode,
    Duration as USDMDuration,
    EligibilityCriterion as USDMEligibilityCriterion,
    EligibilityCriterionItem as USDMEligibilityCriterionItem,
    Encounter as USDMEncounter,
    Endpoint as USDMEndpoint,
    Indication as USDMIndication,
    InterventionalStudyDesign as USDMStudyDesign,
    Objective as USDMObjective,
    ObservationalStudyDesign as USDMObservationalStudyDesign,
    Organization as USDMOrganization,
    Quantity as USDMQuantity,
    Range as USDMRange,
    Study as USDMStudy,
    StudyArm,
    StudyDefinitionDocument as USDMStudyDefinitionDocument,
    StudyDesignPopulation as USDMStudyDesignPopulation,
    StudyElement as USDMStudyElement,
    StudyEpoch as USDMStudyEpoch,
    StudyIdentifier as USDMStudyIdentifier,
    StudyIntervention as USDMStudyIntervention,
    StudyTitle as USDMStudyTitle,
    StudyVersion as USDMStudyVersion,
    TransitionRule as USDMTransitionRule,
)
from usdm_model.extension import (
    BaseAliasCode as USDMExtensionAliasCode,
    BaseCode as USDMExtensionCode,
    BaseQuantity as USDMExtensionQuantity,
    ExtensionAttribute as USDMExtensionAttribute,
)

from clinical_mdr_api.domain_repositories.study_selections.study_arm_origin_repository import (
    StudyArmOriginRepository,
)
from clinical_mdr_api.domains.study_selections.study_arm_origin import (
    STUDY_ARM_ORIGIN_CATALOGUE,
)
from clinical_mdr_api.models.study_selections.study import Study as OSBStudy
from clinical_mdr_api.services.ddf.usdm_mapping_context import (
    MappingContext,
    USDMMappingAuthorityRequired,
    finalize_document,
    native_json,
    source_extension,
)
from clinical_mdr_api.services.ddf.usdm_utils import IdManager
from common.exceptions import ValidationException
from common.telemetry import trace_calls

DDF_ORGANIZATION_TYPE_STUDY_REGISTRY = "C93453"
DDF_ORGANIZATION_TYPE_REGULATORY_AGENCY = "C188863"
DDF_STUDY_POPULATION_DURATION_UNIT_DAYS = "C25301"
DDF_STUDY_POPULATION_DURATION_UNIT_WEEKS = "C29844"
DDF_STUDY_POPULATION_DURATION_UNIT_MONTHS = "C29846"
DDF_STUDY_POPULATION_DURATION_UNIT_YEARS = "C29848"
DDF_STUDY_POPULATION_ENROLLMENT_NUMBER_UNIT = "C44278"
DDF_STUDY_PROTOCOL_STATUS_DRAFT = "C85255"
DDF_STUDY_PROTOCOL_STATUS_FINAL = "C25508"
DDF_STUDY_POPULATION_SEX_BOTH = "C49636"
DDF_STUDY_POPULATION_SEX_FEMALE = "C16576"
DDF_STUDY_POPULATION_SEX_MALE = "C20197"
DDF_STUDY_OFFICIAL_TITLE = "C207616"
DDF_TIMING_TYPE_AFTER = "C201356"
DDF_TIMING_TYPE_BEFORE = "C201357"
DDF_TIMING_TYPE_FIXED = "C201358"
DDF_TIME_RELATIVE_TO_FROM_START_TO_START = "C201355"
OSB_USDM_EXTENSION_BASE = "https://openstudybuilder.org/usdm/extensions"


def get_ddf_timing_iso_duration_value(
    time_value: int, time_unit_name: str | None
) -> str | None:
    """Return an ISO duration only when the native unit has a known representation."""
    unit = (time_unit_name or "").strip().lower()
    magnitude = abs(time_value)
    if unit in {"week", "weeks"}:
        return f"P{magnitude}W"
    if unit in {"day", "days"}:
        return f"P{magnitude}D"
    if unit in {"hour", "hours"}:
        return f"PT{magnitude}H"
    if unit in {"minute", "minutes"}:
        return f"PT{magnitude}M"
    if unit in {"second", "seconds"}:
        return f"PT{magnitude}S"
    if unit in {"month", "months"}:
        return f"P{magnitude}M"
    if unit in {"year", "years"}:
        return f"P{magnitude}Y"
    return None


def extract_c_code_from_simple_term(term_uid: str | None) -> str | None:
    if not term_uid:
        return None
    match = re.search(r"(^C\d+)_?", term_uid)
    return match.group(1) if match else None


def _as_label_fragment(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    term_name = getattr(value, "term_name", None)
    if isinstance(term_name, str):
        return term_name.strip()
    return str(value).strip()


def _stable_selection_order(items: list[Any], uid_attribute: str) -> list[Any]:
    """Keep explicit native order and make unordered ties deterministic."""
    return sorted(
        items,
        key=lambda item: (
            getattr(item, "order", None) is None,
            getattr(item, "order", 0) or 0,
            str(getattr(item, uid_attribute, "") or ""),
        ),
    )


def _items(value: Any) -> list[Any]:
    if isinstance(value, dict):
        items, total = value.get("items"), value.get("total")
    else:
        items, total = getattr(value, "items", value or []), getattr(
            value, "total", None
        )
    if not isinstance(items, list | tuple):
        raise USDMMappingAuthorityRequired("USDM_COMPLETE_SOURCE_COLLECTION_REQUIRED")
    if isinstance(total, int) and total > len(items):
        raise USDMMappingAuthorityRequired("USDM_SOURCE_COLLECTION_TRUNCATED")
    return list(items)


def _accepts_keyword(callback: Callable, keyword: str) -> bool:
    try:
        parameters = inspect.signature(callback).parameters.values()
    except TypeError, ValueError:
        return True
    return any(
        parameter.kind == inspect.Parameter.VAR_KEYWORD or parameter.name == keyword
        for parameter in parameters
    )


def _update_ddf_encounter_scheduled_at(encounters, schedule_timelines) -> None:
    timings = list(
        chain.from_iterable(timeline.timings for timeline in schedule_timelines)
    )
    timing_by_instance = {
        timing.relativeFromScheduledInstanceId: timing.id
        for timing in timings
        if timing.relativeFromScheduledInstanceId is not None
    }
    scheduled_at_by_encounter = {
        instance.encounterId: timing_by_instance.get(instance.id)
        for timeline in schedule_timelines
        for instance in timeline.instances
    }
    for encounter in encounters:
        encounter.scheduledAtId = scheduled_at_by_encounter.get(encounter.id)


class USDMMapper:
    @trace_calls
    def __init__(
        self,
        get_osb_study_design_cells: Callable,
        get_osb_study_arms: Callable,
        get_osb_study_epochs: Callable,
        get_osb_study_elements: Callable,
        get_osb_study_endpoints: Callable,
        get_osb_study_visits: Callable,
        get_osb_study_activities: Callable,
        get_osb_activity_schedules: Callable,
        get_osb_study_objectives: Callable | None = None,
        get_osb_study_standard_versions: Callable | None = None,
        get_osb_study_compounds: Callable | None = None,
        get_osb_study_compound_dosings: Callable | None = None,
        get_osb_study_criteria: Callable | None = None,
        get_osb_study_cohorts: Callable | None = None,
        get_osb_study_branch_arms: Callable | None = None,
        get_osb_activity_instances: Callable | None = None,
        get_osb_activity_instructions: Callable | None = None,
        get_osb_activity_groups: Callable | None = None,
        get_osb_activity_subgroups: Callable | None = None,
        get_osb_soa_groups: Callable | None = None,
        get_osb_soa_footnotes: Callable | None = None,
        get_osb_disease_milestones: Callable | None = None,
        get_osb_activity_instance_definition: Callable | None = None,
        get_osb_protocol_header: Callable | None = None,
        get_osb_snapshot_history: Callable | None = None,
        get_osb_study_data_suppliers: Callable | None = None,
        get_osb_study_design_class: Callable | None = None,
        get_osb_study_source_variable: Callable | None = None,
        get_osb_arm_lifecycle_events: Callable | None = None,
        get_osb_study_control_pools: Callable | None = None,
        get_osb_study_adaptation_references: Callable | None = None,
    ):
        self._get_osb_study_design_cells = get_osb_study_design_cells
        self._get_osb_study_arms = get_osb_study_arms
        self._get_osb_study_epochs = get_osb_study_epochs
        self._get_osb_study_elements = get_osb_study_elements
        self._get_osb_study_endpoints = get_osb_study_endpoints
        self._get_osb_study_visits = get_osb_study_visits
        self._get_osb_study_activities = get_osb_study_activities
        self._get_osb_activity_schedules = get_osb_activity_schedules
        self._get_osb_study_objectives = get_osb_study_objectives
        self._get_osb_study_standard_versions = get_osb_study_standard_versions
        self._get_osb_study_compounds = get_osb_study_compounds
        self._get_osb_study_compound_dosings = get_osb_study_compound_dosings
        self._get_osb_study_criteria = get_osb_study_criteria
        self._id_manager = IdManager()
        self._ct_packages: dict[str, dict[str, str]] = {}
        self._registid_labels: dict[str, str] = {}
        self._study_value_version: str | None = None
        self._study_compounds: list[Any] = []
        self._study_compound_dosings: list[Any] = []
        self._study_criteria: list[Any] = []
        self._scoped_criterion_ids: set[str] = set()
        self._context = MappingContext()
        self._mapping_active = False
        self._call_cache: dict[Any, Any] = {}
        self._study_uid: str | None = None
        self._native_readers = {
            "studyArmLifecycleEvent": (get_osb_arm_lifecycle_events, "uid"),
            "studyControlPool": (get_osb_study_control_pools, "uid"),
            "studyAdaptationReference": (get_osb_study_adaptation_references, "uid"),
            "studyCohort": (get_osb_study_cohorts, "cohort_uid"),
            "studyBranchArm": (get_osb_study_branch_arms, "branch_arm_uid"),
            "studyActivityInstance": (
                get_osb_activity_instances,
                "study_activity_instance_uid",
            ),
            "studyActivityInstruction": (
                get_osb_activity_instructions,
                "study_activity_instruction_uid",
            ),
            "studyActivityGroup": (get_osb_activity_groups, "study_activity_group_uid"),
            "studyActivitySubGroup": (
                get_osb_activity_subgroups,
                "study_activity_subgroup_uid",
            ),
            "studySoAGroup": (get_osb_soa_groups, "study_soa_group_uid"),
            "studySoAFootnote": (get_osb_soa_footnotes, "uid"),
            "studyDiseaseMilestone": (get_osb_disease_milestones, "uid"),
            "studyDataSupplier": (
                get_osb_study_data_suppliers,
                "study_data_supplier_uid",
            ),
            "studyDesignClass": (get_osb_study_design_class, "study_uid"),
            "studySourceVariable": (get_osb_study_source_variable, "study_uid"),
        }
        self._source_readers = {
            **self._native_readers,
            "studyArm": (get_osb_study_arms, "arm_uid"),
            "studyVisit": (get_osb_study_visits, "uid"),
            "studyEpoch": (get_osb_study_epochs, "uid"),
            "studyElement": (get_osb_study_elements, "element_uid"),
            "studyDesignCell": (get_osb_study_design_cells, "design_cell_uid"),
            "studyActivity": (get_osb_study_activities, "study_activity_uid"),
            "studyActivitySchedule": (
                get_osb_activity_schedules,
                "study_activity_schedule_uid",
            ),
            "studyObjective": (get_osb_study_objectives, "study_objective_uid"),
            "studyEndpoint": (get_osb_study_endpoints, "study_endpoint_uid"),
            "studyCriteria": (get_osb_study_criteria, "study_criteria_uid"),
            "studyCompound": (get_osb_study_compounds, "study_compound_uid"),
            "studyCompoundDosing": (
                get_osb_study_compound_dosings,
                "study_compound_dosing_uid",
            ),
            "studyStandardVersion": (get_osb_study_standard_versions, "uid"),
        }
        self._get_activity_instance_definition = get_osb_activity_instance_definition
        self._get_protocol_header = get_osb_protocol_header
        self._get_snapshot_history = get_osb_snapshot_history
        self._native_rows: dict[str, list[Any]] = {}
        self._study_as_of: datetime | None = None

    def _call(self, callback: Callable, *args, **kwargs):
        if self._study_value_version is not None:
            if not _accepts_keyword(callback, "study_value_version"):
                raise USDMMappingAuthorityRequired(
                    "USDM_SELECTED_VERSION_READER_REQUIRED: "
                    f"{getattr(callback, '__qualname__', type(callback).__name__)}"
                )
            kwargs["study_value_version"] = self._study_value_version
        if _accepts_keyword(callback, "page_size"):
            kwargs["page_size"] = 0
        cache_key = (id(callback), repr(args), repr(sorted(kwargs.items())))
        if self._mapping_active and cache_key in self._call_cache:
            return self._call_cache[cache_key]
        result = callback(*args, **kwargs)
        if self._mapping_active:
            self._call_cache[cache_key] = result
            for reader_kind, (reader, identity) in self._source_readers.items():
                if callback is not reader:
                    continue
                kind = (
                    "studyOperationalActivitySchedule"
                    if reader_kind == "studyActivitySchedule"
                    and kwargs.get("operational")
                    else reader_kind
                )
                records = [native_json(row) for row in _items(result)]
                if kind == "studyArmLifecycleEvent":
                    records.sort(
                        key=lambda record: (
                            datetime.fromisoformat(record["effective_date"]),
                            datetime.fromisoformat(record["recorded_at"]),
                            record["uid"],
                        )
                    )
                if kind == "studyOperationalActivitySchedule":
                    schedule_scopes: dict[Any, Any] = {}
                    for record in records:
                        uid = record.get(identity)
                        selected_scope = (
                            record.get("study_activity_uid"),
                            record.get("study_visit_uid"),
                        )
                        if (
                            uid in schedule_scopes
                            and schedule_scopes[uid] != selected_scope
                        ):
                            raise USDMMappingAuthorityRequired(
                                f"USDM_OPERATIONAL_SCHEDULE_SCOPE_CONFLICT: {uid}"
                            )
                        schedule_scopes[uid] = selected_scope
                    # The sort runs here, inside the iteration that binds identity.
                    records.sort(
                        key=lambda record: (
                            record.get(identity) or "",
                            record.get("study_activity_instance_uid") or "",
                        )
                    )
                for record in records:
                    if (
                        "study_uid" in record and record["study_uid"] != self._study_uid
                    ) or (
                        kind == "studyArmLifecycleEvent" and "study_uid" not in record
                    ):
                        raise USDMMappingAuthorityRequired(
                            f"USDM_SOURCE_STUDY_MISMATCH: {kind}"
                        )
                    version = record.get("study_version")
                    if (
                        self._study_value_version is not None
                        and version is not None
                        and version != self._study_value_version
                    ):
                        raise USDMMappingAuthorityRequired(
                            f"USDM_SOURCE_VERSION_MISMATCH: {kind}"
                        )
                    instance_uid = (
                        record.get("study_activity_instance_uid")
                        if kind == "studyOperationalActivitySchedule"
                        else None
                    )
                    self._context.retain(
                        kind,
                        record.get(identity),
                        record,
                        scope={
                            "studyUid": self._study_uid,
                            "studyValueVersion": self._study_value_version,
                            **(
                                {"studyActivityInstanceUid": instance_uid}
                                if instance_uid is not None
                                else {}
                            ),
                        },
                        reading_identity=instance_uid,
                    )
                break
        return result

    def _native_extension(self, kind: str, uid: str, row: Any):
        return source_extension(self._id_manager, kind, uid, row)

    def _build(self, model_class, source_path: str, **values):
        return self._context.build(model_class, source_path, **values)

    def map_with_report(
        self, study: OSBStudy, study_value_version: str | None = None
    ) -> dict[str, Any]:
        document = self.map(study, study_value_version, allow_incomplete=True)
        return {
            "document": native_json(document),
            "mappingReport": {
                "state": "incomplete" if self._context.issues else "complete",
                "studyUid": study.uid,
                "studyValueVersion": study_value_version,
                "issues": self._context.issues,
            },
            "nativeRecords": self._context.native_records,
        }

    def map_with_correspondence_report(
        self,
        study: OSBStudy,
        study_value_version: str | None = None,
        *,
        observation_runtime=None,
    ) -> dict[str, Any]:
        """Observe explicit mappings without changing ordinary mapper output.

        Allocation events are diagnostics only: authored IDs can bypass the
        allocator, and allocations can be forward references or discarded.
        """
        original_ids = self._id_manager
        self._id_manager = IdManager(record_trace=True)
        try:
            document = self.map(
                study,
                study_value_version,
                allow_incomplete=True,
                record_correspondence=True,
            )
            observations = self._context.correspondence.report(document)
            observations["allocationEvents"] = [
                event._asdict() for event in self._id_manager.trace_snapshot()
            ]
            result = {
                "document": native_json(document),
                "mappingReport": {
                    "state": "incomplete" if self._context.issues else "complete",
                    "studyUid": study.uid,
                    "studyValueVersion": study_value_version,
                    "issues": self._context.issues,
                },
                "nativeRecords": self._context.native_records,
                "correspondenceObservations": observations,
            }
            if observation_runtime is not None:
                result["observationRuntime"] = observation_runtime.observe(
                    result["document"]
                )
            return result
        finally:
            self._id_manager = original_ids

    def _load_study_intervention_selections(self, study_uid: str) -> None:
        self._study_compounds = (
            _stable_selection_order(
                _items(self._call(self._get_osb_study_compounds, study_uid)),
                "study_compound_uid",
            )
            if self._get_osb_study_compounds is not None
            else []
        )
        self._study_compound_dosings = (
            _stable_selection_order(
                _items(self._call(self._get_osb_study_compound_dosings, study_uid)),
                "study_compound_dosing_uid",
            )
            if self._get_osb_study_compound_dosings is not None
            else []
        )

    def _load_study_criteria_selections(self, study_uid: str) -> None:
        criteria_kwargs = (
            {"no_brackets": False}
            if self._get_osb_study_criteria is not None
            and _accepts_keyword(self._get_osb_study_criteria, "no_brackets")
            else {}
        )
        self._study_criteria = (
            _stable_selection_order(
                _items(
                    self._call(
                        self._get_osb_study_criteria, study_uid, **criteria_kwargs
                    )
                ),
                "study_criteria_uid",
            )
            if self._get_osb_study_criteria is not None
            else []
        )

    @staticmethod
    def _term_label(value: Any) -> str:
        return str(
            getattr(value, "sponsor_preferred_name", None)
            or getattr(value, "name", None)
            or ""
        )

    def _extension_attribute(
        self,
        name: str,
        *,
        source_key: str | None = None,
        extension_attributes: list[USDMExtensionAttribute] | None = None,
        **value: Any,
    ) -> USDMExtensionAttribute:
        identity = f"{name}:{source_key}" if source_key else None
        return USDMExtensionAttribute(
            id=self._id_manager.get_id(USDMExtensionAttribute.__name__, identity),
            url=f"{OSB_USDM_EXTENSION_BASE}/{name}",
            extensionAttributes=extension_attributes or [],
            instanceType="ExtensionAttribute",
            **value,
        )

    def _source_code(self, value: Any) -> USDMExtensionCode:
        uid = str(getattr(value, "term_uid", None) or getattr(value, "uid", None) or "")
        concept_id = extract_c_code_from_simple_term(uid)
        if concept_id:
            selected = self.get_ct_package_term_as_usdm_code(concept_id)
            if selected.code:
                return USDMExtensionCode(**selected.model_dump())
        library = str(getattr(value, "library_name", None) or "OpenStudyBuilder")
        version = str(getattr(value, "version", None) or "")
        return USDMExtensionCode(
            id=self._id_manager.get_id(USDMExtensionCode.__name__, uid or None),
            code=uid,
            codeSystem=library,
            codeSystemVersion=version,
            decode=self._term_label(value),
            instanceType="Code",
        )

    def _source_quantity(
        self, value: Any, *, unit_version: str | None = None
    ) -> USDMExtensionQuantity | None:
        magnitude = getattr(value, "value", None)
        if magnitude is None:
            magnitude = getattr(value, "duration_value", None)
        if magnitude is None:
            return None
        duration_unit = getattr(value, "duration_unit_code", None)
        unit_uid = str(
            getattr(value, "unit_definition_uid", None)
            or getattr(duration_unit, "uid", None)
            or ""
        )
        unit_label = str(
            getattr(value, "unit_label", None)
            or getattr(duration_unit, "name", None)
            or ""
        )
        unit = None
        if unit_uid or unit_label:
            selected_unit = (
                self.get_ddf_study_population_duration_unit_from_name_as_code(
                    unit_label
                )
                if duration_unit is not None
                else None
            )
            unit_code = (
                USDMExtensionCode(**selected_unit.model_dump())
                if selected_unit is not None and selected_unit.code
                else USDMExtensionCode(
                    id=self._id_manager.get_id(
                        USDMExtensionCode.__name__, unit_uid or unit_label
                    ),
                    code=unit_uid,
                    codeSystem="OpenStudyBuilder unit definition",
                    codeSystemVersion=unit_version or "",
                    decode=unit_label,
                    instanceType="Code",
                )
            )
            unit = USDMExtensionAliasCode(
                id=self._id_manager.get_id(
                    USDMExtensionAliasCode.__name__, unit_uid or unit_label
                ),
                standardCode=unit_code,
                instanceType="AliasCode",
            )
        return USDMExtensionQuantity(
            id=self._id_manager.get_id(
                USDMExtensionQuantity.__name__, getattr(value, "uid", None)
            ),
            value=float(magnitude),
            unit=unit,
            instanceType="Quantity",
        )

    @staticmethod
    def _effective_date_to_str(effective_date: Any) -> str:
        return str(effective_date)[:10]

    @staticmethod
    def _effective_date_to_datetime(effective_date_str: str) -> datetime | None:
        if effective_date_str == "UNPINNED":
            return None
        parsed = date.fromisoformat(effective_date_str)
        return datetime(
            parsed.year,
            parsed.month,
            parsed.day,
            23,
            59,
            59,
            999999,
            tzinfo=UTC,
        )

    def _load_selected_ct_packages(self, study_uid: str) -> None:
        """Cache only the packages explicitly selected on this study version."""
        self._ct_packages = {}
        if self._get_osb_study_standard_versions is None:
            return
        selected_versions = self._call(
            self._get_osb_study_standard_versions, study_uid=study_uid
        )
        for row in _items(selected_versions):
            package = getattr(row, "ct_package", None)
            catalogue_name = getattr(package, "catalogue_name", None)
            package_uid = getattr(package, "uid", None)
            effective_date = getattr(package, "effective_date", None)
            if (
                not isinstance(catalogue_name, str)
                or not catalogue_name.strip()
                or not isinstance(package_uid, str)
                or not package_uid.strip()
                or effective_date is None
            ):
                raise USDMMappingAuthorityRequired(
                    "USDM_CT_PACKAGE_SELECTION_INCOMPLETE: each selected standard "
                    "requires its catalogue, package UID and publication date."
                )
            effective_date_string = str(effective_date)
            try:
                valid_date = (
                    date.fromisoformat(effective_date_string).isoformat()
                    == effective_date_string
                )
            except ValueError:
                valid_date = False
            if not valid_date:
                raise USDMMappingAuthorityRequired(
                    "USDM_CT_PACKAGE_SELECTION_DATE_INVALID: " + package_uid
                )
            if catalogue_name in self._ct_packages:
                raise USDMMappingAuthorityRequired(
                    "USDM_CT_PACKAGE_SELECTION_AMBIGUOUS: multiple selections for "
                    + catalogue_name
                )
            candidate = {
                "uid": package_uid,
                "effective_date": effective_date_string,
                "source": native_json(package),
            }
            self._ct_packages[catalogue_name] = candidate

    def _resolve_ct_package_effective_date(self, study_uid: str) -> str:
        self._load_selected_ct_packages(study_uid)
        for catalogue_name in ("DDF CT", "SDTM CT"):
            package = self._ct_packages.get(catalogue_name)
            if package is not None:
                return package["effective_date"]
        return "UNPINNED"

    @staticmethod
    def _load_registid_labels() -> dict[str, str]:
        # Registry field descriptions are fixed by this API's native contract.
        # A current global sponsor-label lookup cannot describe a historic study.
        return {}

    def get_void_usdm_code(self) -> USDMCode:
        return USDMCode(
            id=self._id_manager.get_id(USDMCode.__name__),
            code="",
            codeSystem="",
            codeSystemVersion="",
            decode="",
            instanceType="Code",
        )

    @trace_calls(args=[1], kwargs=["concept_id"])
    def get_ct_package_term_as_usdm_code(self, concept_id: str | None) -> USDMCode:
        from clinical_mdr_api.services.ddf.usdm_ct_package_mapping import (
            selected_cdisc_code,
        )

        return selected_cdisc_code(self, concept_id, db.cypher_query)

    @trace_calls
    def get_dictionary_term_as_usdm_code(self, term_uid: str | None) -> USDMCode:
        if term_uid is None:
            return self.get_void_usdm_code()
        if self._study_as_of is None:
            self._context.unresolved(
                "USDM_DICTIONARY_SNAPSHOT_REQUIRED",
                f"dictionary-terms/{term_uid}",
                "Code/codeSystemVersion",
                "No native study snapshot time is available for this dictionary term.",
                "Select an exact native study version with its recorded timestamp.",
            )
            return self.get_void_usdm_code()
        query = """
            MATCH (library:Library)-[:CONTAINS_DICTIONARY_TERM]
                  ->(root:DictionaryTermRoot {uid: $term_uid})
                  -[version:HAS_VERSION]->(value)
            WHERE version.start_date <= $as_of
              AND (version.end_date IS NULL OR version.end_date > $as_of)
            RETURN library, value, properties(version)
        """
        result, _ = db.cypher_query(
            query, {"term_uid": term_uid, "as_of": self._study_as_of}
        )
        if len(result) != 1:
            self._context.unresolved(
                "USDM_DICTIONARY_VERSION_UNRESOLVED",
                f"dictionary-terms/{term_uid}",
                "Code/codeSystemVersion",
                "The exact dictionary identity and snapshot do not resolve to one version.",
                "Resolve the native dictionary version without a prefix or latest-version fallback.",
            )
            return self.get_void_usdm_code()
        library, value, version = result[0]
        self._context.retain(
            "dictionaryTermDefinition",
            f"{term_uid}@{version.get('version')}",
            {
                "uid": term_uid,
                "library": dict(library),
                "value": dict(value),
                "version": dict(version),
            },
            scope={
                "studyUid": getattr(self, "_study_uid", None),
                "studyValueVersion": self._study_value_version,
            },
        )
        return USDMCode(
            id=self._id_manager.get_id(USDMCode.__name__),
            code=term_uid,
            codeSystem="OpenStudyBuilder dictionary: " + library["name"],
            # This is the native dictionary object's version, never an invented
            # external dictionary edition. The external code remains in custody.
            codeSystemVersion=version.get("version") or "",
            decode=value["name"],
            instanceType="Code",
        )

    def get_ddf_study_population_duration_unit_from_name_as_code(
        self, time_unit_name: str
    ) -> USDMCode:
        concept_by_unit = {
            "day": DDF_STUDY_POPULATION_DURATION_UNIT_DAYS,
            "days": DDF_STUDY_POPULATION_DURATION_UNIT_DAYS,
            "week": DDF_STUDY_POPULATION_DURATION_UNIT_WEEKS,
            "weeks": DDF_STUDY_POPULATION_DURATION_UNIT_WEEKS,
            "month": DDF_STUDY_POPULATION_DURATION_UNIT_MONTHS,
            "months": DDF_STUDY_POPULATION_DURATION_UNIT_MONTHS,
            "year": DDF_STUDY_POPULATION_DURATION_UNIT_YEARS,
            "years": DDF_STUDY_POPULATION_DURATION_UNIT_YEARS,
        }
        return self.get_ct_package_term_as_usdm_code(
            concept_by_unit.get(time_unit_name.lower())
        )

    def get_ddf_study_population_enrollment_number_unit(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(
            DDF_STUDY_POPULATION_ENROLLMENT_NUMBER_UNIT
        )

    def get_ddf_study_protocol_status_draft(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_STUDY_PROTOCOL_STATUS_DRAFT)

    def get_ddf_study_protocol_status_final(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_STUDY_PROTOCOL_STATUS_FINAL)

    def get_ddf_study_population_sex_both(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_STUDY_POPULATION_SEX_BOTH)

    def get_ddf_study_population_sex_female(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_STUDY_POPULATION_SEX_FEMALE)

    def get_ddf_study_population_sex_male(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_STUDY_POPULATION_SEX_MALE)

    def get_ddf_timing_type_code_after(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_TIMING_TYPE_AFTER)

    def get_ddf_timing_type_code_before(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_TIMING_TYPE_BEFORE)

    def get_ddf_timing_type_code_fixed(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(DDF_TIMING_TYPE_FIXED)

    def get_ddf_timing_relative_to_from(self) -> USDMCode:
        return self.get_ct_package_term_as_usdm_code(
            DDF_TIME_RELATIVE_TO_FROM_START_TO_START
        )

    @trace_calls
    def map(
        self,
        study: OSBStudy,
        study_value_version: str | None = None,
        *,
        allow_incomplete: bool = False,
        record_correspondence: bool = False,
    ) -> dict[str, Any]:
        self._study_value_version = study_value_version
        self._study_uid = study.uid
        self._study_as_of = getattr(
            getattr(study.current_metadata, "version_metadata", None),
            "version_timestamp",
            None,
        )
        self._context = MappingContext(
            allow_incomplete=allow_incomplete,
            record_correspondence=record_correspondence,
        )
        self._context.retain("study", study.uid, study)
        self._call_cache = {}
        self._mapping_active = True
        self._native_rows = {}
        self._id_manager.clear_all_ids()
        try:
            return self._map_document(study)
        finally:
            self._mapping_active = False
            self._call_cache = {}

    def _map_document(self, study: OSBStudy) -> dict[str, Any]:
        self._resolve_ct_package_effective_date(study.uid)
        self._registid_labels = self._load_registid_labels()
        self._load_study_intervention_selections(study.uid)
        self._load_study_criteria_selections(study.uid)
        for kind, (reader, identity) in self._native_readers.items():
            self._native_rows[kind] = (
                _stable_selection_order(_items(self._call(reader, study.uid)), identity)
                if reader is not None
                else []
            )

        usdm_study = self._build(
            USDMStudy,
            "study",
            id=self._id_manager.get_id(USDMStudy.__name__, study.uid),
            name=self._get_study_name(study),
            label=self._get_study_label(study),
            description=self._get_study_description(study),
            instanceType="Study",
            extensionAttributes=[self._native_extension("study", study.uid, study)],
        )
        document = self._get_study_definition_document(study)
        usdm_study.documentedBy = [document] if document is not None else []
        title = self._build(
            USDMStudyTitle,
            "current_metadata.study_description.study_title",
            id=self._id_manager.get_id(USDMStudyTitle.__name__),
            text=self._get_study_title(study),
            type=self.get_ct_package_term_as_usdm_code(DDF_STUDY_OFFICIAL_TITLE),
            instanceType="StudyTitle",
        )
        identifiers, organizations = self._get_study_identifiers_and_organizations(
            study
        )
        version_metadata = getattr(study.current_metadata, "version_metadata", None)
        version = self._build(
            USDMStudyVersion,
            "current_metadata.version_metadata",
            id=self._id_manager.get_id(USDMStudyVersion.__name__),
            titles=[title],
            studyIdentifiers=identifiers,
            organizations=organizations,
            versionIdentifier=self._get_study_version(study),
            rationale=getattr(version_metadata, "version_description", None),
            instanceType="StudyVersion",
            documentVersionIds=(
                [item.id for item in document.versions] if document is not None else []
            ),
        )
        version.studyInterventions = self._get_study_interventions(study)
        eligibility_items, eligibility_criteria = self._get_eligibility_criteria()
        version.eligibilityCriterionItems = eligibility_items
        version.studyDesigns = self._get_study_designs(study)
        if version.studyDesigns:
            version.studyDesigns[0].studyInterventionIds = [
                intervention.id for intervention in version.studyInterventions
            ]
            version.studyDesigns[0].eligibilityCriteria = eligibility_criteria
            if version.studyDesigns[0].population is not None:
                # A criterion with authored arm, cohort or epoch scope must not
                # be broadened into the whole-study population.
                version.studyDesigns[0].population.criterionIds = [
                    criterion.id
                    for criterion in eligibility_criteria
                    if criterion.id not in self._scoped_criterion_ids
                ]
        usdm_study.versions = [version]
        from clinical_mdr_api.services.ddf.usdm_native_mapping import NativeStudyMapping

        NativeStudyMapping(self).apply(study, usdm_study, version)
        return finalize_document(
            native_json(
                {
                    "study": usdm_study,
                    "usdmVersion": usdm_package_version,
                    "systemName": None,
                    "systemVersion": None,
                }
            ),
            self._context,
        )

    def _selection_scope_extensions(
        self, kind: str, selection_uid: str, selection: Any, target: str
    ) -> list[USDMExtensionAttribute]:
        """Native authored scope, retained without a standard USDM placement.

        The dimensions are kept side by side with their combination not stated.
        No signed CSL definition-scope report is implied by this native record.
        """
        scope = {
            name: list(getattr(selection, name, None) or [])
            for name in (
                "applies_to_arm_uids",
                "applies_to_cohort_uids",
                "applies_to_epoch_uids",
            )
        }
        population_uids = getattr(selection, "study_design_population_uids", None)
        if population_uids:
            scope["study_design_population_uids"] = list(population_uids)
        if not any(scope.values()):
            return []
        self._context.unresolved(
            "USDM_SELECTION_SCOPE_NOT_STANDARD",
            f"{kind}/{selection_uid}/applies_to",
            f"{target}/extensionAttributes",
            "This mapper retains the authored selection scope in a native USDM extension.",
            "Use the retained native scope; a governed scope needs a signed CSL definition-scope report.",
        )
        return [
            self._native_extension(
                kind + "Scope",
                selection_uid,
                {**scope, "combination": "not-stated"},
            )
        ]

    def _get_eligibility_criteria(
        self,
    ) -> tuple[list[USDMEligibilityCriterionItem], list[USDMEligibilityCriterion]]:
        """Keep selected criteria visible without treating template text as facts."""
        self._scoped_criterion_ids = set()
        selections = [
            selection
            for selection in self._study_criteria
            if getattr(selection, "study_criteria_uid", None)
        ]
        item_ids = [
            self._id_manager.get_id(
                USDMEligibilityCriterionItem.__name__,
                str(selection.study_criteria_uid),
            )
            for selection in selections
        ]
        criterion_ids = [
            self._id_manager.get_id(
                USDMEligibilityCriterion.__name__,
                str(selection.study_criteria_uid),
            )
            for selection in selections
        ]
        items: list[USDMEligibilityCriterionItem] = []
        criteria: list[USDMEligibilityCriterion] = []
        for index, selection in enumerate(selections):
            native = selection.criteria
            selection_uid = str(selection.study_criteria_uid)
            text = getattr(native, "name_plain", None)
            if text is None:
                text = getattr(native, "name", None)
            template = getattr(selection, "template", None)
            display = (
                text
                or getattr(template, "name_plain", None)
                or getattr(template, "name", None)
                or selection_uid
            )
            item = self._build(
                USDMEligibilityCriterionItem,
                f"study-criteria/{selection_uid}/criteria",
                id=item_ids[index],
                name=display,
                label=selection_uid,
                description=text,
                text=text,
                dictionaryId=None,
                extensionAttributes=[],
                instanceType="EligibilityCriterionItem",
            )
            category_term = getattr(selection, "criteria_type", None)
            category_uid = getattr(category_term, "term_uid", None)
            scope_extensions = self._selection_scope_extensions(
                "studyCriteria", selection_uid, selection, "EligibilityCriterion"
            )
            criterion = USDMEligibilityCriterion(
                id=criterion_ids[index],
                name=display,
                label=selection_uid,
                description=text,
                category=(
                    self.get_ct_package_term_as_usdm_code(
                        extract_c_code_from_simple_term(category_uid)
                    )
                    if category_uid
                    else self.get_void_usdm_code()
                ),
                identifier=getattr(selection, "identifier", None) or selection_uid,
                criterionItemId=item.id,
                previousId=criterion_ids[index - 1] if index > 0 else None,
                nextId=(
                    criterion_ids[index + 1] if index + 1 < len(criterion_ids) else None
                ),
                extensionAttributes=[
                    self._extension_attribute(
                        "study-criteria-uid",
                        source_key=selection_uid,
                        valueId=selection_uid,
                    ),
                    *(
                        [
                            self._extension_attribute(
                                "key-criterion",
                                source_key=selection_uid,
                                valueBoolean=selection.key_criteria,
                            )
                        ]
                        if getattr(selection, "key_criteria", None) is not None
                        else []
                    ),
                    *scope_extensions,
                ],
                instanceType="EligibilityCriterion",
            )
            if scope_extensions:
                self._scoped_criterion_ids.add(criterion.id)
            items.append(item)
            criteria.append(criterion)
        return items, criteria

    def _get_study_arms(self, study: OSBStudy) -> list[StudyArm]:
        rows = _stable_selection_order(
            _items(self._call(self._get_osb_study_arms, study.uid)), "arm_uid"
        )
        result = []
        for row in rows:
            declared_fields = getattr(type(row), "model_fields", {})
            if (
                not {"data_origin_type_uid", "data_origin_description"}
                <= declared_fields.keys()
            ):
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_DATA_ORIGIN_CAPABILITY_REQUIRED: study-arms/{row.arm_uid}; "
                    "the native response must expose the persisted origin UID and description."
                )
            origin_uid = row.data_origin_type_uid
            origin_description = row.data_origin_description
            if (
                not isinstance(origin_uid, str)
                or not origin_uid.strip()
                or not isinstance(origin_description, str)
                or not origin_description.strip()
            ):
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_DATA_ORIGIN_AUTHORITY_REQUIRED: study-arms/{row.arm_uid}; "
                    "select an explicit origin term and provide its supporting description."
                )
            package = self._ct_packages.get(STUDY_ARM_ORIGIN_CATALOGUE)
            if package is None:
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_DATA_ORIGIN_CT_PIN_REQUIRED: study-arms/{row.arm_uid}; "
                    "select the DDF terminology package for this study version."
                )
            try:
                origin = StudyArmOriginRepository.package_code(
                    origin_uid, package["uid"], package["effective_date"]
                )
            except ValidationException as error:
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_DATA_ORIGIN_CT_PIN_REQUIRED: study-arms/{row.arm_uid}; "
                    "the explicit origin must belong to the selected package and codelist."
                ) from error
            origin_code = USDMCode(
                id=self._id_manager.get_id(USDMCode.__name__, origin_uid),
                code=origin["code"],
                codeSystem=origin["code_system"],
                codeSystemVersion=origin["code_system_version"],
                decode=origin["decode"],
                instanceType="Code",
            )
            if row.arm_type is None:
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_TYPE_AUTHORITY_REQUIRED: study-arms/{row.arm_uid}"
                )
            arm_type_code = self.get_ct_package_term_as_usdm_code(row.arm_type.term_uid)
            if not getattr(arm_type_code, "code", None) or not getattr(
                arm_type_code, "codeSystemVersion", None
            ):
                raise USDMMappingAuthorityRequired(
                    f"USDM_ARM_TYPE_CT_PIN_REQUIRED: study-arms/{row.arm_uid}"
                )
            result.append(
                self._build(
                    StudyArm,
                    f"study-arms/{row.arm_uid}",
                    id=self._id_manager.get_id(StudyArm.__name__, row.arm_uid),
                    name=row.name,
                    label=getattr(row, "label", None)
                    or getattr(row, "short_name", None),
                    description=row.description,
                    type=arm_type_code,
                    dataOriginDescription=origin_description,
                    dataOriginType=origin_code,
                    extensionAttributes=[
                        self._native_extension("studyArm", row.arm_uid, row)
                    ],
                )
            )
        return result

    def _get_study_cells(self, study: OSBStudy):
        from clinical_mdr_api.services.ddf.usdm_native_mapping import NativeStudyMapping

        return NativeStudyMapping(self).cells(study)

    def _get_study_designs(
        self, study: OSBStudy
    ) -> list[USDMStudyDesign | USDMObservationalStudyDesign]:
        high_level = getattr(study.current_metadata, "high_level_study_design", None)
        study_type = getattr(high_level, "study_type_code", None)
        type_code = extract_c_code_from_simple_term(
            getattr(study_type, "term_uid", None)
        )
        if type_code not in {"C98388", "C16084"}:
            self._context.unresolved(
                "USDM_STUDY_DESIGN_TYPE_AUTHORITY_REQUIRED",
                "current_metadata.high_level_study_design.study_type_code",
                "StudyVersion/studyDesigns",
                "An explicit interventional or observational design type is required.",
                "Select and pin the native study type before creating a concrete USDM design.",
            )
            return []
        observational = type_code == "C16084"
        intervention = getattr(study.current_metadata, "study_intervention", None)
        opposite_model = (
            getattr(intervention, "intervention_model_code", None)
            if observational
            else (
                getattr(high_level, "observational_model_code", None)
                or getattr(high_level, "observational_time_perspective_code", None)
            )
        )
        if getattr(opposite_model, "term_uid", None):
            raise USDMMappingAuthorityRequired(
                "USDM_STUDY_DESIGN_AUTHORITY_CONFLICT: explicit native attributes of the opposite study design type require reconciliation"
            )
        model = (
            getattr(high_level, "observational_model_code", None)
            if observational
            else getattr(intervention, "intervention_model_code", None)
        )
        model_uid = getattr(model, "term_uid", None)
        if not model_uid:
            code = (
                "USDM_OBSERVATIONAL_MODEL_AUTHORITY_REQUIRED"
                if observational
                else "USDM_INTERVENTIONAL_MODEL_AUTHORITY_REQUIRED"
            )
            self._context.unresolved(
                code,
                "current_metadata.study_design.model",
                "StudyDesign/model",
                "The native design model has not been selected.",
                "Select the appropriate native interventional or observational model.",
            )
        model_code = (
            self.get_ct_package_term_as_usdm_code(
                extract_c_code_from_simple_term(model_uid)
            )
            if model_uid
            else None
        )
        if model_code is not None and (
            not model_code.code or model_code.code == "VOID"
        ):
            self._context.unresolved(
                "USDM_DESIGN_MODEL_CT_PIN_REQUIRED",
                "current_metadata.study_design.model",
                "StudyDesign/model",
                "The selected model has no study-pinned CT definition.",
                "Pin the relevant CT package and resolve the selected model.",
            )
            model_code = None
        kind_fields = {}
        if observational:
            perspective = getattr(
                high_level, "observational_time_perspective_code", None
            )
            perspective_uid = getattr(perspective, "term_uid", None)
            if not perspective_uid:
                self._context.unresolved(
                    "USDM_OBSERVATIONAL_TIME_PERSPECTIVE_AUTHORITY_REQUIRED",
                    "current_metadata.high_level_study_design.observational_time_perspective_code",
                    "ObservationalStudyDesign/timePerspective",
                    "The observational time perspective is unknown.",
                    "Select the native observational time perspective.",
                )
            perspective_code = (
                self.get_ct_package_term_as_usdm_code(
                    extract_c_code_from_simple_term(perspective_uid)
                )
                if perspective_uid
                else None
            )
            kind_fields["timePerspective"] = perspective_code
        design_class = (
            USDMObservationalStudyDesign if observational else USDMStudyDesign
        )
        design_name = self._get_study_name(study)
        design = self._build(
            design_class,
            "current_metadata.study_design",
            id=self._id_manager.get_id(design_class.__name__),
            name=f"{design_name} Study Design" if design_name else "Study Design",
            description=self._get_study_description(study) or "",
            rationale=None,
            arms=self._get_study_arms(study),
            studyCells=self._get_study_cells(study),
            epochs=self._get_study_epochs(study),
            elements=self._get_study_elements(study),
            population=self._get_study_population(study),
            model=model_code,
            instanceType=design_class.__name__,
            **kind_fields,
        )
        design.studyType = self._get_study_type(study)
        design.studyPhase = self._get_study_phase(study)
        design.therapeuticAreas = self._get_therapeutic_areas(study)
        design.characteristics = self._get_study_characteristics(study)
        if not observational:
            blinding = getattr(intervention, "trial_blinding_schema_code", None)
            if blinding is not None:
                design.blindingSchema = USDMAliasCode(
                    id=self._id_manager.get_id("AliasCode"),
                    standardCode=self.get_ct_package_term_as_usdm_code(
                        extract_c_code_from_simple_term(blinding.term_uid)
                    ),
                )
            design.intentTypes = [
                self.get_ct_package_term_as_usdm_code(
                    extract_c_code_from_simple_term(term.term_uid)
                )
                for term in (
                    getattr(intervention, "trial_intent_types_codes", None) or []
                )
            ]
        design.subTypes = [
            self.get_ct_package_term_as_usdm_code(
                extract_c_code_from_simple_term(term.term_uid)
            )
            for term in (getattr(high_level, "trial_type_codes", None) or [])
        ]
        design.extensionAttributes = self._get_study_design_extensions(study)
        design.indications = self._get_study_indications(study)
        design.objectives = self._get_study_objectives(study)
        design.encounters = self._get_study_encounters(study)
        design.activities = self._get_study_activities(study)
        design.scheduleTimelines = self._get_study_schedule_timelines(study)
        _update_ddf_encounter_scheduled_at(design.encounters, design.scheduleTimelines)
        return [design]

    def _get_study_activities(self, study: OSBStudy) -> list[USDMActivity]:
        rows = _stable_selection_order(
            _items(self._call(self._get_osb_study_activities, study.uid)),
            "study_activity_uid",
        )
        activities = []
        for row in rows:
            native = getattr(row, "activity", None)
            activities.append(
                self._build(
                    USDMActivity,
                    f"study-activities/{row.study_activity_uid}",
                    id=self._id_manager.get_id(
                        USDMActivity.__name__, row.study_activity_uid
                    ),
                    name=getattr(native, "name", None),
                    label=getattr(native, "name_sentence_case", None),
                    description=getattr(native, "definition", None),
                    definedProcedures=[],
                    extensionAttributes=[
                        self._native_extension(
                            "studyActivity", row.study_activity_uid, row
                        )
                    ],
                    instanceType="Activity",
                )
            )
        return activities

    def _get_study_elements(self, study: OSBStudy) -> list[USDMStudyElement]:
        rows = _stable_selection_order(
            _items(self._call(self._get_osb_study_elements, study.uid)), "element_uid"
        )
        result = []
        for row in rows:
            intervention_ids = []
            for dosing in self._study_compound_dosings:
                element = getattr(dosing, "study_element", None)
                compound = getattr(dosing, "study_compound", None)
                if getattr(element, "element_uid", None) == row.element_uid and getattr(
                    compound, "study_compound_uid", None
                ):
                    intervention_id = self._id_manager.get_id(
                        USDMStudyIntervention.__name__, compound.study_compound_uid
                    )
                    if intervention_id not in intervention_ids:
                        intervention_ids.append(intervention_id)
            result.append(
                USDMStudyElement(
                    id=self._id_manager.get_id(
                        USDMStudyElement.__name__, row.element_uid
                    ),
                    name=row.name,
                    description=row.description,
                    label=row.name,
                    transitionStartRule=(
                        USDMTransitionRule(
                            id=self._id_manager.get_id(
                                "TransitionRule", f"element-start:{row.element_uid}"
                            ),
                            name=f"{row.element_uid} start",
                            text=row.start_rule,
                        )
                        if getattr(row, "start_rule", None) is not None
                        else None
                    ),
                    transitionEndRule=(
                        USDMTransitionRule(
                            id=self._id_manager.get_id(
                                "TransitionRule", f"element-end:{row.element_uid}"
                            ),
                            name=f"{row.element_uid} end",
                            text=row.end_rule,
                        )
                        if getattr(row, "end_rule", None) is not None
                        else None
                    ),
                    studyInterventionIds=intervention_ids,
                    extensionAttributes=[
                        self._native_extension("studyElement", row.element_uid, row)
                    ],
                    instanceType="StudyElement",
                )
            )
        return result

    def _get_study_epochs(self, study: OSBStudy) -> list[USDMStudyEpoch]:
        rows = _stable_selection_order(
            _items(self._call(self._get_osb_study_epochs, study.uid)), "uid"
        )
        all_ordered = bool(rows) and all(
            getattr(row, "order", None) is not None for row in rows
        )
        labels = {row.uid: row.epoch_name for row in rows}
        for row in rows:
            witness = getattr(row, "terminology_source", None)
            if witness is not None:
                if (
                    witness.get("studyUid") != study.uid
                    or witness.get("studyValueVersion") != self._study_value_version
                    or witness.get("studyEpochUid") != row.uid
                    or (
                        self._study_as_of is not None
                        and witness.get("nativeStudyAsOf")
                        != native_json(self._study_as_of)
                    )
                ):
                    raise USDMMappingAuthorityRequired(
                        "USDM_EPOCH_TERM_SOURCE_SCOPE_MISMATCH"
                    )
                if witness.get("issues"):
                    self._context.unresolved(
                        "USDM_EPOCH_TERM_HISTORY_REQUIRED",
                        f"study-epochs/{row.uid}",
                        "StudyEpoch/name",
                        "An epoch term has no unique history at the exact selected standard date.",
                        "Resolve the selected catalogue/package and the indicated native term histories.",
                    )
                term = witness.get("terms", {}).get("epoch") or {}
                text = ((term.get("name") or {}).get("properties") or {}).get("name")
                if text != row.epoch_name:
                    raise USDMMappingAuthorityRequired(
                        "USDM_EPOCH_TERM_SOURCE_TEXT_MISMATCH"
                    )
            elif getattr(row.epoch_ctterm, "date_conflict", None) is True:
                labels[row.uid] = None
                self._context.unresolved(
                    "USDM_EPOCH_TERM_HISTORY_REQUIRED",
                    f"study-epochs/{row.uid}",
                    "StudyEpoch/name",
                    "The reader reported a conflicting epoch term date.",
                    "Resolve the exact epoch terminology history; a fallback label is not authoritative.",
                )
        return [
            self._build(
                USDMStudyEpoch,
                f"study-epochs/{row.uid}",
                id=self._id_manager.get_id(USDMStudyEpoch.__name__, row.uid),
                name=labels[row.uid],
                label=labels[row.uid],
                description=row.description,
                type=(
                    self.get_ct_package_term_as_usdm_code(
                        row.epoch_type_ctterm.term_uid
                    )
                    if row.epoch_type_ctterm is not None
                    else self.get_void_usdm_code()
                ),
                nextId=(
                    self._id_manager.get_id(
                        USDMStudyEpoch.__name__, rows[index + 1].uid
                    )
                    if all_ordered and index + 1 < len(rows)
                    else None
                ),
                previousId=(
                    self._id_manager.get_id(
                        USDMStudyEpoch.__name__, rows[index - 1].uid
                    )
                    if all_ordered and index > 0
                    else None
                ),
                extensionAttributes=[
                    self._native_extension("studyEpoch", row.uid, row)
                ],
            )
            for index, row in enumerate(rows)
        ]

    def _get_study_objectives(self, study: OSBStudy) -> list[USDMObjective]:
        endpoint_kwargs = (
            {"no_brackets": False}
            if _accepts_keyword(self._get_osb_study_endpoints, "no_brackets")
            else {}
        )
        endpoints = _stable_selection_order(
            _items(
                self._call(self._get_osb_study_endpoints, study.uid, **endpoint_kwargs)
            ),
            "study_endpoint_uid",
        )
        if self._get_osb_study_objectives is None:
            objectives, seen = [], set()
            for endpoint in endpoints:
                selection = getattr(endpoint, "study_objective", None)
                uid = getattr(selection, "study_objective_uid", None)
                if uid and uid not in seen:
                    seen.add(uid)
                    objectives.append(selection)
        else:
            objective_kwargs = (
                {"no_brackets": False}
                if _accepts_keyword(self._get_osb_study_objectives, "no_brackets")
                else {}
            )
            objectives = _stable_selection_order(
                _items(
                    self._call(
                        self._get_osb_study_objectives, study.uid, **objective_kwargs
                    )
                ),
                "study_objective_uid",
            )
        objective_uids = {
            getattr(selection, "study_objective_uid", None) for selection in objectives
        }
        endpoints_by_objective: dict[str, list[USDMEndpoint]] = {}
        for selection in endpoints:
            objective_selection = getattr(selection, "study_objective", None)
            endpoint = getattr(selection, "endpoint", None)
            selection_uid = getattr(objective_selection, "study_objective_uid", None)
            if not selection_uid or selection_uid not in objective_uids:
                self._context.unresolved(
                    "USDM_ENDPOINT_OBJECTIVE_UNRESOLVED",
                    f"study-endpoints/{selection.study_endpoint_uid}/study_objective",
                    "Objective/endpoints",
                    "The endpoint has no exact selected objective association.",
                    "Associate the native endpoint with a selected study objective before validation and release.",
                )
                continue
            endpoint_id = self._id_manager.get_id(
                USDMEndpoint.__name__, selection.study_endpoint_uid
            )
            text = getattr(endpoint, "name_plain", None)
            if text is None:
                text = getattr(endpoint, "name", None)
            template = getattr(selection, "template", None)
            display = (
                text
                or getattr(template, "name_plain", None)
                or getattr(template, "name", None)
                or selection.study_endpoint_uid
            )
            endpoints_by_objective.setdefault(selection_uid, []).append(
                self._build(
                    USDMEndpoint,
                    f"study-endpoints/{selection.study_endpoint_uid}/endpoint",
                    id=endpoint_id,
                    name=display,
                    description=getattr(endpoint, "name", None),
                    instanceType="Endpoint",
                    text=text,
                    label=getattr(endpoint, "name_plain", None),
                    level=(
                        self.get_ct_package_term_as_usdm_code(
                            selection.endpoint_level.term_uid
                        )
                        if getattr(selection, "endpoint_level", None) is not None
                        else self.get_void_usdm_code()
                    ),
                    extensionAttributes=self._get_endpoint_extensions(selection),
                )
            )
        result = []
        for selection in objectives:
            objective = getattr(selection, "objective", None)
            text = getattr(objective, "name_plain", None)
            if text is None:
                text = getattr(objective, "name", None)
            template = getattr(selection, "template", None)
            display = (
                text
                or getattr(template, "name_plain", None)
                or getattr(template, "name", None)
                or selection.study_objective_uid
            )
            objective_id = self._id_manager.get_id(
                USDMObjective.__name__, selection.study_objective_uid
            )
            result.append(
                self._build(
                    USDMObjective,
                    f"study-objectives/{selection.study_objective_uid}/objective",
                    id=objective_id,
                    name=display,
                    instanceType="Objective",
                    label=getattr(objective, "name_plain", None),
                    text=text,
                    description=getattr(objective, "name", None),
                    level=(
                        self.get_ct_package_term_as_usdm_code(
                            selection.objective_level.term_uid
                        )
                        if getattr(selection, "objective_level", None) is not None
                        else self.get_void_usdm_code()
                    ),
                    endpoints=endpoints_by_objective.get(
                        selection.study_objective_uid, []
                    ),
                    extensionAttributes=self._selection_scope_extensions(
                        "studyObjective",
                        str(selection.study_objective_uid),
                        selection,
                        "Objective",
                    ),
                )
            )
        return result

    def _get_endpoint_extensions(self, selection: Any) -> list[USDMExtensionAttribute]:
        selection_uid = str(getattr(selection, "study_endpoint_uid", None) or "")
        extensions = self._selection_scope_extensions(
            "studyEndpoint", selection_uid, selection, "Endpoint"
        )
        sublevel = getattr(selection, "endpoint_sublevel", None)
        if sublevel is not None:
            extensions.append(
                self._extension_attribute(
                    "endpoint-sublevel",
                    source_key=selection_uid,
                    valueCode=self._source_code(sublevel),
                )
            )

        timeframe = getattr(selection, "timeframe", None)
        if timeframe is not None:
            timeframe_uid = str(getattr(timeframe, "uid", None) or "")
            children = []
            if timeframe_uid:
                children.append(
                    self._extension_attribute(
                        "source-uid",
                        source_key=f"timeframe:{timeframe_uid}",
                        valueId=timeframe_uid,
                    )
                )
            timeframe_version = getattr(timeframe, "version", None)
            if timeframe_version is not None:
                children.append(
                    self._extension_attribute(
                        "source-version",
                        source_key=f"timeframe:{timeframe_uid}",
                        valueString=str(timeframe_version),
                    )
                )
            extensions.append(
                self._extension_attribute(
                    "endpoint-timeframe",
                    source_key=selection_uid,
                    valueString=str(
                        getattr(timeframe, "name_plain", None)
                        or getattr(timeframe, "name", None)
                        or ""
                    ),
                    extension_attributes=children,
                )
            )

        endpoint_units = getattr(selection, "endpoint_units", None)
        units = list(getattr(endpoint_units, "units", None) or [])
        if units or getattr(endpoint_units, "separator", None) is not None:
            children = []
            for index, unit in enumerate(units):
                unit_uid = str(getattr(unit, "uid", None) or "")
                unit_children = []
                if getattr(unit, "name", None):
                    unit_children.append(
                        self._extension_attribute(
                            "unit-label",
                            source_key=f"{selection_uid}:{unit_uid}:{index}",
                            valueString=str(unit.name),
                        )
                    )
                children.append(
                    self._extension_attribute(
                        "endpoint-unit",
                        source_key=f"{selection_uid}:{unit_uid}:{index}",
                        valueId=unit_uid,
                        extension_attributes=unit_children,
                    )
                )
            separator = getattr(endpoint_units, "separator", None)
            if separator is not None:
                children.append(
                    self._extension_attribute(
                        "unit-separator",
                        source_key=selection_uid,
                        valueString=str(separator),
                    )
                )
            extensions.append(
                self._extension_attribute(
                    "endpoint-units",
                    source_key=selection_uid,
                    extension_attributes=children,
                )
            )

        disposition = getattr(selection, "collection_disposition", None)
        if disposition is not None:
            extensions.append(
                self._extension_attribute(
                    "endpoint-collection-disposition",
                    source_key=selection_uid,
                    valueString=str(disposition),
                )
            )
        return extensions

    def _get_study_schedule_timelines(self, study: OSBStudy):
        from clinical_mdr_api.services.ddf.usdm_native_mapping import NativeStudyMapping

        return NativeStudyMapping(self).timelines(study)

    def _get_study_encounters(self, study: OSBStudy) -> list[USDMEncounter]:
        visits = _stable_selection_order(
            _items(self._call(self._get_osb_study_visits, study.uid)), "uid"
        )
        return [
            USDMEncounter(
                id=self._id_manager.get_id(USDMEncounter.__name__, visit.uid),
                name=visit.visit_short_name,
                label=visit.visit_name,
                description=visit.description,
                type=(
                    self.get_ct_package_term_as_usdm_code(visit.visit_type.term_uid)
                    if visit.visit_type is not None
                    else self.get_void_usdm_code()
                ),
                transitionStartRule=(
                    USDMTransitionRule(
                        id=self._id_manager.get_id(
                            USDMTransitionRule.__name__, f"start:{visit.uid}"
                        ),
                        name="Transition Start Rule",
                        text=visit.start_rule,
                    )
                    if visit.start_rule is not None
                    else None
                ),
                transitionEndRule=(
                    USDMTransitionRule(
                        id=self._id_manager.get_id(
                            USDMTransitionRule.__name__, f"end:{visit.uid}"
                        ),
                        name="Transition End Rule",
                        text=visit.end_rule,
                    )
                    if visit.end_rule is not None
                    else None
                ),
                contactModes=(
                    [
                        self.get_ct_package_term_as_usdm_code(
                            visit.visit_contact_mode.term_uid
                        )
                    ]
                    if visit.visit_contact_mode is not None
                    else []
                ),
                nextId=(
                    self._id_manager.get_id(
                        USDMEncounter.__name__, visits[index + 1].uid
                    )
                    if index + 1 < len(visits)
                    else None
                ),
                previousId=(
                    self._id_manager.get_id(
                        USDMEncounter.__name__, visits[index - 1].uid
                    )
                    if index > 0
                    else None
                ),
            )
            for index, visit in enumerate(visits)
        ]

    def _get_study_identifiers_and_organizations(self, study: OSBStudy):
        identification = getattr(
            study.current_metadata, "identification_metadata", None
        )
        registry = getattr(identification, "registry_identifiers", None)
        identifiers, organizations = [], []
        for field_name, config in self.REGISTRY_ORGANIZATIONS.items():
            org_name, term_uid, scheme, org_type, fallback = config
            value = getattr(registry, field_name, None)
            if not value:
                continue
            organization_id = self._id_manager.get_id(
                USDMOrganization.__name__, field_name
            )
            organizations.append(
                USDMOrganization(
                    id=organization_id,
                    name=org_name,
                    label=(
                        self._registid_labels.get(term_uid, fallback)
                        if term_uid
                        else fallback
                    ),
                    type=self.get_ct_package_term_as_usdm_code(org_type),
                    identifierScheme=scheme,
                    identifier=org_name,
                    instanceType="Organization",
                )
            )
            identifiers.append(
                USDMStudyIdentifier(
                    id=self._id_manager.get_id(
                        USDMStudyIdentifier.__name__, field_name
                    ),
                    text=value,
                    scopeId=organization_id,
                    instanceType="StudyIdentifier",
                )
            )
        return identifiers, organizations

    def _get_study_indications(self, study: OSBStudy) -> list[USDMIndication]:
        population = getattr(study.current_metadata, "study_population", None)
        if population is None:
            return []
        rare = getattr(population, "rare_disease_indicator", None)
        result = []
        for item in (
            getattr(population, "disease_condition_or_indication_codes", []) or []
        ):
            name = getattr(item, "name", None)
            if not name:
                continue
            term_uid = getattr(item, "term_uid", None)
            code = self.get_dictionary_term_as_usdm_code(term_uid)
            extensions = []
            if rare is None:
                children = []
                null_value = getattr(
                    population, "rare_disease_indicator_null_value_code", None
                )
                if null_value is not None:
                    children.append(
                        self._extension_attribute(
                            "null-flavor",
                            source_key=f"rare-disease:{term_uid}",
                            valueCode=self._source_code(null_value),
                        )
                    )
                extensions.append(
                    self._extension_attribute(
                        "rare-disease-indicator-unresolved",
                        source_key=str(term_uid or name),
                        valueBoolean=True,
                        extension_attributes=children,
                    )
                )
            result.append(
                self._build(
                    USDMIndication,
                    f"current_metadata.study_population/indication/{term_uid}",
                    id=self._id_manager.get_id(
                        USDMIndication.__name__, term_uid or name
                    ),
                    name=name,
                    label=name,
                    codes=[code] if code.code else [],
                    isRareDisease=rare,
                    extensionAttributes=extensions,
                    instanceType="Indication",
                )
            )
        return result

    def _get_study_interventions(self, study: OSBStudy) -> list[USDMStudyIntervention]:
        metadata = getattr(study.current_metadata, "study_intervention", None)
        type_code = getattr(metadata, "intervention_type_code", None)
        result = []
        for selection in self._study_compounds:
            name = self._study_compound_name(selection) or selection.study_compound_uid
            role = getattr(selection, "type_of_treatment", None)
            compound = getattr(selection, "compound", None)
            alias = getattr(selection, "compound_alias", None)
            result.append(
                USDMStudyIntervention(
                    id=self._id_manager.get_id(
                        USDMStudyIntervention.__name__, selection.study_compound_uid
                    ),
                    name=name,
                    label=name,
                    description=(
                        getattr(compound, "definition", None)
                        or getattr(alias, "definition", None)
                    ),
                    codes=self._study_compound_codes(selection),
                    administrations=self._study_compound_administrations(selection),
                    role=(
                        self.get_ct_package_term_as_usdm_code(role.term_uid)
                        if role is not None
                        else self.get_void_usdm_code()
                    ),
                    type=(
                        self.get_ct_package_term_as_usdm_code(type_code.term_uid)
                        if type_code is not None
                        else self.get_void_usdm_code()
                    ),
                    extensionAttributes=self._study_compound_extensions(selection),
                    instanceType="StudyIntervention",
                )
            )
        return result

    @staticmethod
    def _study_compound_name(selection: Any) -> str:
        for attribute in ("medicinal_product", "compound_alias", "compound"):
            name = getattr(getattr(selection, attribute, None), "name", None)
            if name:
                return str(name)
        return ""

    def _study_compound_codes(self, selection: Any) -> list[USDMCode]:
        codes = []
        seen = set()
        for source in (
            getattr(selection, "medicinal_product", None),
            getattr(selection, "compound", None),
        ):
            external_id = getattr(source, "external_id", None)
            if source is None or not external_id:
                continue
            identity = (
                str(external_id),
                str(getattr(source, "library_name", None) or ""),
                str(getattr(source, "version", None) or ""),
            )
            if identity in seen:
                continue
            seen.add(identity)
            codes.append(
                USDMCode(
                    id=self._id_manager.get_id(USDMCode.__name__, "|".join(identity)),
                    code=identity[0],
                    codeSystem=identity[1],
                    codeSystemVersion=identity[2],
                    decode=str(getattr(source, "name", None) or ""),
                    instanceType="Code",
                )
            )
        return codes

    def _study_compound_administrations(
        self, selection: Any
    ) -> list[USDMAdministration]:
        """Project native OSB compound dosing without inventing missing semantics.

        OSB stores a compound/element/dose relationship and, since
        OpenStudyBuilder 2.10, the frequency of each dosing; since 2.11 the dose
        value and frequency may be study-level free text, which the label
        carries. It does not currently store a normalized route or an
        administration duration. Those fields remain absent (and the existing
        governed extensions remain intact) rather than being guessed.
        """
        selection_uid = str(getattr(selection, "study_compound_uid", None) or "")
        administrations = []
        for ordinal, dosing in enumerate(self._study_compound_dosings, start=1):
            dosing_compound = getattr(dosing, "study_compound", None)
            if getattr(dosing_compound, "study_compound_uid", None) != selection_uid:
                continue
            dosing_uid = str(
                getattr(dosing, "study_compound_dosing_uid", None)
                or f"{selection_uid}:dosing:{ordinal}"
            )
            element = getattr(dosing, "study_element", None)
            element_uid = str(getattr(element, "element_uid", None) or "")
            element_name = str(
                getattr(element, "name", None) or element_uid or "unspecified element"
            )
            duration_extensions = []
            if element_uid:
                duration_extensions.append(
                    self._extension_attribute(
                        "study-element-uid",
                        source_key=f"administration-duration:{dosing_uid}",
                        valueId=element_uid,
                    )
                )
            duration = self._build(
                USDMDuration,
                f"study-compound-dosings/{dosing_uid}/duration",
                id=self._id_manager.get_id(
                    USDMDuration.__name__, f"administration-duration:{dosing_uid}"
                ),
                extensionAttributes=duration_extensions,
                instanceType="Duration",
            )
            administration_extensions = [
                self._extension_attribute(
                    "study-compound-dosing-uid",
                    source_key=dosing_uid,
                    valueId=dosing_uid,
                )
            ]
            if element_uid:
                administration_extensions.append(
                    self._extension_attribute(
                        "study-element-uid",
                        source_key=dosing_uid,
                        valueId=element_uid,
                    )
                )
            administrations.append(
                USDMAdministration(
                    id=self._id_manager.get_id(USDMAdministration.__name__, dosing_uid),
                    name=f"{self._study_compound_name(selection)} administration",
                    label=self._dosing_label(dosing, selection),
                    description=f"Native OSB compound dosing for {element_name}.",
                    duration=duration,
                    dose=self._native_dose_quantity(
                        getattr(dosing, "dose_value", None),
                        dosing_uid,
                        native_bindings=getattr(dosing, "native_library_bindings", []),
                    ),
                    frequency=self._dosing_frequency(dosing, selection, dosing_uid),
                    extensionAttributes=administration_extensions,
                    instanceType="Administration",
                )
            )
        return administrations

    @staticmethod
    def _dosing_frequency_term(dosing: Any, selection: Any) -> Any:
        """The dosing's frequency term; a pre-2.10 reading carries it on the compound."""
        return getattr(dosing, "dose_frequency", None) or getattr(
            selection, "dose_frequency", None
        )

    def _dosing_label(self, dosing: Any, selection: Any) -> str | None:
        """Render the dosing as text so that free-text dosing survives export.

        Since OpenStudyBuilder 2.11 a dosing may state its dose value and its
        frequency as study-level free text instead of a library value or term.
        The Administration label is the only USDM field that carries non-code
        text. The coded dose and frequency remain the structured form and are
        never derived from this label.

        A 2.11 dosing already carries the rendered text in ``dose_value_label``
        and ``dose_frequency_label`` (``StudyCompoundDosing.derive_dose_labels``),
        and the label reuses it, so that the definition document and the
        retained native dosing record state the dose the same way. Only a reader
        without those fields, such as a pre-2.11 record, is rendered here: a
        library value or term from its native value and free text as stated.
        """
        dose_text = _as_label_fragment(getattr(dosing, "dose_value_label", None))
        if not dose_text:
            dose_value = getattr(dosing, "dose_value", None)
            magnitude = getattr(dose_value, "value", None)
            if dose_value is not None and magnitude is not None:
                unit_label = getattr(dose_value, "unit_label", None) or ""
                dose_text = _as_label_fragment(f"{magnitude} {unit_label}")
            else:
                dose_text = _as_label_fragment(
                    getattr(dosing, "free_text_dose_value", None)
                )
        frequency_text = _as_label_fragment(
            getattr(dosing, "dose_frequency_label", None)
        )
        if not frequency_text:
            term = self._dosing_frequency_term(dosing, selection)
            if term is not None:
                frequency_text = _as_label_fragment(getattr(term, "term_name", None))
            else:
                frequency_text = _as_label_fragment(
                    getattr(dosing, "free_text_dose_frequency", None)
                )
        return " ".join(part for part in (dose_text, frequency_text) if part) or None

    def _dosing_frequency(
        self, dosing: Any, selection: Any, dosing_uid: str
    ) -> USDMAliasCode | None:
        """The dosing's coded frequency, when the selected CT package resolves it."""
        term = self._dosing_frequency_term(dosing, selection)
        code = (
            self.get_ct_package_term_as_usdm_code(getattr(term, "term_uid", None))
            if term is not None
            else None
        )
        if code is None or not code.code:
            return None
        return USDMAliasCode(
            id=self._id_manager.get_id(
                USDMAliasCode.__name__, f"dosing-frequency:{dosing_uid}"
            ),
            standardCode=code,
            instanceType="AliasCode",
        )

    def _native_dose_quantity(
        self, value: Any, dosing_uid: str, *, native_bindings=()
    ) -> USDMQuantity | None:
        magnitude = getattr(value, "value", None)
        if magnitude is None:
            return None
        unit_uid = str(getattr(value, "unit_definition_uid", None) or "")
        unit_label = str(getattr(value, "unit_label", None) or "")
        unit = None
        if unit_uid or unit_label:
            code_identity = unit_uid or unit_label
            unit_code = USDMCode(
                id=self._id_manager.get_id(
                    USDMCode.__name__, f"osb-unit:{code_identity}"
                ),
                code=unit_uid,
                codeSystem="OpenStudyBuilder unit definition",
                codeSystemVersion=self._native_unit_version(value, native_bindings)
                or "",
                decode=unit_label,
                instanceType="Code",
            )
            unit = USDMAliasCode(
                id=self._id_manager.get_id(
                    USDMAliasCode.__name__, f"osb-unit:{code_identity}"
                ),
                standardCode=unit_code,
                instanceType="AliasCode",
            )
        return USDMQuantity(
            id=self._id_manager.get_id(
                USDMQuantity.__name__, f"compound-dose:{dosing_uid}"
            ),
            value=float(magnitude),
            unit=unit,
            instanceType="Quantity",
        )

    def _native_unit_version(self, value, bindings):
        uid = getattr(value, "unit_definition_uid", None)
        versions = {
            binding.get("version")
            for binding in bindings
            if binding.get("kind") == "unitDefinition" and binding.get("uid") == uid
        }
        if len(versions) > 1:
            self._context.unresolved(
                "USDM_UNIT_SOURCE_VERSION_AMBIGUOUS",
                f"unit-definitions/{uid}",
                "Quantity/unit",
                "The native quantity has more than one unit-definition version.",
                "Resolve the exact unit version in this selected source scope.",
            )
            return None
        return next(iter(versions)) if versions else None

    def _study_compound_extensions(
        self, selection: Any
    ) -> list[USDMExtensionAttribute]:
        selection_uid = str(getattr(selection, "study_compound_uid", None) or "")
        extensions = [
            self._extension_attribute(
                "study-compound-uid", source_key=selection_uid, valueId=selection_uid
            )
        ]
        for attribute, extension_name in (
            ("compound", "compound-source"),
            ("compound_alias", "compound-alias-source"),
            ("medicinal_product", "medicinal-product-source"),
        ):
            source = getattr(selection, attribute, None)
            source_uid = getattr(source, "uid", None)
            if source_uid:
                extensions.append(
                    self._extension_attribute(
                        extension_name,
                        source_key=selection_uid,
                        valueId=str(source_uid),
                    )
                )
        for attribute, extension_name in (
            ("dose_frequency", "dose-frequency"),
            ("dispenser", "dispenser"),
            ("dispensed_in", "dispensed-in"),
            ("delivery_device", "delivery-device"),
        ):
            value = getattr(selection, attribute, None)
            if value is not None:
                extensions.append(
                    self._extension_attribute(
                        extension_name,
                        source_key=selection_uid,
                        valueCode=self._source_code(value),
                    )
                )
        other_info = getattr(selection, "other_info", None)
        if other_info:
            extensions.append(
                self._extension_attribute(
                    "study-compound-other-information",
                    source_key=selection_uid,
                    valueString=str(other_info),
                )
            )

        for dosing in self._study_compound_dosings:
            dosing_compound = getattr(dosing, "study_compound", None)
            if getattr(dosing_compound, "study_compound_uid", None) != selection_uid:
                continue
            dosing_uid = str(getattr(dosing, "study_compound_dosing_uid", None) or "")
            children = []
            if dosing_uid:
                children.append(
                    self._extension_attribute(
                        "source-uid",
                        source_key=f"dosing:{dosing_uid}",
                        valueId=dosing_uid,
                    )
                )
            element_uid = getattr(
                getattr(dosing, "study_element", None), "element_uid", None
            )
            if element_uid:
                children.append(
                    self._extension_attribute(
                        "study-element-uid",
                        source_key=f"dosing:{dosing_uid}",
                        valueId=str(element_uid),
                    )
                )
            quantity = self._source_quantity(
                getattr(dosing, "dose_value", None),
                unit_version=self._native_unit_version(
                    getattr(dosing, "dose_value", None),
                    getattr(dosing, "native_library_bindings", []),
                ),
            )
            if quantity is not None:
                children.append(
                    self._extension_attribute(
                        "dose-quantity",
                        source_key=f"dosing:{dosing_uid}",
                        valueQuantity=quantity,
                    )
                )
            extensions.append(
                self._extension_attribute(
                    "compound-dosing",
                    source_key=dosing_uid or selection_uid,
                    extension_attributes=children,
                )
            )
        return extensions

    def _get_study_characteristics(self, study: OSBStudy) -> list[USDMCode]:
        metadata = getattr(study.current_metadata, "study_intervention", None)
        high = getattr(study.current_metadata, "high_level_study_design", None)
        return [
            self.get_ct_package_term_as_usdm_code(code)
            for record, field, code in (
                (metadata, "is_trial_randomised", "C46079"),
                (high, "is_adaptive_design", "C98704"),
                (high, "is_extension_trial", "C207613"),
            )
            if getattr(record, field, None) is True
        ]

    def _get_study_design_extensions(
        self, study: OSBStudy
    ) -> list[USDMExtensionAttribute]:
        metadata = getattr(study.current_metadata, "study_intervention", None)
        if metadata is None:
            return []
        extensions = []
        for field, extension_name in (
            ("is_trial_randomised", "trial-randomised"),
            ("add_on_to_existing_treatments", "add-on-to-existing-treatments"),
        ):
            value = getattr(metadata, field, None)
            if value is not None:
                extensions.append(
                    self._extension_attribute(
                        extension_name, source_key=field, valueBoolean=bool(value)
                    )
                )
        # Control types apply to the study design. They are not compound codes.
        for term in getattr(metadata, "control_type_codes", None) or []:
            extensions.append(
                self._extension_attribute(
                    "control-type",
                    source_key=term.term_uid,
                    valueCode=self._source_code(term),
                )
            )
        stratification = getattr(metadata, "stratification_factor", None)
        if stratification:
            extensions.append(
                self._extension_attribute(
                    "stratification-factor",
                    source_key="study-design",
                    valueString=str(stratification),
                )
            )
        planned_length = self._source_quantity(
            getattr(metadata, "planned_study_length", None)
        )
        if planned_length is not None:
            extensions.append(
                self._extension_attribute(
                    "planned-study-length",
                    source_key="study-design",
                    valueQuantity=planned_length,
                )
            )
        for selection in self._study_compounds:
            if self._study_compound_name(selection):
                continue
            reason = getattr(selection, "reason_for_missing_null_value", None)
            if reason is not None:
                selection_uid = str(
                    getattr(selection, "study_compound_uid", None) or ""
                )
                extensions.append(
                    self._extension_attribute(
                        "compound-selection-null-flavor",
                        source_key=selection_uid,
                        valueCode=self._source_code(reason),
                    )
                )
        return extensions

    def _get_study_population(self, study: OSBStudy) -> USDMStudyDesignPopulation:
        population = study.current_metadata.study_population
        sex_term = getattr(population, "sex_of_participants_code", None)
        sex_uid = extract_c_code_from_simple_term(getattr(sex_term, "term_uid", None))
        sex_codes_by_uid: dict[str | None, tuple[str, ...]] = {
            DDF_STUDY_POPULATION_SEX_BOTH: (
                DDF_STUDY_POPULATION_SEX_FEMALE,
                DDF_STUDY_POPULATION_SEX_MALE,
            ),
            DDF_STUDY_POPULATION_SEX_FEMALE: (DDF_STUDY_POPULATION_SEX_FEMALE,),
            DDF_STUDY_POPULATION_SEX_MALE: (DDF_STUDY_POPULATION_SEX_MALE,),
        }
        sex_codes = sex_codes_by_uid.get(sex_uid, ())
        planned_sex = [
            self.get_ct_package_term_as_usdm_code(code) for code in sex_codes
        ]
        if sex_term is not None and not sex_codes:
            self._context.unresolved(
                "USDM_PLANNED_SEX_CODE_UNRESOLVED",
                "current_metadata.study_population.sex_of_participants_code",
                "StudyDesignPopulation/plannedSex",
                "The native code is not an explicit male, female or both concept.",
                "Select a governed Sex of Participants concept; display labels do not authorize a mapping.",
            )
        minimum = getattr(population, "planned_minimum_age_of_subjects", None)
        maximum = getattr(population, "planned_maximum_age_of_subjects", None)
        planned_age = None
        if minimum is not None or maximum is not None:
            planned_age = self._build(
                USDMRange,
                "current_metadata.study_population.planned_age",
                id=self._id_manager.get_id(USDMRange.__name__),
                minValue=(
                    self._duration_quantity(
                        minimum,
                        "current_metadata.study_population.planned_minimum_age_of_subjects",
                    )
                    if minimum is not None
                    else None
                ),
                maxValue=(
                    self._duration_quantity(
                        maximum,
                        "current_metadata.study_population.planned_maximum_age_of_subjects",
                    )
                    if maximum is not None
                    else None
                ),
                instanceType="Range",
            )
        enrollment = getattr(population, "number_of_expected_subjects", None)
        planned_enrollment = (
            USDMQuantity(
                id=self._id_manager.get_id(USDMQuantity.__name__),
                value=enrollment,
                # DDF00234: planned participant counts have no unit.
                instanceType="Quantity",
            )
            if enrollment is not None
            else None
        )
        return self._build(
            USDMStudyDesignPopulation,
            "current_metadata.study_population.healthy_subject_indicator",
            id=self._id_manager.get_id(USDMStudyDesignPopulation.__name__),
            name="Study Design Population",
            plannedSex=planned_sex,
            plannedEnrollmentNumber=planned_enrollment,
            plannedAge=planned_age,
            includesHealthySubjects=getattr(
                population, "healthy_subject_indicator", None
            ),
            extensionAttributes=self._get_population_extensions(population),
        )

    def _get_population_extensions(
        self, population: Any
    ) -> list[USDMExtensionAttribute]:
        extensions = []
        healthy = getattr(population, "healthy_subject_indicator", None)
        if healthy is None:
            children = []
            null_value = getattr(
                population, "healthy_subject_indicator_null_value_code", None
            )
            if null_value is not None:
                children.append(
                    self._extension_attribute(
                        "null-flavor",
                        source_key="healthy-subject-indicator",
                        valueCode=self._source_code(null_value),
                    )
                )
            extensions.append(
                self._extension_attribute(
                    "healthy-subject-indicator-unresolved",
                    source_key="study-population",
                    valueBoolean=True,
                    extension_attributes=children,
                )
            )

        for field, extension_name in (
            ("rare_disease_indicator", "rare-disease-indicator"),
            ("pediatric_study_indicator", "pediatric-study-indicator"),
            (
                "pediatric_postmarket_study_indicator",
                "pediatric-postmarket-study-indicator",
            ),
            (
                "pediatric_investigation_plan_indicator",
                "pediatric-investigation-plan-indicator",
            ),
        ):
            value = getattr(population, field, None)
            if value is not None:
                extensions.append(
                    self._extension_attribute(
                        extension_name, source_key=field, valueBoolean=bool(value)
                    )
                )

        relapse = getattr(population, "relapse_criteria", None)
        if relapse:
            extensions.append(
                self._extension_attribute(
                    "relapse-criteria",
                    source_key="study-population",
                    valueString=str(relapse),
                )
            )
        for field, extension_name in (
            ("planned_minimum_age_of_subjects", "planned-minimum-age"),
            ("planned_maximum_age_of_subjects", "planned-maximum-age"),
            ("stable_disease_minimum_duration", "stable-disease-minimum-duration"),
        ):
            quantity = self._source_quantity(getattr(population, field, None))
            if quantity is not None:
                extensions.append(
                    self._extension_attribute(
                        extension_name, source_key=field, valueQuantity=quantity
                    )
                )

        sex = getattr(population, "sex_of_participants_code", None)
        if sex is not None:
            extensions.append(
                self._extension_attribute(
                    "planned-sex-source",
                    source_key="study-population",
                    valueCode=self._source_code(sex),
                )
            )
        diagnosis_groups = getattr(population, "diagnosis_group_codes", None) or []
        if diagnosis_groups:
            children = [
                self._extension_attribute(
                    "diagnosis-group",
                    source_key=str(getattr(item, "term_uid", None) or index),
                    valueCode=self._source_code(item),
                )
                for index, item in enumerate(diagnosis_groups)
            ]
            extensions.append(
                self._extension_attribute(
                    "diagnosis-groups",
                    source_key="study-population",
                    extension_attributes=children,
                )
            )

        for field in (
            "therapeutic_area",
            "disease_condition_or_indication",
            "diagnosis_group",
            "sex_of_participants",
            "rare_disease_indicator",
            "planned_minimum_age_of_subjects",
            "planned_maximum_age_of_subjects",
            "stable_disease_minimum_duration",
            "pediatric_study_indicator",
            "pediatric_postmarket_study_indicator",
            "pediatric_investigation_plan_indicator",
            "relapse_criteria",
            "number_of_expected_subjects",
        ):
            null_value = getattr(population, f"{field}_null_value_code", None)
            if null_value is not None:
                extensions.append(
                    self._extension_attribute(
                        f"{field.replace('_', '-')}-null-flavor",
                        source_key="study-population",
                        valueCode=self._source_code(null_value),
                    )
                )
        return extensions

    def _duration_quantity(
        self, duration, source_path="native-duration"
    ) -> USDMQuantity:
        unit_name = getattr(getattr(duration, "duration_unit_code", None), "name", None)
        return self._build(
            USDMQuantity,
            source_path,
            id=self._id_manager.get_id(USDMQuantity.__name__),
            value=duration.duration_value,
            unit=USDMAliasCode(
                id=self._id_manager.get_id(USDMAliasCode.__name__),
                standardCode=(
                    self.get_ddf_study_population_duration_unit_from_name_as_code(
                        unit_name
                    )
                    if unit_name
                    else self.get_void_usdm_code()
                ),
                instanceType="AliasCode",
            ),
            instanceType="Quantity",
        )

    def _get_study_definition_document(
        self, study: OSBStudy
    ) -> USDMStudyDefinitionDocument | None:
        from clinical_mdr_api.services.ddf.usdm_native_mapping import NativeStudyMapping

        return NativeStudyMapping(self).protocol_document(study)

    def _get_study_description(self, study: OSBStudy):
        return getattr(
            getattr(study.current_metadata, "study_description", None),
            "study_title",
            None,
        )

    def _get_study_label(self, study: OSBStudy):
        return getattr(
            getattr(study.current_metadata, "study_description", None),
            "study_short_title",
            None,
        )

    def _get_study_name(self, study: OSBStudy):
        identification = getattr(
            study.current_metadata, "identification_metadata", None
        )
        name = getattr(identification, "study_id", None) or getattr(
            identification, "study_acronym", None
        )
        if not isinstance(name, str) or not name.strip():
            self._context.unresolved(
                "USDM_STUDY_NAME_AUTHORITY_REQUIRED",
                "current_metadata.identification_metadata.study_id",
                "Study/name",
                "The native study has no identifier or acronym.",
                "Supply the native study identifier or acronym.",
            )
            return None
        return name

    def _get_study_title(self, study: OSBStudy):
        return self._get_study_description(study)

    def _get_study_phase(self, study: OSBStudy) -> USDMAliasCode | None:
        design = getattr(study.current_metadata, "high_level_study_design", None)
        phase = getattr(design, "trial_phase_code", None)
        if phase is None:
            return None
        return USDMAliasCode(
            id=self._id_manager.get_id(USDMAliasCode.__name__),
            standardCode=self.get_ct_package_term_as_usdm_code(
                extract_c_code_from_simple_term(phase.term_uid)
            ),
            instanceType="AliasCode",
        )

    def _get_study_type(self, study: OSBStudy) -> USDMCode | None:
        design = getattr(study.current_metadata, "high_level_study_design", None)
        study_type = getattr(design, "study_type_code", None)
        if study_type is None:
            return None
        return self.get_ct_package_term_as_usdm_code(
            extract_c_code_from_simple_term(study_type.term_uid)
        )

    def _get_study_version(self, study: OSBStudy) -> str | None:
        version = getattr(study.current_metadata, "version_metadata", None)
        # Snapshot identity is independent of lifecycle status. Keep the exact
        # native number; DRAFT/LOCKED remains in the retained source metadata.
        number = getattr(version, "version_number", None)
        return str(number) if number is not None else None

    def _get_therapeutic_areas(self, study: OSBStudy) -> list[USDMCode]:
        population = getattr(study.current_metadata, "study_population", None)
        return [
            self.get_dictionary_term_as_usdm_code(term.term_uid)
            for term in (getattr(population, "therapeutic_area_codes", None) or [])
        ]

    REGISTRY_ORGANIZATIONS: ClassVar[
        dict[str, tuple[str, str | None, str, str, str]]
    ] = {
        "ct_gov_id": (
            "CT-GOV",
            "CTTerm_000212",
            "USGOV",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "ClinicalTrials.gov ID",
        ),
        "eudract_id": (
            "EUDRACT",
            "CTTerm_000215",
            "EU",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "EUDRACT ID",
        ),
        "eu_trial_number": (
            "EU-CT",
            "CTTerm_000218",
            "EU",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "EU Trial Number",
        ),
        "universal_trial_number_utn": (
            "WHO-UTN",
            "CTTerm_000214",
            "UTN",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "Universal Trial Number (UTN)",
        ),
        "japanese_trial_registry_id_japic": (
            "JAPIC",
            "CTTerm_000213",
            "JAPIC",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "Japanese Trial Registry ID (JAPIC)",
        ),
        "japanese_trial_registry_number_jrct": (
            "JRCT",
            "CTTerm_000221",
            "JRCT",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "Japanese Trial Registry Number (jRCT)",
        ),
        "investigational_new_drug_application_number_ind": (
            "FDA-IND",
            "CTTerm_000217",
            "USGOV",
            DDF_ORGANIZATION_TYPE_REGULATORY_AGENCY,
            "Investigational New Drug Application (IND) Number",
        ),
        "investigational_device_exemption_ide_number": (
            "FDA-IDE",
            "CTTerm_000224",
            "USGOV",
            DDF_ORGANIZATION_TYPE_REGULATORY_AGENCY,
            "Investigational Device Exemption (IDE) Number",
        ),
        "civ_id_sin_number": (
            "CIV-SIN",
            "CTTerm_000216",
            "EU",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "CIV-ID/SIN Number",
        ),
        "national_clinical_trial_number": (
            "NCT-REG",
            "CTTerm_000220",
            "NATIONAL",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "National Clinical Trial Number",
        ),
        "national_medical_products_administration_nmpa_number": (
            "NMPA",
            "CTTerm_000222",
            "NMPA",
            DDF_ORGANIZATION_TYPE_REGULATORY_AGENCY,
            "National Medical Products Administration (NMPA) Number",
        ),
        "eudamed_srn_number": (
            "EUDAMED",
            "CTTerm_000223",
            "EU",
            DDF_ORGANIZATION_TYPE_REGULATORY_AGENCY,
            "EUDAMED SRN Number",
        ),
        "eu_pas_number": (
            "EU-PAS",
            None,
            "EU",
            DDF_ORGANIZATION_TYPE_STUDY_REGISTRY,
            "EU PAS Register",
        ),
    }

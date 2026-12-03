from typing import Annotated

from fastapi import Body, Depends, HTTPException, Query

from clinical_mdr_api.models.study_selections.study_selection import (
    StudyActivitySchedule,
    StudyActivityScheduleBatchInput,
    StudyActivityScheduleBatchOutput,
    StudyActivityScheduleCreateInput,
    StudyActivityScheduleHistory,
)
from clinical_mdr_api.routers import _generic_descriptions, study_router as router
from clinical_mdr_api.routers.studies import utils
from clinical_mdr_api.services.studies.study_activity_schedule import (
    StudyActivityScheduleService,
)
from clinical_mdr_api.services.studies.study_visibility import assert_study_uid_visible
from clinical_mdr_api.services.studies.working_schedule_links import (
    DraftPlacementsPage,
    DraftVisitEpoch,
)
from clinical_mdr_api.services.studies.working_source_projection import (
    ChunkRef,
    ChunkWrite,
    Digest,
    NativeProjectionStore,
    ProjectionPage,
    ProjectionWrite,
    Scope,
    Text,
    WorkingProjection,
)
from common.auth import rbac
from common.auth.dependencies import security
from common.auth.user import auth
from common.models.error import ErrorResponse


def working_projection() -> WorkingProjection:
    return WorkingProjection(NativeProjectionStore())


@router.get(
    "/studies/{study_uid}/working-source-schedule",
    dependencies=[security, rbac.STUDY_READ],
    response_model=ProjectionPage,
    response_model_exclude_unset=True,
    summary="Read cited visits and assessments from a working source edition",
)
def get_working_source_schedule(
    study_uid: Annotated[str, utils.studyUID],
    service: Annotated[WorkingProjection, Depends(working_projection)],
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=0, le=250)] = 50,
    generation: Annotated[int | None, Query(ge=0)] = None,
):
    assert_study_uid_visible(study_uid)
    return service.read(study_uid, offset, limit, generation, schedule_only=True)


@router.get(
    "/studies/{study_uid}/working-source-schedule/placements",
    dependencies=[security, rbac.STUDY_READ],
    response_model=DraftPlacementsPage,
    response_model_exclude_unset=True,
    summary="Traverse cited draft visits and activities in a working source edition",
)
def get_working_schedule_placements(
    study_uid: Annotated[str, utils.studyUID],
    service: Annotated[WorkingProjection, Depends(working_projection)],
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=0, le=250)] = 50,
    generation: Annotated[int | None, Query(ge=0)] = None,
    visit_unit_id: Annotated[str | None, Query(min_length=1, max_length=1024)] = None,
    activity_unit_id: Annotated[
        str | None, Query(min_length=1, max_length=1024)
    ] = None,
    assignment_unit_id: Annotated[list[Text] | None, Query(max_length=250)] = None,
):
    assert_study_uid_visible(study_uid)
    return service.read_draft_placements(
        study_uid,
        offset,
        limit,
        generation,
        visit=visit_unit_id,
        activity=activity_unit_id,
        units=set(assignment_unit_id) if assignment_unit_id is not None else None,
    )


@router.get(
    "/studies/{study_uid}/working-source-schedule/visits/{visit_unit_id}/epoch",
    dependencies=[security, rbac.STUDY_READ],
    response_model=DraftVisitEpoch,
    summary="Read the original's explicit draft visit-to-epoch declarations",
)
def get_working_visit_epoch(
    study_uid: Annotated[str, utils.studyUID],
    visit_unit_id: Text,
    service: Annotated[WorkingProjection, Depends(working_projection)],
    generation: Annotated[int | None, Query(ge=0)] = None,
):
    assert_study_uid_visible(study_uid)
    return service.read_visit_epoch(study_uid, visit_unit_id, generation)


@router.get(
    "/studies/{study_uid}/working-source-projection",
    dependencies=[security, rbac.STUDY_READ],
    response_model=ProjectionPage,
    response_model_exclude_unset=True,
    summary="Read protocol observations from a working source edition",
)
def get_working_source_projection(
    study_uid: Annotated[str, utils.studyUID],
    service: Annotated[WorkingProjection, Depends(working_projection)],
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=0, le=250)] = 50,
    generation: Annotated[int | None, Query(ge=0)] = None,
):
    assert_study_uid_visible(study_uid)
    return service.read(study_uid, offset, limit, generation)


def projection_writer(study_uid: str, edition: Scope):
    assert_study_uid_visible(study_uid, require_write=True)
    identity = auth()
    claims = identity.access_token_claims
    source = claims.working_source_projection_scope
    if (
        not identity.authentication_verified
        or source is None
        or (
            source.platformStudyId,
            source.semanticTenantId,
            source.semanticStudyId,
            source.osbStudyUid,
        )
        != (
            edition.platformStudyId,
            edition.semanticTenantId,
            edition.semanticStudyId,
            study_uid,
        )
        or edition.osbStudyUid != study_uid
        or claims.subject_type != "service"
        or claims.purpose != "workflow-orchestration"
        or claims.study_ids != [study_uid]
        or "study:write" not in claims.capabilities
        or not claims.tenant_id
    ):
        raise HTTPException(403, "OSB_SOURCE_PROJECTION_WRITER_SCOPE_REQUIRED")
    return claims


@router.put(
    "/studies/{study_uid}/working-source-projection/chunks/{digest}",
    dependencies=[security, rbac.STUDY_WRITE],
    response_model=ChunkRef,
    summary="Stage an immutable, digest-addressed page of source observations",
)
def stage_working_source_projection(
    study_uid: Annotated[str, utils.studyUID],
    digest: Digest,
    request: ChunkWrite,
    service: Annotated[WorkingProjection, Depends(working_projection)],
):
    claims = projection_writer(study_uid, request.scope)
    return service.stage(study_uid, claims.tenant_id, digest, request)


@router.put(
    "/studies/{study_uid}/working-source-projection",
    dependencies=[security, rbac.STUDY_WRITE],
    response_model=ProjectionPage,
    response_model_exclude_unset=True,
    summary="Atomically publish a verified working source edition",
)
def put_working_source_projection(
    study_uid: Annotated[str, utils.studyUID],
    request: ProjectionWrite,
    service: Annotated[WorkingProjection, Depends(working_projection)],
):
    claims = projection_writer(study_uid, request.edition)
    return service.replace(study_uid, claims.tenant_id, claims.sub, request)


@router.get(
    "/studies/{study_uid}/study-activity-schedules",
    dependencies=[security, rbac.STUDY_READ],
    summary="List all study activity schedules currently defined for the study",
    response_model_exclude_unset=True,
    response_model_exclude_none=True,
    status_code=200,
    responses={
        403: _generic_descriptions.ERROR_403,
        404: {
            "model": ErrorResponse,
            "description": "Not Found - there is no study with the given uid.",
        },
    },
)
def get_all_selected_activities(
    study_uid: Annotated[str, utils.studyUID],
    study_value_version: Annotated[
        str | None, _generic_descriptions.STUDY_VALUE_VERSION_QUERY
    ] = None,
    operational: Annotated[
        bool | None,
        _generic_descriptions.STRICT_BOOL_VALIDATOR,
        Query(
            description="List scheduled study activity instances instead of study activities",
        ),
    ] = False,
) -> list[StudyActivitySchedule]:
    service = StudyActivityScheduleService()
    return service.get_all_schedules(
        study_uid=study_uid,
        study_value_version=study_value_version,
        operational=operational,
    )


@router.post(
    "/studies/{study_uid}/study-activity-schedules",
    dependencies=[security, rbac.STUDY_WRITE],
    summary="Add a study activity schedule to a study",
    response_model_exclude_unset=True,
    status_code=201,
    responses={
        403: _generic_descriptions.ERROR_403,
        400: {
            "model": ErrorResponse,
            "description": "Forbidden - A study activity schedule already exists for selected study activity and visit",
        },
        404: {
            "model": ErrorResponse,
            "description": "Not Found - Study, study activity or study visit is not found with the passed 'study_uid'.",
        },
    },
)
def post_new_activity_schedule_create(
    study_uid: Annotated[str, utils.studyUID],
    selection: Annotated[
        StudyActivityScheduleCreateInput,
        Body(description="Related parameters of the schedule that shall be created."),
    ],
) -> StudyActivitySchedule:
    service = StudyActivityScheduleService()
    return service.create(study_uid=study_uid, schedule_input=selection)


@router.delete(
    "/studies/{study_uid}/study-activity-schedules/{study_activity_schedule_uid}",
    dependencies=[security, rbac.STUDY_WRITE],
    summary="Delete a study activity schedule",
    status_code=204,
    responses={
        403: _generic_descriptions.ERROR_403,
        204: {"description": "No Content - The selection was successfully deleted."},
        404: {
            "model": ErrorResponse,
            "description": "Not Found - there exist no selection of the activity schedule and the study provided.",
        },
    },
)
def delete_activity_schedule(
    study_uid: Annotated[str, utils.studyUID],
    study_activity_schedule_uid: Annotated[str, utils.study_activity_schedule_uid],
):
    service = StudyActivityScheduleService()
    service.delete(study_uid=study_uid, schedule_uid=study_activity_schedule_uid)


@router.get(
    "/studies/{study_uid}/study-activity-schedules/audit-trail/",
    dependencies=[security, rbac.STUDY_READ],
    summary="List full audit trail related to definition of all study activity schedules.",
    description="""
The following values should be returned for all study activities:
- date_time
- author_username
- action
- activity
- order
    """,
    response_model_exclude_unset=True,
    response_model_exclude_none=True,
    status_code=200,
    responses={
        403: _generic_descriptions.ERROR_403,
        404: _generic_descriptions.ERROR_404,
    },
)
def get_all_schedules_audit_trail(
    study_uid: Annotated[str, utils.studyUID],
) -> list[StudyActivityScheduleHistory]:
    service = StudyActivityScheduleService()
    return service.get_all_schedules_audit_trail(study_uid=study_uid)


@router.post(
    "/studies/{study_uid}/study-activity-schedules/batch",
    dependencies=[security, rbac.STUDY_WRITE],
    summary="Batch operations (create, delete) for study activity schedules",
    status_code=207,
    responses={
        403: _generic_descriptions.ERROR_403,
        404: _generic_descriptions.ERROR_404,
    },
)
def activity_schedule_batch_operations(
    study_uid: Annotated[str, utils.studyUID],
    operations: Annotated[
        list[StudyActivityScheduleBatchInput],
        Body(description="List of operation to perform"),
    ],
) -> list[StudyActivityScheduleBatchOutput]:
    service = StudyActivityScheduleService()
    return service.handle_batch_operations(study_uid, operations)

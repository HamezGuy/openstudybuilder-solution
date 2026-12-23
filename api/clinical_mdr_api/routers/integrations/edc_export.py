"""AccuraTrial EDC export integration router.

GET  /integrations/edc/studies/{study_uid}/study-bundle -> StudyExchangeBundle
POST /integrations/edc/studies/{study_uid}/draft-ecrf   -> draft eCRF preview

The bundle is the EDC's V2 import contract (.ecrfstudy) as a draft for review.
Nothing here writes to an EDC: a study reaches it through the semantic layer
and Command Center.
"""

from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends, Path, Query

from clinical_mdr_api.routers import _generic_descriptions

# Prefixed with "/integrations/edc"
from clinical_mdr_api.routers.studies.study_access import enforce_visible_study
from clinical_mdr_api.services.integrations.candidate_set import (
    OsbCandidateSetError,
    active_osb_binding,
)
from clinical_mdr_api.services.integrations.edc_draft_preview import (
    DraftPreviewRequest,
    preview_draft,
)
from clinical_mdr_api.services.integrations.edc_export import (
    EdcExportError,
    EdcExportService,
)
from common.auth import rbac
from common.auth.dependencies import security
from common.auth.user import user
from common.exceptions import ForbiddenException, ValidationException

router = APIRouter(dependencies=[Depends(enforce_visible_study)])


@router.post(
    "/studies/{study_uid}/draft-ecrf",
    dependencies=[security, rbac.STUDY_WRITE],
    summary="Preview exact CSL collection definitions and native Draft holds",
    status_code=200,
)
def preview_edc_draft(
    study_uid: Annotated[str, Path(description="OSB study uid")],
    body: Annotated[DraftPreviewRequest, Body()],
) -> dict[str, Any]:
    if study_uid != body.definition.osbStudyUid:
        raise ValidationException(msg="OSB_DRAFT_PREVIEW_STUDY_MISMATCH")
    platform_tenant = user().tenant_id
    if not platform_tenant:
        raise ForbiddenException(msg="An authenticated platform tenant is required.")
    try:
        binding = active_osb_binding(platform_tenant, body.definition.platformStudyId)
    except OsbCandidateSetError as error:
        if error.code != "OSB_NATIVE_IDENTITY_BINDING_REQUIRED":
            raise
        binding_status = "EXACT_NATIVE_BINDING_REQUIRED"
    else:
        if binding["nativeIdentity"] != study_uid:
            raise ForbiddenException(msg="The native study differs from the registered platform binding.")
        binding_status = "verified"
    return preview_draft(study_uid, body, binding_status)


@router.get(
    "/studies/{study_uid}/study-bundle",
    dependencies=[security, rbac.STUDY_READ],
    summary="Export an AccuraTrial EDC V2 draft (.ecrfstudy)",
    description="The response body IS the importable file — save it as "
    "`study.ecrfstudy`. `extensions._osbExport` retains native observations, "
    "reconciliation and authority constraints. The canonical definition is "
    "preserved unchanged; this preview does not authorize release or deployment.",
    status_code=200,
    responses={
        403: _generic_descriptions.ERROR_403,
        404: _generic_descriptions.ERROR_404,
        422: {
            "description": "The study cannot produce a valid V2 draft or its source custody cannot be verified."
        },
    },
)
def get_edc_study_bundle(
    study_uid: Annotated[str, Path(description="OSB study uid")],
    study_value_version: Annotated[
        str | None, Query(description="Exact selected OSB study value version")
    ] = None,
) -> dict[str, Any]:
    try:
        return EdcExportService().build_bundle(
            study_uid, study_value_version=study_value_version
        )
    except EdcExportError as exc:
        raise ValidationException(msg=str(exc)) from exc

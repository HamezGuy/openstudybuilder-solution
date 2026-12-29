"""AUTO-GENERATED from OSB-owned OsbCandidateRequestV1.
Schema sha256:022fbaeeee6530ead485177f6e7db2962955a7cb7ecd60acaccb16de9d275f8d
Do not edit by hand. Run generate-p4-request-contracts.mjs.
"""

from __future__ import annotations

from typing import Any, Literal, NotRequired, TypedDict

class ConservationCensusCountsV1(TypedDict):
    rows: int
    native: int
    governedExtension: int
    excludedSigned: int
    deferredBlocking: int
    quarantined: int
    rejected: int

class ConservationCensusMultiplicityV1(TypedDict):
    source: int
    target: int

class ConservationCensusOrderingV1(TypedDict):
    significant: bool
    sourceIndex: int | None
    targetIndex: int | None

class ConservationCensusRowV1(TypedDict):
    unitId: str
    source: ConservationEndpointV1
    target: None | ConservationEndpointV1
    multiplicity: ConservationCensusMultiplicityV1
    splitMergeGroup: str | None
    splitMergeRule: str | None
    ordering: ConservationCensusOrderingV1
    disposition: Literal["native", "governed_extension", "excluded_signed", "deferred_blocking", "quarantined", "rejected"]
    exclusionPolicy: None | ConservationExclusionPolicyV1
    evidenceRefs: list[str]
    receiptRefs: list[str]

class ConservationCensusV1(TypedDict):
    contractVersion: Literal["ConservationCensusV1@1.0.0"]
    rows: list[ConservationCensusRowV1]
    rowSetHash: OsbCandidateHashRefV1
    counts: ConservationCensusCountsV1
    upstreamExclusions: NotRequired[OsbCandidateUpstreamExclusionsV1]

class ConservationEndpointV1(TypedDict):
    artifactId: str
    contract: str
    type: str
    path: str
    valueHash: OsbCandidateHashRefV1

class ConservationExclusionPolicyV1(TypedDict):
    policyId: str
    policyVersion: str
    approver: str
    reason: str
    sourcePath: str

class OsbCandidateActiveClaimRevisionV1(TypedDict):
    sourceFactId: str
    revision: int
    lifecycle: str
    valueHash: OsbCandidateHashRefV1

class OsbCandidateCheckpointV1(TypedDict):
    osbNativeVersion: str | None
    semanticSnapshotHash: OsbCandidateHashRefV1

class OsbCandidateEvidenceArtifactRefV1(TypedDict):
    contractVersion: Literal["ArtifactRefV1@1.0.0"]
    artifactId: str
    artifactVersionId: str
    kind: str
    stableLocator: str
    payloadHash: OsbCandidateHashRefV1
    descriptorHash: OsbCandidateHashRefV1
    byteSize: int
    classification: str
    tenantId: str
    region: str
    producerService: str
    producerEnvironment: str
    producerVersion: str
    payloadContract: str
    payloadContractVersion: str
    purpose: str
    createdAt: str

class OsbCandidateHashRefV1(TypedDict):
    algorithm: Literal["sha-256"]
    canonicalizationVersion: Literal["canonical-json/1.0", "raw-bytes/1.0"]
    value: str
    mediaType: str
    schemaVersion: str
    excludedPaths: list[str]

class OsbCandidateRequestV1(TypedDict):
    contractVersion: Literal["OsbCandidateRequestV1@1.0.0", "OsbCandidateRequestV1@1.1.0", "OsbCandidateRequestV1@1.2.0", "OsbCandidateRequestV1@1.3.0", "OsbCandidateRequestV1@1.4.0", "OsbCandidateRequestV1@1.5.0"]
    requestId: str
    requestVersionId: str
    tenantId: str
    platformStudyId: str
    osbStudyIdentity: OsbStudyIdentityV1
    sourceFactPackage: OsbCandidateSourcePackageRefV1
    semanticSnapshot: OsbCandidateSnapshotRefV1
    activeClaimRevisions: list[OsbCandidateActiveClaimRevisionV1]
    requestedObjectFamilies: list[OsbResourceFamilyV1]
    typedSourceIntents: list[OsbTypedSourceIntentV1]
    evidenceArtifactRefs: list[OsbCandidateEvidenceArtifactRefV1]
    projectionRuleset: OsbProjectionRulesetV1
    inputConservation: ConservationCensusV1
    checkpointPreconditions: OsbCandidateCheckpointV1
    expiresAt: str
    createdAt: str
    createdBy: str

class OsbCandidateSnapshotRefV1(TypedDict):
    snapshotVersionId: str
    payloadHash: OsbCandidateHashRefV1
    memberSetHash: OsbCandidateHashRefV1

class OsbCandidateSourcePackageRefV1(TypedDict):
    packageVersionId: str
    payloadHash: OsbCandidateHashRefV1
    factSetHash: OsbCandidateHashRefV1

class OsbCandidateUpstreamExclusionsV1(TypedDict):
    sourcePackageCensusHash: str | None
    excludedSigned: int
    quarantined: int
    upstreamHeld: NotRequired[OsbCandidateUpstreamHeldV1]
    upstreamKept: NotRequired[list[OsbCandidateUpstreamKeptFactV1]]

class OsbCandidateUpstreamHeldFactV1(TypedDict):
    factId: str
    revision: int
    code: str
    rule: str

class OsbCandidateUpstreamHeldV1(TypedDict):
    count: int
    byCode: dict[str, Any]
    listed: list[OsbCandidateUpstreamHeldFactV1]

class OsbCandidateUpstreamKeptFactV1(TypedDict):
    factId: str
    keptRevision: int
    holdCode: str

class OsbCreateOptionV1(TypedDict):
    allowed: Literal[True]
    requestedNativeType: str | None

class OsbCslEntityReferenceV1(TypedDict):
    entityId: str
    entityType: str
    revisionId: str

class OsbExternalIdentityEvidenceV1(TypedDict):
    receiptId: str
    receiptPayloadHash: OsbExternalIdentityHashRefV1
    signedEnvelopeHash: NotRequired[OsbExternalIdentityHashRefV1]
    trustBundleVersion: NotRequired[int]
    trustBundleHash: NotRequired[OsbExternalIdentityHashRefV1]
    trustedSigningTime: NotRequired[str]
    evidenceRefs: NotRequired[list[str]]

class OsbExternalIdentityHashRefV1(TypedDict):
    algorithm: Literal["sha-256"]
    canonicalizationVersion: Literal["canonical-json/1.0"]
    value: str
    mediaType: Literal["application/json"]
    schemaVersion: str
    excludedPaths: list[Any]

class OsbExternalStudyIdentityV1(TypedDict):
    contractVersion: Literal["1.0.0", "1.1.0"]
    bindingId: str
    tenantId: str
    platformStudyId: str
    system: Literal["osb"]
    namespace: Literal["accuratrials-osb"]
    objectType: Literal["study-draft-root"]
    nativeIdentity: str
    nativeVersion: str
    verificationStatus: Literal["verified"]
    verifiedBy: str
    verifiedAt: str
    validFrom: str
    validTo: NotRequired[str | None]
    evidence: OsbExternalIdentityEvidenceV1
    supersedesBindingId: NotRequired[str | None]
    createdAt: str
    createdBy: str
    updatedAt: NotRequired[str]
    updatedBy: NotRequired[str]

class OsbLegacyStudyIdentityV1(TypedDict):
    contractVersion: Literal["1.0.0"]
    system: Literal["osb"]
    tenantId: str
    platformStudyId: str
    namespace: Literal["accuratrials-osb"]
    objectType: Literal["study-draft-root"]
    bindingId: str
    nativeIdentity: str
    nativeVersion: str
    verificationStatus: Literal["verified"]

class OsbMetadataDictionaryRefV1(TypedDict):
    termName: str
    libraryName: str
    dictionaryCodelistName: str
    basis: str

class OsbMetadataTermRefV1(TypedDict):
    termName: str
    codelistName: str
    basis: str

class OsbMetadataUnitRefV1(TypedDict):
    unitName: str
    basis: str

class OsbProjectionRulesetV1(TypedDict):
    id: Literal["csl-to-osb-candidate-request"]
    version: Literal["1.0.0"]
    hash: OsbCandidateHashRefV1

OsbResourceFamilyV1 = Literal["activities", "activity_instruction_templates", "activity_schedules", "assignments", "branching", "cdash_variables", "compound_product_relationships", "conditions", "controlled_terminology", "controlled_terminology_codelists", "criteria_templates", "edit_checks", "endpoint_templates", "objective_templates", "odm_aliases", "odm_conditions", "odm_forms", "odm_item_groups", "odm_items", "odm_methods", "study_compound_dosing_relationships", "study_metadata", "timeframe_templates", "timeframes", "units"]

class OsbSourceEncounterProjectionV1(TypedDict):
    contract: Literal["study-build-encounter-projection/1"]
    buildHash: str
    encounters: list[OsbSourceEncounterRefV1]

class OsbSourceEncounterRefV1(TypedDict):
    visitId: str
    visitLabel: str | None
    timepoint: str | None
    required: bool | None
    derivedFrom: str | None
    evidenceRef: str
    formObjectId: NotRequired[str]
    objectMetadata: NotRequired[dict[str, Any]]
    properties: NotRequired[dict[str, Any]]

OsbStudyIdentityV1 = OsbLegacyStudyIdentityV1 | OsbExternalStudyIdentityV1

class OsbStudyMetadataPlanV1(TypedDict):
    contractVersion: Literal["OsbStudyMetadataPlanV1@1.0.0"]
    assertionType: str
    ruled: Literal[True]
    osbResourceType: Literal["StudyMetadata"]
    osbCapability: str
    kind: Literal["native-metadata"]
    route: Literal["/studies/{study_uid}"]
    method: Literal["PATCH"]
    metadataPath: str
    metadataValue: Any
    metadataJoinedText: NotRequired[bool]
    metadataMultiValued: NotRequired[bool]
    termRefs: NotRequired[dict[str, Any]]
    unitRefs: NotRequired[dict[str, Any]]
    dictionaryRefs: NotRequired[dict[str, Any]]
    consumedFields: NotRequired[list[str]]
    basis: NotRequired[dict[str, Any]]

class OsbTypedSourceContextV1(TypedDict):
    encounters: NotRequired[list[Any] | None]
    encounterProjection: NotRequired[OsbSourceEncounterProjectionV1]
    relationships: NotRequired[list[Any] | None]
    semanticAssociations: NotRequired[list[Any] | None]
    unresolvedRelationships: NotRequired[list[Any] | None]

class OsbTypedSourceIntentSourceV1(TypedDict):
    assertionType: str | None
    clinicalDomain: str | None
    candidateType: str | None
    exactQuote: str | None
    label: str | None
    classification: NotRequired[dict[str, Any] | None]
    context: NotRequired[OsbTypedSourceContextV1]
    values: list[OsbTypedSourceValueV1]

class OsbTypedSourceIntentV1(TypedDict):
    factId: str
    revision: int
    conceptId: str
    targetKey: Literal["primary"]
    semanticRole: str
    resourceFamily: OsbResourceFamilyV1
    nativeStudyOperation: NotRequired[OsbStudyMetadataPlanV1]
    source: OsbTypedSourceIntentSourceV1
    evidence: Any
    searchStrings: list[str]
    searchCodes: list[str]
    searchStringsOmitted: NotRequired[int]
    searchCodesOmitted: NotRequired[int]
    createOption: OsbCreateOptionV1
    cslEntity: NotRequired[OsbCslEntityReferenceV1]

class OsbTypedSourceValueV1(TypedDict):
    name: str
    sourcePath: str
    valueType: str
    value: Any

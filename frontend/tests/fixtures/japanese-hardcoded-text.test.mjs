// PLAN-42: screens whose interface text was moved into the English and Japanese catalogs keep it there. A
// template text node, a static user-facing attribute or a script label written as English text would show
// English in the Japanese interface, so the files listed here must not contain any.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { babelParse, parse, walk } from 'vue/compiler-sfc'

const SRC = new URL('../../src/', import.meta.url)

// Screens that reword live after a language change, and the shared modules they draw with.
const LIVE_LANGUAGE = [
  // Library, administration and study labels must change without remounting their editor or losing drafts.
  'components/layout/AboutPage.vue',
  'components/library/ActiveSubstancesTable.vue',
  'components/library/ActivityTemplateTable.vue',
  'components/library/AddParentTermForm.vue',
  'components/library/BaseTemplateForm.vue',
  'components/library/CodelistTermAddToCodelistsForm.vue',
  'components/library/CompoundAliasForm.vue',
  'components/library/CompoundAliasTable.vue',
  'components/library/CompoundTable.vue',
  'components/library/CriteriaTemplateTable.vue',
  'components/library/CtPackageHistory.vue',
  'components/library/DataSupplierTable.vue',
  'components/library/DictionaryTermTable.vue',
  'components/library/EndpointTemplateTable.vue',
  'components/library/FootnoteTemplateTable.vue',
  'components/library/GenericSponsorTemplateTable.vue',
  'components/library/GenericUserTemplateTable.vue',
  'components/library/InstanceStudiesDialog.vue',
  'components/library/InstanceTable.vue',
  'components/library/ObjectiveTemplateTable.vue',
  'components/library/PharmaceuticalProductTable.vue',
  'components/library/PreInstanceForm.vue',
  'components/library/ProductsTree.vue',
  'components/library/SponsorModelsView.vue',
  'components/library/StandardsCodelistTermsDialog.vue',
  'components/library/StudybuilderTemplateTable.vue',
  'components/library/TemplateStudyTable.vue',
  'components/library/TermTable.vue',
  'components/library/TrialParameterDetails.vue',
  'components/library/TrialSummaryParameterEditForm.vue',
  'components/library/TrialSummaryParameterForm.vue',
  'components/library/TrialSummaryParametersTable.vue',
  'components/library/UnitForm.vue',
  'components/library/UnitTable.vue',
  'components/library/crfs/CrfExtensionsEditForm.vue',
  'components/library/crfs/CrfExtensionsManagementTable.vue',
  'components/library/crfs/CrfExtensionsTable.vue',
  'components/library/crfs/CrfItemForm.vue',
  'components/library/crfs/OdmBuildingViewer.vue',
  'components/library/crfs/OdmViewer.vue',
  'components/library/standardsImport/CodelistReviewDetail.vue',
  'components/library/standardsImport/PackageFilesStep.vue',
  'components/library/standardsImport/ReleaseReviewDialog.vue',
  'components/library/standardsImport/ReviewQueueStep.vue',
  'components/library/standardsImport/SupportingFilesStep.vue',
  'components/library/standardsImport/TermReviewDetail.vue',
  'components/studies/SpecificationDashboardOverview.vue',
  'components/studies/StudyActivityInstructionBatchForm.vue',
  'components/studies/StudyActivityInstructionTable.vue',
  'components/studies/StudyAuxiliaryDeviceTable.vue',
  'components/studies/StudyDesignPopulationTable.vue',
  'extensions/hello/views/HelloExtensionView.vue',
  'views/administration/DataCompletenessTags.vue',
  'views/administration/FeatureFlags.vue',
  'views/administration/StandardsImportConfig.vue',
  'views/administration/SystemAnnouncements.vue',
  'views/library/CTDashboard.vue',
  'views/library/CdashPage.vue',
  'views/library/ClinicalProgrammeList.vue',
  'views/library/CompoundsPage.vue',
  'views/library/CrfBuilder.vue',
  'views/library/CrfViewer.vue',
  'views/library/DataSuppliersPage.vue',
  'views/library/MedRt.vue',
  'views/library/ProjectList.vue',
  'views/library/SdtmPage.vue',
  'views/library/SnomedPage.vue',
  'views/library/StandardsImport.vue',
  'views/library/UcumPage.vue',
  'views/library/UniiPage.vue',
  'views/library/overviews/StudyStructure.vue',
  'components/tools/NNTable.vue',
  'components/tools/HistoryTable.vue',
  'components/tools/ConfirmDialog.vue',
  'components/tools/HelpButton.vue',
  'components/tools/HelpButtonWithPanels.vue',
  'constants/tables.js',
  'components/library/ActivitiesTable.vue',
  'components/library/NonStandardVariablesTable.vue',
  'components/library/ActivityItemClassTable.vue',
  'components/library/ActivityInstanceClassTable.vue',
  'components/library/ActivityInstanceOverview.vue',
  'components/library/ActivityGroupingsSummary.vue',
  'components/library/ActivitySummary.vue',
  'components/library/ActivityItemsTable.vue',
  // The activity, group, subgroup and class overview pages and the parts they draw with.
  'filters.js',
  'components/library/BaseActivityOverview.vue',
  'components/library/ActivityOverview.vue',
  'components/library/ActivityGroupings.vue',
  'components/library/ActivityInstancesTable.vue',
  'components/library/GroupOverview.vue',
  'components/library/SubgroupOverview.vue',
  'components/library/ActivityItemClassOverview.vue',
  'components/library/ActivityInstanceClassOverview.vue',
  'components/library/ActivityInstanceParentClassOverview.vue',
  'components/library/ActivityInstanceSummary.vue',
  'views/library/ActivityOverview.vue',
  'views/library/GroupOverview.vue',
  'views/library/SubgroupOverview.vue',
  'views/library/ActivityInstanceOverview.vue',
  'views/library/ActivityItemClassOverview.vue',
  'views/library/ActivityInstanceClassOverview.vue',
  'views/library/ActivityInstanceParentClassOverview.vue',
  // The activity library's create and edit dialogs and the dialog frames they draw with.
  'composables/validationLanguage.js',
  'components/tools/SimpleFormDialog.vue',
  'components/tools/StepperForm.vue',
  'components/tools/SentenceCaseNameField.vue',
  'components/library/ActivitiesForm.vue',
  'components/library/ActivitiesGroupsForm.vue',
  'components/library/RequestedActivitiesForm.vue',
  'components/library/RejectActivityRequestForm.vue',
  'components/library/ActivitiesCreateSponsorFromRequestedForm.vue',
  'components/library/ActivityItemClassForm.vue',
  'components/library/ActivityInstanceClassForm.vue',
  'components/library/NonStandardVariableForm.vue',
  'components/library/CodelistSelectionForm.vue',
  // The activity instance wizard (add, edit, edit groupings, edit attributes), the fields and the term chooser it
  // draws with, its stepper frame, the instance linking dialog and its instance picker.
  'components/tools/HorizontalStepperForm.vue',
  'components/tools/FeatureDisabledDialog.vue',
  'components/tools/SelectCTTermField.vue',
  'components/tools/SelectMenuSearch.vue',
  'components/library/ActivityInstanceForm.vue',
  'components/library/ActivityItemClassField.vue',
  'components/library/TestActivityItemClassField.vue',
  'components/library/SelectActivityItemTermField.vue',
  'components/library/TermsSelectionForm.vue',
  'components/library/ActivityInstanceLinkingForm.vue',
  'components/library/ActivityInstancePickerDialog.vue',
  // The study list, the study structure page with its arms, branches, cohorts, epochs and elements tables, and the
  // section tabs, row-actions menu and term displays they draw with.
  'views/studies/SelectOrAddStudy.vue',
  'components/studies/StudyTable.vue',
  'views/studies/StudyStructure.vue',
  'components/studies/StudyStructurePanelError.vue',
  'components/studies/StudyArmsTable.vue',
  'components/studies/StudyBranchesTable.vue',
  'components/studies/StudyCohortsTable.vue',
  'components/studies/StudyEpochTable.vue',
  'components/studies/StudyElementsTable.vue',
  'components/tools/NavigationTabs.vue',
  'components/tools/ActionsMenu.vue',
  'components/tools/CTTermDisplay.vue',
  'components/tools/CTCodelistTermDisplay.vue',
  // The rest of the study structure page: the overview's participant counts, the study visits, the design matrix
  // with its cell editor and the disease milestones, and the Yes/No wording of the rows their histories keep.
  'components/studies/StudyStructureOverview.vue',
  'components/studies/StudyStructureCohortCell.vue',
  'components/studies/visits/StudyVisitTable.vue',
  'components/studies/DesignMatrixTable.vue',
  'components/tools/ElementsDropdownList.vue',
  'components/studies/DiseaseMilestoneTable.vue',
  'utils/dataFormating.js',
  // The forms the study list and the study structure tables open: add and edit a study, the new-study wizard and
  // its copy step, the arm, branch arm, cohort, epoch and element forms, the cohorts stepper and its branch dialog.
  'components/studies/StudyForm.vue',
  'components/studies/StudyCreationForm.vue',
  'components/studies/StudyStructureCopyForm.vue',
  'components/studies/StudySelectorField.vue',
  'components/ui/CheckboxField.vue',
  'components/ui/CheckboxWithChildField.vue',
  'components/studies/StudyArmsForm.vue',
  'components/studies/StudyBranchesForm.vue',
  'components/studies/StudyCohortsForm.vue',
  'components/studies/StudyEpochForm.vue',
  'components/studies/StudyElementsForm.vue',
  'components/tools/DurationField.vue',
  'components/studies/CohortsStepper.vue',
  'components/studies/BranchEditForm.vue',
  // The forms the study visits, disease milestones and schedule open: the visit timeline form and its source timing,
  // duplicating a visit, the disease milestone dialog and grouping visits with its template dialog.
  'components/studies/visits/StudyVisitTimelineForm.vue',
  'components/studies/StudyVisitUntimedTiming.vue',
  'components/studies/visits/StudyVisitsDuplicateForm.vue',
  'components/studies/DiseaseMilestoneForm.vue',
  'components/studies/visits/CollapsibleVisitDisplaySelectForm.vue',
  'components/studies/visits/CollapsibleVisitGroupForm.vue',
  // The study page frames whose title carries the study ID, and the study title page with its form.
  'views/studies/ActivitiesPage.vue',
  'views/studies/InterventionsPage.vue',
  'views/studies/PopulationPage.vue',
  'views/studies/ProtocolElements.vue',
  'views/studies/RegistryIdentifiers.vue',
  'views/studies/StudyCriteria.vue',
  'views/studies/StudyDataSpecifications.vue',
  'views/studies/StudyProperties.vue',
  'views/studies/StudyPurpose.vue',
  'views/studies/StudyStatus.vue',
  'views/studies/StudyTitle.vue',
  'components/studies/StudyTitleForm.vue',
  // The panels of the Study Properties page (study type, study attributes, other study attributes), the study
  // population and registry identifiers panels, the forms they open and the summary, copy and field parts they draw
  // with.
  'components/studies/StudyMetadataSummary.vue',
  'components/tools/MetadataValueDisplay.vue',
  'components/tools/CopyFromStudyForm.vue',
  'components/tools/YesNoField.vue',
  'components/tools/NotApplicableField.vue',
  'components/tools/MultipleSelect.vue',
  'components/studies/StudyTypeSummary.vue',
  'components/studies/StudyDefineForm.vue',
  'components/studies/InterventionTypeSummary.vue',
  'components/studies/InterventionTypeForm.vue',
  'components/studies/OtherStudyAttributesTable.vue',
  'components/studies/OtherStudyAttributesEditForm.vue',
  'components/studies/StudyPopulationSummary.vue',
  'components/studies/StudyPopulationForm.vue',
  'components/studies/RegistryIdentifiersSummary.vue',
  'components/studies/RegistryIdentifiersForm.vue',
  // The panels of the Study page (core attributes, study status, study subparts, protocol versions), the forms
  // they open (release, lock and unlock; add and edit a study subpart) and the protocol source records shown above
  // the Study and Study Activities pages.
  'components/studies/StudyIdentificationSummary.vue',
  'components/studies/StudyStatusTable.vue',
  'components/studies/StudyStatusForm.vue',
  'components/studies/StudySubpartsTable.vue',
  'components/studies/StudySubpartForm.vue',
  'components/studies/StudySubpartEditForm.vue',
  'components/studies/ProtocolVersionsTable.vue',
  'components/studies/WorkingSourceProjection.vue',
  // The panels of the Study Activities page: the detailed SoA with its empty and reordering bodies, the protocol
  // SoA, the SoA footnotes, the study activities list and the SoA settings dialog.
  'components/studies/ScheduleOfActivities/ScheduleOfActivities.vue',
  'components/studies/ScheduleOfActivities/EmptySoATbody.vue',
  'components/studies/ScheduleOfActivities/ReorderingDetailedSoATbody.vue',
  'components/studies/ProtocolFlowchart.vue',
  'components/studies/ManageFootnotesButton.vue',
  'components/studies/StudyActivityTable.vue',
  'components/studies/SoaSettingsForm.vue',
  // The panels of the Study Purpose page (study objectives and endpoints), the add and edit dialogs they open and
  // the template parts those draw with: the template text editor, the parameter value chooser, the parameter
  // highlighter and the copy-from-study table.
  'components/studies/ObjectiveTable.vue',
  'components/studies/ObjectiveForm.vue',
  'components/studies/ObjectiveEditForm.vue',
  'components/studies/EndpointTable.vue',
  'components/studies/EndpointForm.vue',
  'components/studies/EndpointEditForm.vue',
  'components/studies/StudySelectionEditForm.vue',
  'components/studies/StudySelectionTable.vue',
  'components/tools/NNTemplateInputField.vue',
  'components/tools/ParameterValueSelector.vue',
  'components/tools/NNParameterHighlighter.vue',
  // The Study Criteria page panel, the add and edit criteria dialogs it opens and the editor names they share with
  // the template editor; the Protocol Elements page panels and the under-construction notice they draw with.
  'components/studies/EligibilityCriteriaTable.vue',
  'components/studies/EligibilityCriteriaForm.vue',
  'components/studies/EligibilityCriteriaEditForm.vue',
  'utils/quillEditorNames.js',
  'components/studies/ProtocolTitlePage.vue',
  'components/studies/ProtocolElementsObjectiveTable.vue',
  'components/studies/ProtocolElementsStudyDesign.vue',
  'components/studies/ProtocolElementsStudyIntervention.vue',
  'components/studies/ProtocolElementsStudyPopulationSummary.vue',
  'components/studies/ProtocolElementsProceduresAndActivities.vue',
  'components/layout/UnderConstruction.vue',
  // The panels of the Study Interventions page (the interventions overview, study compounds and study compound
  // dosings), the add and edit dialogs they open and the study compound overview the compounds list links to.
  'components/studies/InterventionOverview.vue',
  'components/studies/CompoundTable.vue',
  'components/studies/CompoundForm.vue',
  'components/studies/CompoundDosingTable.vue',
  'components/studies/CompoundDosingForm.vue',
  'components/studies/overviews/StudyCompoundOverview.vue',
  // The panels of the Study Data Specifications page (the study activity instances and the operational SoA) and
  // the dialogs the instances open: edit or add an activity's instances, update one instance, and review the
  // instance updates in a batch.
  'components/studies/StudyActivityInstancesTable.vue',
  'components/studies/StudyActivityInstancesEditForm.vue',
  'components/studies/UpdateActivityInstanceForm.vue',
  'components/studies/BatchUpdateActivityInstanceForm.vue',
  'components/studies/OperationalSoa.vue',
  // The dialogs the Study Activities page opens on its study activities: add (from the library, from another study,
  // as a placeholder) or exchange, edit a study activity or a placeholder, batch edit, batch edit the schedule and
  // review the activity updates in a batch, with the selection frame and the request choices they draw with.
  'components/studies/StudyActivityForm.vue',
  'components/ui/ChoiceField.vue',
  'components/studies/StudyActivityEditForm.vue',
  'components/studies/StudyDraftedActivityEditForm.vue',
  'components/studies/StudyActivitySelectionBaseForm.vue',
  'components/studies/StudyActivityBatchEditForm.vue',
  'components/studies/StudyActivityScheduleBatchEditForm.vue',
  'components/studies/BatchUpdateActivityForm.vue',
  // The other dialogs of the Study Activities page: add, edit and unlink SoA footnotes, update one study activity
  // (to a new library version or an answered request), the complexity score details (also on the complexity burdens
  // administration page) and the comments of a study activity with the parts they draw with.
  'components/studies/StudyFootnoteEditorForm.vue',
  'components/studies/StudyFootnoteStandardsForm.vue',
  'components/studies/StudyFootnoteStudiesForm.vue',
  'components/studies/UpdateActivityForm.vue',
  'components/studies/UpdateActivityRequestForm.vue',
  'components/studies/StudyComplexityScoreDetails.vue',
  'views/administration/ComplexityBurdens.vue',
  'components/tools/CommentThreadDialog.vue',
  'components/tools/CommentThreadList.vue',
  'components/tools/CommentAdd.vue',
  'components/tools/CommentReplyAdd.vue',
  // The study disclosure (clinical transparency) page, the analysis study metadata page with its listing table and
  // empty-cell wording, the study data suppliers pages (overview, list, edit dialog, edit page), the supplier
  // fields and the data supplier dialog they open, and the protocol process map.
  'views/studies/StudyDisclosure.vue',
  'components/studies/StudyDisclosureTable.vue',
  'views/studies/AnalysisStudyMetadataNew.vue',
  'components/studies/AnalysisMetadataTable.vue',
  'utils/analysisMetadata.js',
  'views/studies/StudyDataSuppliers.vue',
  'views/studies/StudyDataSuppliersEdit.vue',
  'components/ui/SelectDataSupplier.vue',
  'components/ui/SelectDataSupplierType.vue',
  'components/library/DataSupplierForm.vue',
  'views/studies/ProtocolProcess.vue',
  // The study structure overview pages the structure tables and the study activities list link to (arm, branch
  // arm, cohort, element, epoch, visit, study activity), the SDTM study design datasets page with its dataset
  // tables, and the data standard versions page with its sponsor CT package list and dialog and its dictionary and
  // data exchange panels.
  'components/studies/overviews/StudyArmOverview.vue',
  'components/studies/overviews/StudyBranchArmOverview.vue',
  'components/studies/overviews/StudyCohortOverview.vue',
  'components/studies/overviews/StudyElementOverview.vue',
  'components/studies/overviews/StudyEpochOverview.vue',
  'components/studies/visits/StudyVisitOverview.vue',
  'components/studies/overviews/StudyActivityOverview.vue',
  'views/studies/SdtmStudyDesignDatasets.vue',
  'components/studies/SdtmDesignTable.vue',
  'views/studies/StudyDataStandardVersions.vue',
  'components/studies/dataStandardVersions/CTStandardVersionsTable.vue',
  'components/studies/dataStandardVersions/CTStandardVersionsForm.vue',
  'components/studies/dataStandardVersions/StudyStandardEvidence.vue',
  // The code lists of the CT catalogues page with the add code list wizard, the code list page with its sponsor
  // values, attributes and paired code list dialogs, and the code list terms page with its summary, its term list
  // and the add term wizard.
  'views/library/CtCatalogues.vue',
  'components/library/CtCataloguesTable.vue',
  'components/library/CodelistTable.vue',
  'components/library/CodelistCreationForm.vue',
  'views/library/CodeListDetail.vue',
  'components/library/CodelistSponsorValuesForm.vue',
  'components/library/CodelistAttributesForm.vue',
  'components/library/CodelistAddPairedForm.vue',
  'views/library/CodelistTerms.vue',
  'components/library/CodelistSummary.vue',
  'components/library/CodelistTermTable.vue',
  'components/library/CodelistTermCreationForm.vue',
  // The code list tabs of the CT library and sponsor CT pages ("All" reads _global.all), and the theme choices of
  // the preferences dialog.
  'components/library/CtLibraryTable.vue',
  'components/library/SponsorTable.vue',
  'components/preferences/PreferenceField.vue',
]

// Finished screens and the modules that supply their labels.
const FINISHED = [
  'views/studies/EdcExport.vue',
  'components/studies/EdcLegacyComparison.vue',
  'utils/edcReleaseReview.js',
  'components/tools/FilterAutocomplete.vue',
  'components/library/TermTable.vue',
  'components/studies/StudyStructureOverview.vue',
  ...LIVE_LANGUAGE,
]

const ATTRIBUTES =
  'label|title|placeholder|hint|text|aria-label|alt|subtitle|no-data-text|loading-text|items-per-page-text'
// An English word or phrase written as a string literal: "Yes", "Not configured", "MODIFIED BY", "NAME".
const ENGLISH_LITERAL =
  /'([A-Z][a-z]+(?: [^']*)?|[A-Z]{2,}(?: [A-Z]+)+|[A-Z]{3,})'/g

function hardCodedText(source) {
  const found = []
  const template = source.match(/<template>([\s\S]*)<\/template>/)?.[1] ?? ''
  const withoutComments = template.replace(/<!--[\s\S]*?-->/g, '')
  const markup = withoutComments.replace(/\{\{[\s\S]*?\}\}/g, ' ')
  for (const [, text] of markup.matchAll(/>([^<>]*)</g)) {
    if (/[A-Za-z]{2,}/.test(text.replace(/&\w+;/g, ''))) found.push(text.trim())
  }
  for (const [, , text] of markup.matchAll(
    new RegExp(`\\s(${ATTRIBUTES})="([^"]*)"`, 'g')
  )) {
    if (/[A-Za-z]{2,}/.test(text)) found.push(text)
  }
  // English literals inside {{ }} and inside a bound user-facing attribute, e.g. {{ x ? 'Yes' : 'No' }}.
  for (const [expression] of withoutComments.matchAll(/\{\{[\s\S]*?\}\}/g)) {
    for (const [, text] of expression.matchAll(ENGLISH_LITERAL)) {
      found.push(text)
    }
  }
  for (const [, , expression] of withoutComments.matchAll(
    new RegExp(`\\s:(${ATTRIBUTES})="([^"]*)"`, 'g')
  )) {
    for (const [, text] of expression.matchAll(ENGLISH_LITERAL)) {
      found.push(text)
    }
  }
  const script =
    source.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1] ??
    (template ? '' : source)
  for (const [, text] of script.matchAll(
    /\b(?:title|label|text|detail|msg|message|tooltip|hint)\s*:\s*'([A-Z][a-z]+(?: [^']*)?|[A-Z]{2,}(?: [A-Z]+)*)'/g
  )) {
    found.push(text)
  }
  // A choice between two English words, a breadcrumb title and an English fallback written in the script.
  for (const [, yes, no] of script.matchAll(
    /\?\s*'([A-Z][a-z]+(?: [^']*)?)'\s*:\s*'([A-Z][a-z]+(?: [^']*)?)'/g
  )) {
    found.push(yes, no)
  }
  for (const [, text] of script.matchAll(
    /addBreadcrumbsLevel\(\s*'([^']*)'/g
  )) {
    found.push(text)
  }
  for (const [, text] of script.matchAll(
    /\|\|\s*'([A-Z][a-z]+(?: [^']*)?)'/g
  )) {
    found.push(text)
  }
  return found
}

test('the scan finds English written into a template, an attribute or a script label', () => {
  assert.deepEqual(
    hardCodedText(
      `<template><p>Release held</p><v-btn label="Refresh review" :title="$t('x')">{{ $t('y') }}</v-btn></template>
       <script setup>const rows = [{ key: 'arms', label: 'Arms' }, { title: 'Design cells' }]</script>`
    ),
    ['Release held', 'Refresh review', 'Arms', 'Design cells']
  )
  assert.deepEqual(
    hardCodedText(
      `<template><code>{{ hash }}</code>&nbsp;<v-icon>mdi-plus</v-icon></template>`
    ),
    ['mdi-plus']
  )
  assert.deepEqual(
    hardCodedText(
      `<template><td>{{ item.on ? 'Yes' : 'No' }}</td><p :title="x || 'Not configured'">{{ $t('Some.key') }}</p></template>
       <script setup>
       const headers = [{ title: 'MODIFIED BY', key: 'modified_by' }, { title: t('a.b'), key: 'b' }]
       const shown = { domain: on ? 'Yes' : 'No', name: name || 'Activity', status: 'Final' }
       onMounted(() => { addBreadcrumbsLevel('Concepts', { name: 'Library' }, 1); addBreadcrumbsLevel(t('c'), {}, 2) })
       </script>`
    ),
    [
      'Yes',
      'No',
      'Not configured',
      'MODIFIED BY',
      'Yes',
      'No',
      'Concepts',
      'Activity',
    ]
  )
})

// Acronyms read the same in both languages (RULES: ID, UID and the like stay in Latin letters), and so do the
// product's name and the export file formats (the SoA export menus offer CSV, EXCEL and DOCX).
const ACRONYMS = ['UID', 'StudyBuilder', 'CSV', 'EXCEL', 'DOCX']

test('finished PLAN-42 screens take every interface text from the catalogs', () => {
  for (const file of FINISHED) {
    const found = hardCodedText(readFileSync(new URL(file, SRC), 'utf8'))
      // Icon names are not interface text.
      .filter((text) => !/^mdi-[a-z-]+$/.test(text))
      .filter((text) => !ACRONYMS.includes(text))
    assert.deepEqual(found, [], file)
  }
})

// A message looked up once, when a component's setup or a module runs, keeps the language of that moment: a
// header list or an action menu built that way stays in the old language after the user changes it. Returns
// the line of every translation call made outside a function, getter or computed.
const FUNCTIONS = new Set([
  'ArrowFunctionExpression',
  'FunctionExpression',
  'FunctionDeclaration',
  'ObjectMethod',
  'ClassMethod',
])
function setupTimeMessages(source, path) {
  let code = source
  let offset = 0
  if (path.endsWith('.vue')) {
    const block = parse(source).descriptor.scriptSetup
    if (!block) return []
    code = block.content
    offset = block.loc.start.line - 1
  }
  const found = []
  let depth = 0
  walk(babelParse(code, { sourceType: 'module' }), {
    enter(node) {
      if (FUNCTIONS.has(node.type)) depth += 1
      const callee = node.type === 'CallExpression' ? node.callee : null
      const name =
        callee?.type === 'Identifier'
          ? callee.name
          : callee?.type === 'MemberExpression'
            ? callee.property.name
            : null
      if (depth === 0 && ['t', '$t', 'tc', 'te'].includes(name)) {
        found.push(node.loc.start.line + offset)
      }
    },
    leave(node) {
      if (FUNCTIONS.has(node.type)) depth -= 1
    },
  })
  return found
}

test('the check finds a message looked up once when setup runs', () => {
  const sfc = `<template><p>{{ $t('a') }}</p></template>
<script setup>
const { t } = useI18n()
const headers = [{ title: t('b') }]
const live = computed(() => [{ title: t('c') }])
function open() { return t('d') }
const tab = { get title() { return i18n.t('e') } }
const once = i18n.t('f')
</script>`
  assert.deepEqual(setupTimeMessages(sfc, 'x.vue'), [4, 8])
  assert.deepEqual(
    setupTimeMessages(
      `export const all = i18n.t('g')\nexport const f = () => i18n.t('h')`,
      'x.js'
    ),
    [1]
  )
})

test('screens that reword live look up no message when setup runs', () => {
  for (const file of LIVE_LANGUAGE) {
    assert.deepEqual(
      setupTimeMessages(readFileSync(new URL(file, SRC), 'utf8'), file),
      [],
      file
    )
  }
})

// The Options API counterpart: data() runs once, when the component is created, so a message looked up there
// (a stepper's step titles, a table's headers) keeps the language of that moment. Returns the line of every
// translation call inside the data() of a component's default export.
const DATA_KEYS = new Set(['ObjectMethod', 'ObjectProperty'])
function dataTimeMessages(source) {
  const block = parse(source).descriptor.script
  if (!block) return []
  const offset = block.loc.start.line - 1
  const found = []
  let component = null
  let depth = 0
  const isData = (node, parent) =>
    parent === component &&
    DATA_KEYS.has(node.type) &&
    node.key?.name === 'data'
  walk(babelParse(block.content, { sourceType: 'module' }), {
    enter(node, parent) {
      if (node.type === 'ExportDefaultDeclaration') {
        const declaration = node.declaration
        component =
          declaration.type === 'CallExpression'
            ? declaration.arguments[0]
            : declaration
      }
      if (isData(node, parent)) depth += 1
      const callee = node.type === 'CallExpression' ? node.callee : null
      const name =
        callee?.type === 'Identifier'
          ? callee.name
          : callee?.type === 'MemberExpression'
            ? callee.property.name
            : null
      if (depth > 0 && ['t', '$t', 'tc', 'te'].includes(name)) {
        found.push(node.loc.start.line + offset)
      }
    },
    leave(node, parent) {
      if (isData(node, parent)) depth -= 1
    },
  })
  return found
}

test('the check finds a message looked up once in data()', () => {
  const sfc = `<template><p /></template>
<script>
export default {
  data() {
    return { steps: [{ title: this.$t('a') }], n: 1 }
  },
  computed: { live() { return [{ title: this.$t('b') }] } },
  methods: { open() { return this.$t('c') } },
}
</script>`
  assert.deepEqual(dataTimeMessages(sfc), [5])
  assert.deepEqual(
    dataTimeMessages(
      `<script>\nexport default defineComponent({ data: () => ({ x: this.$t('d') }) })\n</script>`
    ),
    [2]
  )
})

test('screens that reword live look up no message in data()', () => {
  for (const file of LIVE_LANGUAGE.filter((path) => path.endsWith('.vue'))) {
    assert.deepEqual(
      dataTimeMessages(readFileSync(new URL(file, SRC), 'utf8')),
      [],
      file
    )
  }
})

// A Cypress hook is a stable name: one bound to a translated message or to a label drawn from one changes value
// when the reader chooses Japanese, and the end-to-end features that select it by its English value stop finding it.
// Returns every data-cy binding that calls a translation function or reads a label.
function translatedHooks(source) {
  return [...source.matchAll(/\s:data-cy="([^"]*)"/g)]
    .map(([, binding]) => binding)
    .filter(
      (binding) =>
        /(?:\$t|\$tc|\$te|\bt|\btc|\bte)\(/.test(binding) ||
        /\.label\b/.test(binding)
    )
}

test('the check finds a Cypress hook bound to a translated message', () => {
  assert.deepEqual(
    translatedHooks(
      `<template><v-btn :data-cy="$t('A.copy')" /><v-radio :data-cy="'radio-' + option.label" />
       <v-text-field :data-cy="cypressHook(key)" data-cy="Copy item" :data-cy="\`row-\${index}\`" /></template>`
    ),
    ["$t('A.copy')", "'radio-' + option.label"]
  )
})

// Still to do: the row actions menu names each action's hook by its label, which every table words through the
// catalog; a stable hook needs a code from each of the tables that build the actions.
const HOOKS_TO_DO = ['components/tools/ActionsMenu.vue']

test('no Cypress hook is bound to a translated message', () => {
  const found = readdirSync(SRC, { recursive: true })
    .map((file) => String(file).replace(/\\/g, '/'))
    .filter((file) => file.endsWith('.vue') && !HOOKS_TO_DO.includes(file))
    .flatMap((file) =>
      translatedHooks(readFileSync(new URL(file, SRC), 'utf8')).map(
        (binding) => `${file}: ${binding}`
      )
    )
  assert.deepEqual(found, [])
})

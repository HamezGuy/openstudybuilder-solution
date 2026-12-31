const MANUAL = 'Manual'
const FULL = 'Study with cohorts, branches and subpopulations'
// The cohort source variables a study may record. The value is what the
// backend stores and stays the same in every interface language; the title
// key words the choice for the reader.
const SOURCE_VARIABLES = [
  { value: 'Cohort', titleKey: 'CohortsStepper.source_variable_cohort' },
  { value: 'Subgroup', titleKey: 'CohortsStepper.source_variable_subgroup' },
  { value: 'Stratum', titleKey: 'CohortsStepper.source_variable_stratum' },
]

export default {
  MANUAL,
  FULL,
  SOURCE_VARIABLES,
}

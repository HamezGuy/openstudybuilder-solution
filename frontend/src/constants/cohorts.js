const MANUAL = 'Manual'
const FULL = 'Study with cohorts, branches and subpopulations'
// Sentinel for the "Select from studies" creation method. It is NOT a design
// class and must never be sent to the backend as one (it is saved as MANUAL).
const SELECT = 'SelectFromStudies'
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
  SELECT,
  SOURCE_VARIABLES,
}

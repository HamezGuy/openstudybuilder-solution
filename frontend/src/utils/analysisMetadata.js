const fixedTimeFields = new Set(['AVISIT1', 'AVISIT1N', 'AVISIT2', 'AVISIT2N'])

// What a cell without a value says, by code: an untimed visit's day and week are not fixed, anything else is not
// configured. The screen words the code through its catalog (AnalysisMetadataTable.value_not_fixed and
// .value_not_configured); without a wording the English below is used, as before.
export const ANALYSIS_METADATA_GAP_ENGLISH = {
  not_fixed: 'Not fixed',
  not_configured: 'Not configured',
}

// The code for a missing value of the given column, or null when the cell has a value (0 and false are values).
export function analysisMetadataGap(item, key) {
  const value = item[key]
  if (value !== null && value !== undefined && value !== '') return null
  return item.TIMING_MODE === 'UNTIMED' && fixedTimeFields.has(key)
    ? 'not_fixed'
    : 'not_configured'
}

export function analysisMetadataValue(
  item,
  key,
  word = (gap) => ANALYSIS_METADATA_GAP_ENGLISH[gap]
) {
  const gap = analysisMetadataGap(item, key)
  return gap ? word(gap) : item[key]
}

export function analysisMetadataRowKey(type, item) {
  return JSON.stringify([
    type,
    item.STUDYID ?? item.STUDYID_FLOWCHART ?? item.STUDYID_OBJ,
    item.SOURCE_SCHEDULE_UID ?? item.SOURCE_VISIT_UID,
    item.SOURCE_ACTIVITY_UID,
    item.AVISITN,
    item.PARAMCD,
    item.PARAMN,
    item.OBJTV,
    item.ENDPNT,
    item.TMFRM,
  ])
}

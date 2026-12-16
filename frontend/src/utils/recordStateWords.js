import { i18n } from '@/plugins/i18n'

// The API's own codes for a record's state, a study's state, a study activity instance's review state and a
// background job (clinical_mdr_api LibraryItemStatus, StudyStatus, StudyActivityInstanceState and JobStatus;
// standards_import job and finding statuses). Only what is drawn is worded: filters, requests and saved records
// keep the code.
const KEYS = Object.freeze({
  Draft: 'RecordStates.draft',
  Final: 'RecordStates.final',
  Retired: 'RecordStates.retired',
  DRAFT: 'RecordStates.draft',
  RELEASED: 'RecordStates.released',
  LOCKED: 'RecordStates.locked',
  DELETED: 'RecordStates.deleted',
  Reviewed: 'RecordStates.reviewed',
  'Review needed': 'RecordStates.review_needed',
  'Review not needed': 'RecordStates.review_not_needed',
  'Add instance': 'RecordStates.add_instance',
  'Remove instance': 'RecordStates.remove_instance',
  'Not applicable': 'RecordStates.not_applicable',
  RUNNING: 'RecordStates.running',
  COMPLETED: 'RecordStates.completed',
  SUCCEEDED: 'RecordStates.succeeded',
  FAILED: 'RecordStates.failed',
  OPEN: 'RecordStates.open',
  RESOLVED: 'RecordStates.resolved',
  AUTO_RESOLVED: 'RecordStates.auto_resolved',
  IGNORED: 'RecordStates.ignored',
})

// English shows the code as read. Japanese words the codes above and shows any other value as read.
export function recordStateWord(code) {
  return i18n.locale.value === 'ja' && Object.hasOwn(KEYS, code)
    ? i18n.t(KEYS[code])
    : code
}

// A column that holds one of these codes, by the key its filter is stored under.
export function isRecordStateColumn(key) {
  return /(^|[._])(status|state)$/.test(String(key ?? ''))
}

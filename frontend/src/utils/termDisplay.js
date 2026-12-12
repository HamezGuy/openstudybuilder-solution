/**
 * Native CT terms and dictionary terms use different name properties. A term without a name keeps its identity:
 * the fallback names it by its uid. Pass the interface's `t` to word the fallback in the interface language; without
 * it the fallback stays in English, as before.
 */
export function termDisplayName(term, t) {
  for (const value of [term?.sponsor_preferred_name, term?.name]) {
    if (typeof value === 'string' && value.trim()) return value
  }
  if (term?.term_uid)
    return t
      ? t('CTTermDisplay.term_unavailable', { uid: term.term_uid })
      : `Term unavailable (${term.term_uid})`
  return t ? t('Workspace.not_configured') : 'Not configured'
}

export function hasMetadataValue(value) {
  if (value == null) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'string') return value.trim().length > 0
  return true
}

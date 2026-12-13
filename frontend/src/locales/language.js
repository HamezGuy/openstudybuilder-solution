// Only UI locales are normalized. ODM payload tags and authored captions stay intact.
export function uiLocale(value) {
  return /^ja(?:-JP)?$/i.test(value) ? 'ja' : 'en'
}

export const languageNames = Object.freeze({ en: 'English', ja: '日本語' })
export const launchLanguageKey = 'accuratrials.uiLocale'

export function launchLocale(storage) {
  const key = launchLanguageKey
  try {
    const hint = storage.getItem(key)
    storage.removeItem(key)
    return ['en', 'ja'].includes(hint) ? hint : undefined
  } catch {
    // Storage can be denied in an embedded or private session.
    return undefined
  }
}

// The interface language, in order: the Command Center launch hand-off (a choice the reader made there, for this
// navigation only), the stored preference (the signed-in account's, else the global default), then English.
// The browser's own language is never read: nobody sees Japanese without choosing it.
export function preferenceLocale({ preferences }, launch) {
  return uiLocale(launch ?? preferences?.language)
}

export function displayText(rows, kind, locale) {
  const matching = (rows ?? []).filter((row) => row.text_type === kind)
  const find = (tags) =>
    matching.find((row) => tags.includes(row.language) && row.text?.trim())
      ?.text
  return (locale === 'ja' && find(['ja', 'jpn'])) || find(['en', 'eng']) || ''
}

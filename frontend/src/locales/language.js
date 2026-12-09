// Only UI locales are normalized. ODM payload tags and authored captions stay intact.
export function uiLocale(value) {
  return /^ja(?:-JP)?$/i.test(value) ? 'ja' : 'en'
}

export function launchLocale(storage) {
  const key = 'accuratrials.uiLocale'
  try {
    const hint = storage.getItem(key)
    storage.removeItem(key)
    return ['en', 'ja'].includes(hint) ? hint : undefined
  } catch {
    // Storage can be denied in an embedded or private session.
    return undefined
  }
}

export function preferenceLocale({ preferences }, launch, browser) {
  return uiLocale(launch ?? preferences?.language ?? browser)
}

export function displayText(rows, kind, locale) {
  const matching = (rows ?? []).filter((row) => row.text_type === kind)
  const find = (tags) =>
    matching.find((row) => tags.includes(row.language) && row.text?.trim())
      ?.text
  return (locale === 'ja' && find(['ja', 'jpn'])) || find(['en', 'eng']) || ''
}

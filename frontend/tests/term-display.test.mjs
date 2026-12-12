import test from 'node:test'
import assert from 'node:assert/strict'
import { termDisplayName, hasMetadataValue } from '../src/utils/termDisplay.js'

test('native dictionary names are displayed in the population summary', () => {
  assert.equal(
    termDisplayName({ term_uid: 'DictionaryTerm_7', name: 'COVID-19' }),
    'COVID-19'
  )
  assert.equal(
    termDisplayName({
      term_uid: 'CT_1',
      sponsor_preferred_name: 'Observational',
    }),
    'Observational'
  )
})

test('missing terminology retains its identity instead of a blank or exception', () => {
  assert.equal(termDisplayName(null), 'Not configured')
  assert.equal(
    termDisplayName({
      term_uid: 'CT_1',
      sponsor_preferred_name: null,
      date_conflict: true,
    }),
    'Term unavailable (CT_1)'
  )
})

// PLAN-42: given the interface's translator, the fallback follows the interface language; a term's own name is
// never translated. English reads as before.
test('the fallback for a term without a name follows the interface language', async () => {
  const { createI18n } = await import('vue-i18n')
  const { readFileSync } = await import('node:fs')
  const catalog = (language) =>
    JSON.parse(
      readFileSync(
        new URL(`../src/locales/${language}/app.json`, import.meta.url),
        'utf8'
      )
    )
  const [en, ja] = [catalog('en'), catalog('ja')]
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: { en, ja },
  }).global
  const t = (...args) => i18n.t(...args)
  const unnamed = { term_uid: 'CT_1', sponsor_preferred_name: null }
  assert.equal(termDisplayName(null, t), ja.Workspace.not_configured)
  assert.equal(
    termDisplayName(unnamed, t),
    ja.CTTermDisplay.term_unavailable.replace('{uid}', 'CT_1')
  )
  assert.notEqual(termDisplayName(unnamed, t), termDisplayName(unnamed))
  assert.equal(
    termDisplayName(
      { term_uid: 'CT_2', sponsor_preferred_name: 'Screening' },
      t
    ),
    'Screening'
  )
  i18n.locale.value = 'en'
  assert.equal(termDisplayName(null, t), termDisplayName(null))
  assert.equal(termDisplayName(unnamed, t), termDisplayName(unnamed))
  assert.equal(termDisplayName(unnamed, t), 'Term unavailable (CT_1)')
})

test('zero and false remain real metadata, while null and empty selections are missing', () => {
  for (const value of [0, false, 'COVID-19', [{ name: 'Observational' }]]) {
    assert.equal(hasMetadataValue(value), true)
  }
  for (const value of [null, undefined, '', '  ', []]) {
    assert.equal(hasMetadataValue(value), false)
  }
})

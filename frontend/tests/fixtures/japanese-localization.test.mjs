import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createI18n } from 'vue-i18n'
import {
  displayText,
  launchLocale,
  preferenceLocale,
  uiLocale,
} from '../../src/locales/language.js'

function readCatalog(path) {
  return JSON.parse(
    readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8')
  )
}

function messages(locale) {
  return {
    ...readCatalog(`locales/${locale}/app.json`),
    ...readCatalog(`locales/${locale}/api.json`),
    ...readCatalog(`extensions/hello/locales/${locale}/app.json`),
  }
}

test('every supplied Japanese core, API and extension message has a source and the same parameters', () => {
  // The names a message uses; Japanese word order may use a name a different number of times.
  const parameters = (s) =>
    [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort()
  function compare(original, translated, path = '') {
    for (const [key, value] of Object.entries(translated)) {
      const slot = path + '.' + key
      assert.ok(Object.hasOwn(original, key), slot)
      if (typeof value === 'object') compare(original[key], value, slot)
      else {
        assert.ok(value.trim(), slot)
        assert.deepEqual(parameters(value), parameters(original[key]), slot)
      }
    }
  }
  const en = messages('en')
  const ja = messages('ja')
  compare(en, ja)
  for (const group of [
    'CRFItems',
    'CRFItemGroups',
    'CRFForms',
    'CRFTranslatedTexts',
    'UserPreferencesView',
    'GlobalPreferencesView',
    'PreferenceField',
    'HelloExtension',
  ]) {
    assert.deepEqual(
      Object.keys(ja[group]).sort(),
      Object.keys(en[group]).sort(),
      group
    )
  }
  // A message that exists only in English falls back to the bundled English.
  const englishOnly = 'Synthetic message that has no Japanese'
  const { global } = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    missingWarn: false,
    fallbackWarn: false,
    messages: { en: { ...en, Probe: { english_only: englishOnly } }, ja },
  })
  assert.equal(
    global.t('api.fields.body,translated_texts,a,language', { a: 2 }),
    '翻訳2の言語'
  )
  assert.equal(global.t('HelloExtension.menu_label'), 'サンプル拡張機能')
  assert.equal(global.t('UserPreferencesView.title'), '個人設定')
  assert.equal(global.t('Probe.english_only'), englishOnly)
  assert.notEqual(
    global.t('Library.codelist_description'),
    en.Library.codelist_description
  )
  global.locale.value = 'en'
  assert.equal(global.t('UserPreferencesView.title'), 'My Preferences')
})

test('launch language is consumed once and never replaces the account or another user', () => {
  const fake = new Map([['accuratrials.uiLocale', 'ja']])
  const storage = {
    getItem: (key) => fake.get(key),
    removeItem: (key) => fake.delete(key),
  }
  const account = {
    preferences: { language: 'en' },
    overrides: { language: 'ja' },
  }
  assert.equal(preferenceLocale(account, launchLocale(storage), 'en'), 'ja')
  assert.equal(preferenceLocale(account, launchLocale(storage), 'ja'), 'en')
  assert.equal(preferenceLocale({}, undefined, 'ja-JP'), 'ja')
  assert.equal(uiLocale('invalid'), 'en')
  fake.set('accuratrials.uiLocale', 'invalid')
  assert.equal(launchLocale(storage), undefined)
  assert.equal(fake.size, 0)
  assert.equal(
    launchLocale({
      getItem: () => {
        throw new Error('denied')
      },
    }),
    undefined
  )
})

test('CRF selection resolves Japanese by text type and keeps authored content intact', () => {
  const rows = Object.freeze([
    { language: 'eng', text_type: 'Question', text: 'Priority?' },
    { language: 'jpn', text_type: 'Question', text: '優先度は？' },
    { language: 'en', text_type: 'Description', text: 'Description' },
  ])
  assert.equal(displayText(rows, 'Question', 'ja'), '優先度は？')
  assert.equal(displayText(rows, 'Description', 'ja'), 'Description')
  assert.equal(displayText(rows, 'Question', 'en'), 'Priority?')
  assert.equal(displayText(rows, 'osb:DesignNotes', 'ja'), '')
})

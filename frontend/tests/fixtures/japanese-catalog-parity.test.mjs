// PLAN-42 Japanese catalog parity. Every Japanese core, API and extension message must have an English
// source and keep its vue-i18n syntax: named and list placeholders, linked messages, literal escapes,
// markup and plural choices. Messages are compiled and rendered with the vue-i18n the application uses.
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createI18n } from 'vue-i18n'

// The message compiler vue-i18n itself uses (vue-i18n -> @intlify/core-base -> @intlify/message-compiler),
// resolved through that chain rather than declared as a separate dependency.
const fromVueI18n = createRequire(
  createRequire(import.meta.url).resolve('vue-i18n')
)
const { baseCompile } = createRequire(
  fromVueI18n.resolve('@intlify/core-base')
)('@intlify/message-compiler')

const SRC = new URL('../../src/', import.meta.url)
const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'))
const EXCEPTIONS = readJson(
  new URL('./japanese-catalog-exceptions.json', import.meta.url)
)
const IDENTICAL = new Set(Object.values(EXCEPTIONS.identical).flat())
const LITERAL_ESCAPES = new Set(EXCEPTIONS.literal_escapes.keys)

// The catalogs src/plugins/i18n.js merges: core app and API messages, then each extension's locales.
function loadCatalogs() {
  const list = [
    { name: 'app', en: 'locales/en/app.json', ja: 'locales/ja/app.json' },
    { name: 'api', en: 'locales/en/api.json', ja: 'locales/ja/api.json' },
  ]
  for (const extension of readdirSync(new URL('extensions/', SRC))) {
    const dir = `extensions/${extension}/locales/ja/`
    if (!existsSync(new URL(dir, SRC))) continue
    for (const file of readdirSync(new URL(dir, SRC))) {
      if (!file.endsWith('.json')) continue
      list.push({
        name: `${extension}/${file.slice(0, -'.json'.length)}`,
        en: `extensions/${extension}/locales/en/${file}`,
        ja: `${dir}${file}`,
      })
    }
  }
  return list.map((c) => ({
    ...c,
    enMessages: readJson(new URL(c.en, SRC)),
    jaMessages: readJson(new URL(c.ja, SRC)),
  }))
}
const catalogs = loadCatalogs()

function leaves(node, path = [], out = []) {
  for (const [key, value] of Object.entries(node)) {
    const next = [...path, key]
    if (value !== null && typeof value === 'object') leaves(value, next, out)
    else out.push({ path: next, value })
  }
  return out
}
const at = (node, path) =>
  path.reduce((n, key) => (n == null ? undefined : n[key]), node)
const idOf = (catalog, path) => `${catalog.name}:${path.join('.')}`

// The English of the listed keys means @ and | literally; the Japanese writes them as {'@'} and {'|'}.
const escapeLiterals = (source) =>
  source.replace(/@(?![.:])/g, "{'@'}").replace(/(?<!')\|(?!')/g, "{'|'}")

const analysed = new Map()
function analyse(source) {
  if (analysed.has(source)) return analysed.get(source)
  const errors = []
  const { ast } = baseCompile(source, {
    jit: true,
    location: false,
    onError: (error) => errors.push(error.code),
  })
  const found = {
    errors,
    cases: 1,
    named: new Set(),
    list: new Set(),
    linked: [],
    literals: [],
  }
  const visit = (node) => {
    if (node === null || typeof node !== 'object') return
    if (node.type === 1) found.cases = node.cases.length
    if (node.type === 4) found.named.add(node.key)
    if (node.type === 5) found.list.add(node.index)
    if (node.type === 6)
      found.linked.push(
        `${node.modifier?.value ?? ''}:${node.key?.value ?? node.key?.key ?? node.key?.index}`
      )
    if (node.type === 9) found.literals.push(node.value)
    for (const value of Object.values(node)) visit(value)
  }
  visit(ast)
  found.linked.sort()
  found.literals.sort()
  analysed.set(source, found)
  return found
}
const markup = (source) =>
  [...source.matchAll(/<\/?[a-zA-Z][^>]*>/g)]
    .map((m) => m[0].replace(/\s+/g, ' '))
    .sort()
const sorted = (set) => [...set].sort()
// The compiler silently drops a trailing unmatched brace, so count the braces left in the source once the
// placeholders ({name}, {0}) and literal escapes ({'@'}) are removed. Japanese word order may use a
// placeholder a different number of times than the English, so the placeholders themselves are not counted.
const braces = (source) => {
  const rest = source.replace(/\{\s*(?:[A-Za-z_]\w*|\d+|'[^']*')\s*\}/g, '')
  return [/\{/g, /\}/g].map((re) => rest.match(re)?.length ?? 0)
}

// Merged like the application: core app, then API, then extension messages.
function appMessages(language) {
  const merged = {}
  for (const c of catalogs) {
    Object.assign(merged, language === 'en' ? c.enMessages : c.jaMessages)
  }
  return merged
}
const dummyValues = (names) =>
  Object.fromEntries(
    [...names]
      .filter((name) => name !== 'count' && name !== 'n')
      .map((name) => [name, `‹${name}›`])
  )

test('every Japanese catalog is valid JSON and every Japanese key has an English source', () => {
  assert.ok(catalogs.some((c) => c.name === 'hello/app'))
  for (const c of catalogs) {
    for (const { path, value } of leaves(c.jaMessages)) {
      const id = idOf(c, path)
      assert.equal(typeof value, 'string', `${id} must be a string`)
      assert.equal(
        typeof at(c.enMessages, path),
        'string',
        `${id} has no English source`
      )
      assert.ok(value.trim(), `${id} is empty`)
    }
  }
})

test('Japanese messages keep the placeholders, links, literal escapes, markup and plural choices of the English', () => {
  for (const c of catalogs) {
    for (const { path, value } of leaves(c.jaMessages)) {
      const id = idOf(c, path)
      let english = at(c.enMessages, path)
      if (LITERAL_ESCAPES.has(id)) {
        const misread = analyse(english)
        assert.ok(
          misread.errors.length > 0 || misread.cases > 1,
          `${id}: the English no longer misreads @ or |; remove it from literal_escapes`
        )
        english = escapeLiterals(english)
      }
      const en = analyse(english)
      const ja = analyse(value)
      assert.deepEqual(ja.errors, [], `${id} does not compile: ${value}`)
      assert.deepEqual(en.errors, [], `${id}: the English does not compile`)
      assert.deepEqual(
        sorted(ja.named),
        sorted(en.named),
        `${id} named placeholders`
      )
      assert.deepEqual(
        sorted(ja.list),
        sorted(en.list),
        `${id} list placeholders`
      )
      assert.deepEqual(ja.linked, en.linked, `${id} linked messages`)
      assert.deepEqual(ja.literals, en.literals, `${id} literal escapes`)
      assert.equal(ja.cases, en.cases, `${id} plural choices`)
      assert.deepEqual(braces(value), braces(english), `${id} braces`)
      assert.deepEqual(markup(value), markup(english), `${id} markup`)
    }
  }
})

test('Japanese differs from the English except for the listed exceptions', () => {
  const identical = []
  for (const c of catalogs) {
    for (const { path, value } of leaves(c.jaMessages)) {
      if (value === at(c.enMessages, path)) identical.push(idOf(c, path))
    }
  }
  assert.deepEqual(
    identical.filter((id) => !IDENTICAL.has(id)),
    [],
    'translate these messages or list them in japanese-catalog-exceptions.json'
  )
  assert.deepEqual(
    [...IDENTICAL].filter((id) => !identical.includes(id)),
    [],
    'these exceptions are no longer identical to the English'
  )
})

// Source files the application ships, for the checks of text it sends to the server.
function sourceFiles(dir = SRC, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) sourceFiles(new URL(`${entry.name}/`, dir), out)
    else if (/\.(vue|js)$/.test(entry.name))
      out.push({
        file: new URL(entry.name, dir).pathname,
        text: readFileSync(new URL(entry.name, dir), 'utf8'),
      })
  }
  return out
}

// Comparing the catalogs alone misses a panel or notification whose key is
// absent in both. The help component resolves two messages per item.
test('literal interface messages and help panel titles and descriptions resolve in both languages', () => {
  const messages = ['enMessages', 'jaMessages'].map((language) =>
    Object.assign({}, ...catalogs.map((catalog) => catalog[language]))
  )
  const missing = new Set()
  for (const { file, text } of sourceFiles()) {
    function check(key) {
      if (messages.some((catalog) => !at(catalog, key.split('.')))) {
        missing.add(`${file}: ${key}`)
      }
    }
    const literal =
      /(?:\b(?:t|tc)|\$t|\$tc)\(\s*['"`]([a-zA-Z_][\w.]*\.[\w.]+)['"`](?!\s*\+)/g
    for (const [, key] of text.matchAll(literal)) check(key)
    const groups =
      /\b\w*[hH]elpItems\s*[:=]\s*(?:computed\(\(\)\s*=>[^[]*|ref\()?\[([^\]]*)\]/g
    for (const [, items] of text.matchAll(groups)) {
      for (const [, key] of items.matchAll(/['"]([\w.]+\.[\w.]+)['"]/g)) {
        check(key)
        check('_help.' + key)
      }
    }
  }
  assert.deepEqual([...missing], [])
})

test('a change description the client stores comes from a message that stays English', () => {
  const [serverBound] = Object.entries(EXCEPTIONS.identical)
    .filter(([group]) => group.includes('server'))
    .map(([, keys]) => new Set(keys))
  assert.ok(serverBound?.size > 0)
  const stored = /change_description\s*[:=]\s*(?:this\.)?\$?t\(\s*'([^']+)'/g
  const found = []
  for (const { file, text } of sourceFiles()) {
    for (const match of text.matchAll(stored)) {
      found.push(match[1])
      assert.ok(
        serverBound.has(`app:${match[1]}`),
        `${file} stores the text of ${match[1]} as a change description; keep it English and list it with the text sent to the server`
      )
    }
  }
  assert.ok(found.length > 10, `only ${found.length} stored defaults found`)
})

// PLAN-42 term base revision 2 (Command Center docs/plans/evidence/PLAN-42/terms-ja.md): a draft is 下書き and the
// English subject is 被験者, as in the EDC.
test('the Japanese catalogs avoid wording the PLAN-42 term base retired', () => {
  const retired = [
    '症例報告書',
    '草案',
    'ドラフト',
    'サインイン',
    'ランダム化',
    '紐づけ',
    '訪問',
    'ビジット',
    '標準の開発担当者',
    'あなた',
    '御社',
    '弊社',
    '準拠',
    '適合',
  ]
  for (const c of catalogs) {
    for (const { path, value } of leaves(c.jaMessages)) {
      for (const word of retired) {
        assert.ok(!value.includes(word), `${idOf(c, path)} uses ${word}`)
      }
    }
  }
})

// PLAN-42 draft term base: a label whose whole English is one of these reads the same Japanese everywhere.
const TERM_BASE = {
  'registry identifier': '試験登録番号',
  'registry identifiers': '試験登録番号',
  unavailable: '利用不可',
  'record type': 'レコードの種類',
  'audit trail': '監査証跡',
  draft: '下書き',
  visit: '来院',
  visits: '来院',
  'study arm': '試験群',
  'study arms': '試験群',
  arms: '試験群',
  epoch: 'エポック',
  epochs: 'エポック',
  protocol: '治験実施計画書',
  sponsor: '治験依頼者',
  codelist: 'コードリスト',
  'code list': 'コードリスト',
  form: 'フォーム',
  forms: 'フォーム',
  'item group': '項目グループ',
  'item groups': '項目グループ',
  activity: '活動',
  activities: '活動',
  objective: '目的',
  objectives: '目的',
  endpoint: '評価項目',
  endpoints: '評価項目',
}

test('short labels follow the PLAN-42 term base', () => {
  let checked = 0
  for (const c of catalogs) {
    for (const { path, value } of leaves(c.jaMessages)) {
      if (path[0] === '_help') continue
      const english = at(c.enMessages, path)
        .trim()
        .toLowerCase()
        .replace(/[:*]$/, '')
        .trim()
      if (!Object.hasOwn(TERM_BASE, english)) continue
      assert.equal(
        value.replace(/[：:]$/, ''),
        TERM_BASE[english],
        idOf(c, path)
      )
      checked++
    }
  }
  assert.ok(checked > 50, `only ${checked} labels checked`)
})

test('every pluralised message renders for 0, 1 and 5 in English and Japanese', () => {
  const { global } = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    warnHtmlMessage: false,
    missingWarn: false,
    fallbackWarn: false,
    messages: { en: appMessages('en'), ja: appMessages('ja') },
  })
  const pluralised = []
  for (const c of catalogs) {
    for (const { path } of leaves(c.jaMessages)) {
      const id = idOf(c, path)
      if (LITERAL_ESCAPES.has(id)) continue
      const english = analyse(at(c.enMessages, path))
      if (english.cases > 1) pluralised.push({ id, path, english })
    }
  }
  assert.ok(pluralised.length > 0)
  for (const { id, path, english } of pluralised) {
    const key = path.join('.')
    const values = dummyValues(english.named)
    for (const n of [0, 1, 5]) {
      const en = global.t(key, values, { plural: n, locale: 'en' })
      const ja = global.t(key, values, { plural: n, locale: 'ja' })
      for (const [language, text] of [
        ['en', en],
        ['ja', ja],
      ]) {
        assert.equal(typeof text, 'string')
        assert.ok(text.trim(), `${id} ${language} ${n} is empty`)
        assert.doesNotMatch(text, /[{}|]/, `${id} ${language} ${n}: ${text}`)
      }
      if (en.includes(String(n)))
        assert.ok(ja.includes(String(n)), `${id} ${n}: ${ja}`)
      for (const value of Object.values(values)) {
        if (en.includes(value))
          assert.ok(ja.includes(value), `${id} ${n} lost ${value}: ${ja}`)
      }
      if (!IDENTICAL.has(id)) assert.notEqual(ja, en, `${id} ${n} fell back`)
    }
  }
})

test('every Japanese message renders as a production build renders it', () => {
  // Production builds throw on message compilation errors instead of logging them.
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const { global } = createI18n({
      legacy: false,
      locale: 'ja',
      fallbackLocale: 'en',
      warnHtmlMessage: false,
      missingWarn: false,
      fallbackWarn: false,
      messages: { en: appMessages('en'), ja: appMessages('ja') },
    })
    let rendered = 0
    for (const c of catalogs) {
      for (const { path, value } of leaves(c.jaMessages)) {
        const values = dummyValues(analyse(value).named)
        const text = global.t(path.join('.'), values, { plural: 5 })
        assert.ok(text.trim(), `${idOf(c, path)} rendered empty`)
        assert.doesNotMatch(text, /[{}]/, `${idOf(c, path)}: ${text}`)
        if (LITERAL_ESCAPES.has(idOf(c, path))) {
          const literals = escapeLiterals(at(c.enMessages, path))
          for (const token of ['@', '|']) {
            if (literals.includes(`{'${token}'}`))
              assert.ok(text.includes(token), `${idOf(c, path)} lost ${token}`)
          }
        }
        rendered++
      }
    }
    assert.ok(rendered > 0)
  } finally {
    process.env.NODE_ENV = previous
  }
})

test('API error messages show the field label and server values as given', () => {
  const { global } = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    missingWarn: false,
    fallbackWarn: false,
    messages: { en: appMessages('en'), ja: appMessages('ja') },
  })
  const api = catalogs.find((c) => c.name === 'api')
  const errors = Object.entries(api.jaMessages.api.errors)
  assert.ok(errors.length > 100)
  for (const [code, template] of errors) {
    const values = Object.fromEntries(
      [...analyse(template).named].map((name) => [name, `<${name}&"値">`])
    )
    const text = global.t(`api.errors.${code}`, values)
    for (const value of Object.values(values)) {
      assert.ok(
        text.includes(value),
        `api.errors.${code} lost ${value}: ${text}`
      )
    }
    assert.match(text, /[぀-ヿ㐀-鿿]/u, `api.errors.${code}`)
  }
  // A field label composed from the Japanese segments, as errorHandler.js resolves it.
  assert.equal(
    global.t('api.fields.body,translated_texts,a,language', { a: 2 }),
    '翻訳テキスト2の言語'
  )
})

test('a message missing from Japanese falls back to the bundled English', () => {
  const { global } = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    missingWarn: false,
    fallbackWarn: false,
    messages: {
      en: { ...appMessages('en'), Probe: { only_english: 'English only' } },
      ja: appMessages('ja'),
    },
  })
  assert.equal(global.t('Probe.only_english'), 'English only')
  assert.equal(global.t('_global.save'), '保存')
})

test('all English messages have a Japanese catalog entry', (t) => {
  for (const c of catalogs) {
    const english = leaves(c.enMessages)
    const missing = english
      .filter(({ path }) => typeof at(c.jaMessages, path) !== 'string')
      .map(({ path }) => idOf(c, path))
    t.diagnostic(
      `${c.name}: ${english.length - missing.length} of ${english.length} English messages have Japanese, ${missing.length} do not` +
        (missing.length ? ` (${missing.slice(0, 10).join(', ')})` : '')
    )
    assert.deepEqual(
      missing,
      [],
      'New interface messages require Japanese translations'
    )
  }
})

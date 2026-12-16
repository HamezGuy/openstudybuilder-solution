import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { chromium, expect } from '@playwright/test'

// PLAN-42: the column filters of every library and study table. A choice shows interface words in the current
// language (the "(none/blank)" choice of the terms table, Yes and No of a boolean column), while the value the
// filter sends and compares stays the same in every language. Values read from the server are shown as read.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const words = (messages) => ({
  none: messages._global.none,
  yes: messages._global.yes,
  no: messages._global.no,
  codelists: messages.TermsView.codelist_names,
})
const NO_CODELIST = '(none/blank)'
const CODELIST = 'Codelist "B" & C'

async function startServer(t) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const prelude = `
    import 'vuetify/styles'
    import { createApp, h } from 'vue'
    import { createI18n } from 'vue-i18n'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import en from '/src/locales/en/app.json'
    import ja from '/src/locales/ja/app.json'
    const i18n = createI18n({ legacy: false, locale: 'ja', fallbackLocale: 'en', warnHtmlMessage: false, messages: { en, ja } })
    window.fixture = { i18n, reads: [], emitted: [] }
    const vuetify = createVuetify({ components, directives })
    // The application's global rule for filter fields (src/styles/global.scss).
    document.head.insertAdjacentHTML('beforeend', '<style>.filterAutocompleteLabel { min-width: 200px !important; }</style>')
  `
  // Two filters as NNTable draws them: a column with a fixed no-codelist choice, and a boolean column.
  const filters = `${prelude}
    import FilterAutocomplete from '/src/components/tools/FilterAutocomplete.vue'
    const t = i18n.global.t
    const filter = (key, title, extra = {}) => h(FilterAutocomplete, {
      item: { key, title }, resource: ['ct/terms'], filters: '{}',
      onFilter: (event) => window.fixture.emitted.push(JSON.parse(JSON.stringify(event))), ...extra,
    })
    createApp({ render: () => h(components.VSlideGroup, null, () => [
      filter('codelists.codelist_name', t('TermsView.codelist_names'), {
        fixedData: [{ value: '${NO_CODELIST}', title: t('_global.none') }],
      }),
      filter('is_extensible', 'Extensible'),
    ]) }).use(i18n).use(vuetify).mount('#app')
  `
  // The terms table with NNTable replaced by a double that records what the table gives it.
  const terms = `${prelude}
    import { createRouter, createMemoryHistory } from 'vue-router'
    import TermTable from '/src/components/library/TermTable.vue'
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: TermTable }] })
    const app = createApp(TermTable).use(i18n).use(vuetify).use(router)
    app.provide('notificationHub', { add() {} })
    app.provide('roles', { LIBRARY_WRITE: 'Library.Write' })
    Object.assign(app.config.globalProperties, {
      $roles: { LIBRARY_WRITE: 'Library.Write' },
      $filters: { date: (value) => value },
      $globals: { historyDialogFullscreen: false },
    })
    await router.replace('/')
    app.mount('#app')
  `
  const table = `
    import { defineComponent, h } from 'vue'
    export default defineComponent({
      props: { fixedColumnData: { type: Object, default: null } },
      emits: ['filter'],
      setup(props, { emit }) {
        window.fixture.table = { props, emit }
        return () => h('div', { 'data-cy': 'table-double' })
      },
    })`
  const stub = `export default { render: () => null }`
  const columnData = `
    export default {
      getHeaderData(params) {
        window.fixture.reads.push(params.field_name)
        const data = params.field_name === 'is_extensible' ? [true, false] : [${JSON.stringify(CODELIST)}, 'Yes']
        return Promise.resolve({ data })
      },
    }`
  const termsApi = `
    export default {
      getAll(params) {
        window.fixture.reads.push(params)
        return Promise.resolve({ data: { items: [], total: 0 } })
      },
    }`
  const doubles = {
    '/filters.js': filters,
    '/terms.js': terms,
    '@/api/columnData': columnData,
    '@/plugins/i18n':
      'export const i18n = { get locale() { return window.fixture.i18n.global.locale }, t: (key) => window.fixture.i18n.global.t(key) }',
    '@/api/controlledTerminology/terms': termsApi,
    '@/api/controlledTerminology': 'export default {}',
    '@/components/tools/NNTable.vue': table,
    '@/components/tools/ActionsMenu.vue': stub,
    '@/components/tools/HistoryTable.vue': stub,
    '@/components/tools/StatusChip.vue': stub,
    '@/composables/accessGuard':
      'export const useAccessGuard = () => ({ checkPermission: () => true })',
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-table-filters-test-'))
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    publicDir: false,
    optimizeDeps: {
      entries: [],
      include: [
        'vue',
        'vue-router',
        'vue-i18n',
        'vuetify',
        'vuetify/components',
        'vuetify/directives',
        'lodash/get',
        'lodash/isEmpty',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'table-filters-fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          if (id.startsWith('@/'))
            return this.resolve('/src/' + id.slice(2), importer, {
              skipSelf: true,
            })
        },
        load(id) {
          if (id.startsWith('\0fixture:'))
            return doubles[id.slice('\0fixture:'.length)]
        },
        configureServer(s) {
          for (const name of ['filters', 'terms'])
            s.middlewares.use(`/${name}.html`, (_, res) => {
              res.setHeader('Content-Type', 'text/html')
              res.end(
                `<div id="app"></div><script type="module" src="/${name}.js"></script>`
              )
            })
        },
      },
      vue(),
    ],
  })
  t.after(async () => {
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
  })
  await server.listen()
  const browser = await chromium.launch({
    channel: process.env.M11_BROWSER_CHANNEL,
  })
  t.after(() => browser.close())
  return async (name) => {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
        errors.push(m.text())
    })
    await page.goto(server.resolvedUrls.local[0] + `${name}.html`)
    const setLanguage = (language) =>
      page.evaluate((l) => {
        window.fixture.i18n.global.locale.value = l
      }, language)
    const fixture = (path) =>
      page.evaluate((p) => JSON.parse(JSON.stringify(window.fixture[p])), path)
    return { page, errors, setLanguage, fixture }
  }
}

test('column filters word their fixed and boolean choices in each language and send the same values', async (t) => {
  const open = await startServer(t)
  const en = words(EN)
  const ja = words(JA)
  for (const key of Object.keys(ja)) assert.notEqual(ja[key], en[key], key)
  assert.equal(EN._global.none, NO_CODELIST)

  // Column filters.
  {
    const { page, errors, setLanguage, fixture } = await open('filters')
    const [codelists, extensible] = [0, 1].map((i) =>
      page.locator('[data-cy="filter-field"]').nth(i)
    )
    // Open a menu from the value area, away from the clear button.
    const openMenu = (filter) => filter.locator('.v-field__input').click()
    const options = page.locator('.v-overlay--active .v-list-item')
    const option = (text) =>
      options.filter({
        has: page.locator('.v-list-item-title', { hasText: text }),
      })
    const shown = (filter) => filter.locator('.items-font-size')
    const closeMenu = async () => {
      await page.keyboard.press('Escape')
      await expect(page.locator('.v-overlay--active .v-list')).toHaveCount(0)
    }

    // The fixed choice reads in Japanese; the server's values, including a literal "Yes", are drawn as read.
    await openMenu(codelists)
    await expect(
      options.locator('.v-list-item-title').filter({ hasText: /./ })
    ).toHaveText([ja.none, CODELIST, 'Yes'])
    await option(ja.none).click()
    await expect(shown(codelists)).toHaveText(ja.none)
    await closeMenu()
    assert.deepEqual((await fixture('emitted')).at(-1), {
      column: 'codelists.codelist_name',
      data: [NO_CODELIST],
    })

    // A boolean column shows the interface words and sends true or false.
    await openMenu(extensible)
    await expect(options.locator('.v-list-item-title')).toHaveText([
      ja.yes,
      ja.no,
    ])
    await option(ja.yes).click()
    await expect(shown(extensible)).toHaveText(ja.yes)
    await closeMenu()
    assert.deepEqual((await fixture('emitted')).at(-1), {
      column: 'is_extensible',
      data: [true],
    })

    // ja -> en -> ja: the selections and focus stay and reword; nothing is read or sent again.
    const reads = (await fixture('reads')).length
    const emitted = (await fixture('emitted')).length
    const focused = () =>
      page.evaluate(() =>
        document.activeElement?.closest('[data-cy="filter-field"]')
          ? [...document.querySelectorAll('[data-cy="filter-field"]')].indexOf(
              document.activeElement.closest('[data-cy="filter-field"]')
            )
          : -1
      )
    await extensible.locator('input[role="combobox"]').focus()
    await expect(page.locator('.v-overlay--active .v-list')).toHaveCount(0)
    assert.equal(await focused(), 1)
    for (const [language, w] of [
      ['en', en],
      ['ja', ja],
    ]) {
      await setLanguage(language)
      await expect(shown(codelists)).toHaveText(w.none)
      await expect(shown(extensible)).toHaveText(w.yes)
      await expect(codelists.locator('label').first()).toHaveText(w.codelists)
      assert.equal(await focused(), 1)
    }
    assert.equal((await fixture('reads')).length, reads)
    assert.equal((await fixture('emitted')).length, emitted)

    // In English the menus offer the English words for the same choices, still selected.
    await setLanguage('en')
    await openMenu(codelists)
    await expect(
      option(en.none).locator('input[type="checkbox"]')
    ).toBeChecked()
    await closeMenu()
    await openMenu(extensible)
    await expect(options.locator('.v-list-item-title')).toHaveText([
      en.yes,
      en.no,
    ])
    await expect(option(en.yes).locator('input[type="checkbox"]')).toBeChecked()
    await option(en.no).click()
    await closeMenu()
    assert.deepEqual((await fixture('emitted')).at(-1), {
      column: 'is_extensible',
      data: [true, false],
    })
    assert.deepEqual(errors, [])
    await page.close()
  }

  // The terms table gives the filter a stable value and turns only that value into null, in every language.
  {
    const { page, errors, setLanguage, fixture } = await open('terms')
    await expect(page.locator('[data-cy="table-double"]')).toHaveCount(1)
    const fixed = () =>
      page.evaluate(() =>
        JSON.parse(JSON.stringify(window.fixture.table.props.fixedColumnData))
      )
    const sent = async (language, values) => {
      await setLanguage(language)
      await page.evaluate((v) => {
        window.fixture.reads.length = 0
        window.fixture.table.emit(
          'filter',
          JSON.stringify({ 'codelists.codelist_name': { v } }),
          { page: 1, itemsPerPage: 10 },
          true
        )
      }, values)
      await expect.poll(async () => (await fixture('reads')).length).toBe(1)
      const [params] = await fixture('reads')
      return JSON.parse(params.filters)['codelists.codelist_name'].v
    }
    for (const [language, w] of [
      ['ja', ja],
      ['en', en],
    ]) {
      await setLanguage(language)
      const choice = [{ value: NO_CODELIST, title: w.none }]
      await expect.poll(fixed).toEqual({
        'codelists.codelist_name': choice,
        'codelists.codelist_submission_value': choice,
      })
    }
    assert.deepEqual(await sent('ja', [NO_CODELIST, CODELIST]), [
      null,
      CODELIST,
    ])
    assert.deepEqual(await sent('en', [NO_CODELIST]), [null])
    // Display text is never read back as the choice: a codelist named like the label is sent as named.
    assert.deepEqual(await sent('en', [ja.none]), [ja.none])
    assert.deepEqual(await sent('ja', [ja.none]), [ja.none])
    assert.deepEqual(errors, [])
    await page.close()
  }
})

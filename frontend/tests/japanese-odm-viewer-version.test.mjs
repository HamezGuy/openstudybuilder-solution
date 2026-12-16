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

// PLAN-42: the shipped ODM viewer asks the server for the latest version with a stable value, never with the
// "Latest Version" label, so a language change between choosing and loading never changes what is sent. The
// field shows the label in the current language, and server values (element names) are drawn as read.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const labels = (messages) => ({
  latest: messages.OdmViewer.latest_version,
  version: messages.OdmViewer.element_version,
  generate: messages.OdmViewer.generate,
  reload: messages._global.reload,
})
const FORM = 'OdmForm_PINE_VS'
const FORM_NAME = 'PS-PINE-204 Vital signs <VS> & "BP"'

test('the ODM viewer sends a stable latest version in English and Japanese and shows the label in each', async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const harness = `
    import 'vuetify/styles'
    import { createApp, h } from 'vue'
    import { createI18n } from 'vue-i18n'
    import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import Viewer from '/src/components/library/crfs/OdmBuildingViewer.vue'
    import en from '/src/locales/en/app.json'
    import ja from '/src/locales/ja/app.json'
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/library/crf-builder/:tab?/:type?/:uid?', name: 'CrfBuilder', component: Viewer },
    ] })
    const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', missingWarn: false, fallbackWarn: false, messages: { en, ja } })
    window.fixture = { i18n, reads: [], targets: [] }
    const app = createApp({ render: () => h(RouterView) })
    app.use(router).use(i18n).use(createVuetify({ components, directives }))
    app.provide('notificationHub', { add() {}, clearErrors() {} })
    await router.replace('/library/crf-builder/odm-viewer')
    app.mount('#app')
  `
  // A typed double of the CRF API module the viewer imports. Every read is counted.
  const api = `
    const read = (name, data) => { fixture.reads.push(name); return Promise.resolve({ data }) }
    export default {
      get(endpoint) { return read('get ' + endpoint, { items: [{ uid: '${FORM}', name: ${JSON.stringify(FORM_NAME)} }] }) },
      getAllNamespaces() { return read('getAllNamespaces', { items: [{ prefix: 'pine' }] }) },
      getFormAuditTrail(uid) { return read('getFormAuditTrail', [{ version: '0.1' }, { version: '1.0' }, { version: '2.0' }]) },
      getReport(params) {
        fixture.targets.push(params.targets)
        return read('getReport', '<html><body><p>PS-PINE-204</p></body></html>')
      },
      getXml(params) {
        fixture.targets.push(params.targets)
        return read('getXml', '<ODM/>')
      },
    }`
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-odm-viewer-test-'))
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
        'lodash/isEmpty',
        'luxon',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    // The viewer collects export actions with import.meta.glob('@/extensions/...'); a glob resolves aliases only.
    resolve: { alias: [{ find: /^@\/extensions\//, replacement: '/src/extensions/' }] },
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'odm-viewer-fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            id === '/fixture.js' ||
            id === '@/api/crfs' ||
            id === '@/stores/feature-flags'
          )
            return '\0fixture:' + id
          if (id.startsWith('@/'))
            return this.resolve('/src/' + id.slice(2), importer, {
              skipSelf: true,
            })
        },
        load(id) {
          if (id === '\0fixture:/fixture.js') return harness
          if (id === '\0fixture:@/api/crfs') return api
          // Every feature flag on, as the viewer's export actions read them.
          if (id === '\0fixture:@/stores/feature-flags')
            return 'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => true })'
        },
        configureServer(s) {
          s.middlewares.use('/index.html', (_, res) => {
            res.setHeader('Content-Type', 'text/html')
            res.end(
              '<div id="app"></div><script type="module" src="/fixture.js"></script>'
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

  const en = labels(EN)
  const ja = labels(JA)
  for (const key of Object.keys(ja)) assert.notEqual(ja[key], en[key], key)
  const url = server.resolvedUrls.local[0] + 'index.html'

  async function open() {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(url)
    const setLanguage = (language) =>
      page.evaluate((l) => {
        window.fixture.i18n.global.locale.value = l
      }, language)
    const reads = () => page.evaluate(() => window.fixture.reads.length)
    const targets = () => page.evaluate(() => [...window.fixture.targets])
    const version = page.locator('[data-cy="version"]')
    const shown = version.locator('.v-select__selection-text')
    const label = version.locator('.v-field-label').first()
    // Choose the synthetic form; its name is drawn exactly as read and escaped once.
    await page.locator('[data-cy="form-name"]').click()
    const option = page.getByRole('option', { name: FORM_NAME })
    await expect(option).toBeVisible()
    assert.equal(await page.locator('vs').count(), 0)
    await option.click()
    await expect(
      page.locator('[data-cy="form-name"] .v-select__selection-text')
    ).toHaveText(FORM_NAME)
    await expect
      .poll(() =>
        page.evaluate(() => window.fixture.reads.includes('getFormAuditTrail'))
      )
      .toBe(true)
    return { page, errors, setLanguage, reads, targets, version, shown, label }
  }

  // The latest version, chosen in English, loaded after a change to Japanese, then reloaded in each language.
  {
    const { page, errors, setLanguage, reads, targets, version, shown, label } =
      await open()
    await expect(shown).toHaveText(en.latest)
    await expect(label).toHaveText(en.version)

    // Choose a final version, then the latest again from the Japanese menu.
    await version.click()
    await page.getByRole('option', { name: '1.0', exact: true }).click()
    await expect(shown).toHaveText('1.0')
    const readsBefore = await reads()
    await setLanguage('ja')
    await expect(label).toHaveText(ja.version)
    await expect(shown).toHaveText('1.0')
    await version.click()
    await page.getByText(ja.latest, { exact: true }).click()
    await expect(shown).toHaveText(ja.latest)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toBeHidden()
    await setLanguage('en')
    await expect(shown).toHaveText(en.latest)
    await setLanguage('ja')
    await expect(shown).toHaveText(ja.latest)
    assert.equal(await reads(), readsBefore, 'a language change read again')

    await page.getByRole('button', { name: ja.generate }).click()
    await expect.poll(targets).toEqual([`targets=${FORM},&`])
    await setLanguage('en')
    await page.getByTitle(en.reload).click()
    await setLanguage('ja')
    await page.getByTitle(ja.reload).click()
    await expect
      .poll(targets)
      .toEqual([`targets=${FORM},&`, `targets=${FORM},&`, `targets=${FORM},&`])
    assert.deepEqual(errors, [])
    await page.close()
  }

  // A chosen version is sent as chosen, whatever the language.
  {
    const { page, errors, setLanguage, targets, version, shown } = await open()
    await version.click()
    await page.getByRole('option', { name: '2.0', exact: true }).click()
    await setLanguage('ja')
    await expect(shown).toHaveText('2.0')
    await page.getByRole('button', { name: ja.generate }).click()
    await expect.poll(targets).toEqual([`targets=${FORM},2.0&`])
    assert.deepEqual(errors, [])
    await page.close()
  }
})

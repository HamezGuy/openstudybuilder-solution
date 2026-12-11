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

// PLAN-42: the study list (the study builder's first screen) when the listing cannot be read. A server message
// is shown exactly as read; without one, the screen's own message follows the language, as does Retry. A
// language change rewords the alert without reading again, and Retry reads again in either language.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const words = (messages) => ({
  title: messages.StudyManageView.title,
  retry: messages._global.retry,
  failed: messages._global.listing_read_failed,
})
const SERVER_MESSAGE = 'Study listing <refused> & "busy"'

test('the study list error reads in Japanese and English and retries in either', async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const harness = `
    import 'vuetify/styles'
    import { createApp } from 'vue'
    import { createI18n } from 'vue-i18n'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import SelectOrAddStudy from '/src/views/studies/SelectOrAddStudy.vue'
    import en from '/src/locales/en/app.json'
    import ja from '/src/locales/ja/app.json'
    const i18n = createI18n({ legacy: false, locale: 'ja', fallbackLocale: 'en', warnHtmlMessage: false, messages: { en, ja } })
    window.fixture = { i18n, reads: 0 }
    createApp(SelectOrAddStudy).use(i18n).use(createVuetify({ components, directives })).mount('#app')
  `
  // Typed doubles: the study API refuses twice (with and without a message), then answers.
  const api = `
    const answers = [
      () => Promise.reject({ response: { status: 503, data: { message: ${JSON.stringify(SERVER_MESSAGE)} } } }),
      () => Promise.reject(new Error('offline')),
      () => Promise.resolve({ data: [] }),
    ]
    export default { getAllList() { return answers[window.fixture.reads++]() } }`
  // The tab strip and the study table, reduced to what the screen asks of them.
  const tabs = `
    import { defineComponent, h } from 'vue'
    import { VWindow } from 'vuetify/components'
    export default defineComponent({ setup(_, { slots, expose }) {
      expose({ tab: 'active' })
      return () => h(VWindow, { modelValue: 'active' }, () =>
        slots.default?.({ tabKeys: { active: 0, deleted: 0 }, activePanel: 'active' }))
    } })`
  const table = `
    import { defineComponent, h, onMounted } from 'vue'
    export default defineComponent({ emits: ['filter'], setup(_, { emit, expose }) {
      const filter = () => emit('filter', '{}', { page: 1, itemsPerPage: 10 }, false)
      expose({ filter })
      onMounted(filter)
      return () => h('div', { 'data-cy': 'study-table-double' })
    } })`
  const doubles = {
    '/fixture.js': harness,
    '@/api/study': api,
    '@/components/tools/NavigationTabs.vue': tabs,
    '@/components/studies/StudyTable.vue': table,
    '@/components/tools/HelpButton.vue':
      'export default { render: () => null }',
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-list-test-'))
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    publicDir: false,
    optimizeDeps: {
      entries: [],
      include: [
        'vue',
        'vue-i18n',
        'vuetify',
        'vuetify/components',
        'vuetify/directives',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'study-list-fixture',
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

  const en = words(catalog('en'))
  const ja = words(catalog('ja'))
  for (const key of Object.keys(ja)) assert.notEqual(ja[key], en[key], key)

  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
      errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0] + 'index.html')
  const setLanguage = (language) =>
    page.evaluate((l) => {
      window.fixture.i18n.global.locale.value = l
    }, language)
  const reads = () => page.evaluate(() => window.fixture.reads)
  const alert = page.getByRole('alert')

  // A server message is shown as read and escaped once; the screen's own words follow the language.
  await expect(page.getByText(ja.title)).toBeVisible()
  await expect(alert).toContainText(SERVER_MESSAGE)
  assert.equal(await alert.locator('refused').count(), 0)
  await expect(alert.getByRole('button', { name: ja.retry })).toBeVisible()
  assert.equal(await reads(), 1)
  await setLanguage('en')
  await expect(alert.getByRole('button', { name: en.retry })).toBeVisible()
  await expect(alert).toContainText(SERVER_MESSAGE)
  assert.equal(await reads(), 1, 'a language change read again')

  // Retry in English; without a server message the screen's message follows the language.
  await alert.getByRole('button', { name: en.retry }).click()
  await expect(alert).toContainText(en.failed)
  assert.equal(await reads(), 2)
  await setLanguage('ja')
  await expect(alert).toContainText(ja.failed)
  await expect(alert).not.toContainText(en.failed)
  await expect(alert.getByRole('button', { name: ja.retry })).toBeVisible()
  assert.equal(await reads(), 2, 'a language change read again')

  // Retry in Japanese reads again and clears the alert.
  await alert.getByRole('button', { name: ja.retry }).click()
  await expect(alert).toHaveCount(0)
  assert.equal(await reads(), 3)
  assert.deepEqual(errors, [])
})

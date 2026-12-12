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

// PLAN-42: the panels of the Protocol Elements page that were not yet worded (title page information, objectives
// and endpoints, study design, study population, protocol interventions, procedures and activities) and the
// "under construction" notice they draw with. Rendered from the shipped English and Japanese catalogs with a
// synthetic PS-PINE-204 study and typed doubles of the study API, the download helper and the stores. The documents
// the server generates (the objectives and interventions tables, the design figure) are drawn as read and
// sanitised; a language change rewords what is on screen from what was already read, also while a read or a
// download is still running: no new read, nothing sent, and choices and open panels stay.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const LANGUAGES = [
  ['en', EN],
  ['ja', JA],
  ['en', EN],
]
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exactly = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)

const STUDY_UID = 'Study_PINE_204'
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: 'PS-PINE-204', study_acronym: 'PINE' },
  },
}
const TITLE_PAGE = {
  study_title: 'Pine <ttl> study of pinetide',
  study_short_title: 'PINE <st>',
  substance_name: 'pinetide <sub>',
  universal_trial_number_utn: 'U1111-1234-5678',
  eudract_id: '2026-000123-45',
  ind_number: '123456',
  trial_phase_code: { name: 'Phase II <ph>' },
  development_stage_code: null,
  protocol_header_version: '1.0',
}
// The title page elements in the order the panel lists them, with each value as read.
const TITLE_ROWS = [
  ['protocol_title', 'Pine <ttl> study of pinetide'],
  ['protocol_short_title', 'PINE <st>'],
  ['substance_name', 'pinetide <sub>'],
  ['utn', 'U1111-1234-5678'],
  ['eudract_number', '2026-000123-45'],
  ['ind_number', '123456'],
  ['study_phase', 'Phase II <ph>'],
  ['development_stage', ''],
  ['protocol_version', '1.0'],
]
// The documents the server generates, with markup-like text and an attribute the sanitiser removes.
const OBJECTIVES_HTML =
  '<table id="ObjectivesEndpointsTable"><thead><tr><th>Objectives</th><th>Endpoints</th></tr></thead>' +
  '<tbody><tr><td>To compare HbA1c &lt;a1c&gt;</td><td>Change in HbA1c</td></tr></tbody></table>' +
  '<span onmouseover="window.fixture.unsafe = 1">Objective notes</span>'
const INTERVENTIONS_HTML =
  '<table id="StudyInterventionsTable"><thead><tr><th>Intervention name</th></tr></thead>' +
  '<tbody><tr><td>pinetide &lt;sub&gt; 10 mg</td></tr></tbody></table>' +
  '<span onmouseover="window.fixture.unsafe = 1">Intervention notes</span>'
const DESIGN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><text x="5" y="20">Arm A &lt;arm&gt;</text></svg>'
// The study criteria the population summary reads, of the types it lists and of one it leaves out.
const STUDY_CRITERIA = [
  {
    criteria_type: { term_name: 'Inclusion Criteria' },
    criteria: { name: '<p>Age at least [18 years &lt;ag&gt;]</p>' },
  },
  {
    criteria_type: { term_name: 'Exclusion Criteria' },
    criteria: null,
    // A template-only study criterion, in the shape the API sends (StudySelectionCriteriaCore.template).
    template: { name: '<p>Prior [Activity] &lt;pr&gt;</p>' },
  },
  {
    criteria_type: { term_name: 'Inclusion Criteria' },
    criteria: { name: '<p>Signed consent</p>' },
  },
  {
    criteria_type: { term_name: 'Other <x>' },
    criteria: { name: '<p>Not listed</p>' },
  },
]

async function startServer(t) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const prelude = `
    import 'vuetify/styles'
    import { createApp, h, watch } from 'vue'
    import { createPinia, setActivePinia } from 'pinia'
    import { createRouter, createMemoryHistory } from 'vue-router'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import { ja as vuetifyJa } from 'vuetify/locale'
    import i18n from '@/plugins/i18n'
    window.fixture = { i18n, reads: [], writes: [], downloads: [], pending: {}, flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    window.fixture.router = router
    const pinia = createPinia()
    setActivePinia(pinia)
    export async function mount(component, props) {
      const app = createApp({ render: () => h(component, props) })
      app.use(pinia).use(router).use(i18n).use(vuetify)
      await router.replace('/')
      app.mount('#app')
    }
  `
  // Page name: [component, flags, props].
  const panel = { studyUid: STUDY_UID, update: 0 }
  const pages = {
    titlePage: ['ProtocolTitlePage', {}],
    titlePageRefused: ['ProtocolTitlePage', { refuse: true }],
    objectives: ['ProtocolElementsObjectiveTable', {}, panel],
    objectivesVersion: [
      'ProtocolElementsObjectiveTable',
      { version: '2.0' },
      panel,
    ],
    interventions: ['ProtocolElementsStudyIntervention', {}, panel],
    design: ['ProtocolElementsStudyDesign', {}, panel],
    population: ['ProtocolElementsStudyPopulationSummary', {}],
    procedures: ['ProtocolElementsProceduresAndActivities', {}],
  }
  const doubles = {
    '/prelude.js': prelude,
    '@/plugins/i18n': `
      import { createI18n } from 'vue-i18n'
      import en from '/src/locales/en/index.js'
      import ja from '/src/locales/ja/index.js'
      // The shipped catalogs in a Japanese session, as src/plugins/i18n.js builds them.
      const instance = createI18n({ legacy: false, locale: 'ja', fallbackLocale: 'en',
        warnHtmlMessage: false, messages: { en: { ...en }, ja: { ...ja } } })
      export default instance
      export const i18n = instance.global`,
    // Each read is held until the test lets it answer, so the panels' waiting states can be read.
    '@/api/study': `
      const copy = (data) => JSON.parse(JSON.stringify(data))
      const held = (name, data, headers = {}) => {
        window.fixture.reads.push(name)
        return new Promise((resolve, reject) => {
          window.fixture.pending[name] = (refusal) =>
            refusal ? reject(new Error(refusal)) : resolve({ data: copy(data), headers })
        })
      }
      const docx = { 'content-type': 'application/test-docx' }
      const api = {
        getStudyProtocolTitle: (uid) => held('protocolTitle:' + uid, ${JSON.stringify(TITLE_PAGE)}),
        getStudyObjectivesHtml: (uid) => held('objectivesHtml:' + uid, ${JSON.stringify(OBJECTIVES_HTML)}),
        getStudyObjectivesDocx: (uid) => held('objectivesDocx:' + uid, 'docx', docx),
        getStudyProtocolInterventionsTableHtml: (uid) =>
          held('interventionsHtml:' + uid, ${JSON.stringify(INTERVENTIONS_HTML)}),
        getStudyProtocolInterventionsTableDocx: (uid) => held('interventionsDocx:' + uid, 'docx', docx),
        getStudyDesignFigureSvg: (uid) => held('designSvg:' + uid, ${JSON.stringify(DESIGN_SVG)}),
        getStudyDesignFigureSvgArray: (uid) => held('designSvgFile:' + uid, 'svg', {}),
        getStudyCriteria: (uid) => {
          window.fixture.reads.push('criteria:' + uid)
          return Promise.resolve({ data: { items: copy(${JSON.stringify(STUDY_CRITERIA)}) } })
        },
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => held('unexpected:' + String(name), {})) })`,
    '@/utils/exportLoader': `
      export default {
        downloadFile: (data, type, name) => window.fixture.downloads.push({ data, type, name }),
        generateDownload: () => {},
      }`,
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ section: 'Studies' })
      export const useAppStore = () => store`,
    // The selected study (and the study version a reader chose, if any) as the general store keeps it.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: ${JSON.stringify(STUDY)},
        selectedStudyVersion: window.fixture.flags.version ?? null,
      }))`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-protocol-elements-test-'))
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
        'pinia',
        'vuetify',
        'vuetify/components',
        'vuetify/directives',
        'vuetify/locale',
        'dompurify',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'protocol-elements-fixture',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          if (id.startsWith('\0')) return
          return this.resolve(
            id.startsWith('@/') ? '/src/' + id.slice(2) : id,
            importer,
            { skipSelf: true }
          )
        },
        load(id) {
          if (id.startsWith('\0fixture:'))
            return doubles[id.slice('\0fixture:'.length)]
        },
        configureServer(s) {
          for (const [name, [, flags]] of Object.entries(pages))
            s.middlewares.use(`/${name}.html`, (_, res) => {
              res.setHeader('Content-Type', 'text/html')
              res.end(
                `<div id="app"></div><script>window.flags = ${JSON.stringify(flags)}</script>` +
                  `<script type="module" src="/${name}.js"></script>`
              )
            })
        },
      },
      {
        name: 'protocol-elements-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [component, , props] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import Panel from '@/components/studies/${component}.vue'
            await mount(Panel, ${JSON.stringify(props ?? {})})`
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
    const page = await browser.newPage({
      viewport: { width: 1400, height: 900 },
      timezoneId: 'UTC',
      locale: 'en-US',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
        errors.push(m.text())
    })
    await page.goto(server.resolvedUrls.local[0] + `${name}.html`)
    const state = (key) =>
      page.evaluate((k) => JSON.parse(JSON.stringify(window.fixture[k])), key)
    return {
      page,
      errors,
      setLanguage: (language) =>
        page.evaluate((l) => {
          window.fixture.i18n.global.locale.value = l
        }, language),
      reads: () => state('reads'),
      downloads: () => state('downloads'),
      // Lets a held read answer (or refuses it with the given message).
      answer: async (read, refusal) => {
        await expect
          .poll(() =>
            page.evaluate((r) => Boolean(window.fixture.pending[r]), read)
          )
          .toBe(true)
        await page.evaluate(
          ([r, why]) => {
            const respond = window.fixture.pending[r]
            delete window.fixture.pending[r]
            respond(why)
          },
          [read, refusal]
        )
      },
      // No element was made from a value read from the server, and no handler the sanitiser removes was kept.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'ttl, st, sub, ph, a1c, arm, ag, pr, x, [onmouseover]'
            ).length + (window.fixture.unsafe ?? 0)
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const status = (page) => page.getByRole('status')
// The rows of the title page table as the reader sees them.
const rows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.v-data-table tbody tr')].map((tr) =>
      [...tr.cells].map((cell) => cell.innerText.trim())
    )
  )
// The column titles (the first header row; a second one holds the loading bar).
const headers = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.v-data-table thead tr:first-child th')].map(
      (th) => th.innerText.trim()
    )
  )

test('the Protocol Elements page panels read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // The new row of this batch differs between the languages.
  assert.equal(EN.StudyPopulationView.criteria_details, 'Criteria details')
  assert.notEqual(
    JA.StudyPopulationView.criteria_details,
    EN.StudyPopulationView.criteria_details
  )

  await t.test(
    'title page information: column titles and element names follow a language change while loading and after; values as read',
    async () => {
      const o = await open('titlePage')
      const { page } = o
      await expect(page.locator('.v-data-table')).toBeVisible()
      // While the title page is read, the table says so in the reader's language.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByText(m.StudyProtocolElementsView.title_page, {
            exact: true,
          })
        ).toBeVisible()
        assert.deepEqual(await headers(page), [
          m.ProtocolTitlePage.title_page_elements,
          m.ProtocolTitlePage.values,
        ])
        await expect(page.locator('.v-data-table tbody')).toHaveText(
          exactly(
            language === 'ja' ? '項目をロード中です...' : 'Loading items...'
          )
        )
      }
      await o.answer(`protocolTitle:${STUDY_UID}`)
      await expect(page.locator('.v-data-table tbody tr')).toHaveCount(9)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.deepEqual(await headers(page), [
          m.ProtocolTitlePage.title_page_elements,
          m.ProtocolTitlePage.values,
        ])
        assert.deepEqual(
          await rows(page),
          TITLE_ROWS.map(([key, value]) => [m.ProtocolTitlePage[key], value])
        )
      }
      assert.deepEqual(await o.reads(), [`protocolTitle:${STUDY_UID}`])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    "title page information: a refused read ends the waiting state; the table says it has no data in the reader's language",
    async () => {
      const o = await open('titlePageRefused')
      const { page } = o
      await o.answer(`protocolTitle:${STUDY_UID}`, 'Refused <ref>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.v-data-table tbody')).toHaveText(
          exactly(
            language === 'ja' ? 'データはありません。' : 'No data available'
          )
        )
        assert.deepEqual(await headers(page), [
          m.ProtocolTitlePage.title_page_elements,
          m.ProtocolTitlePage.values,
        ])
      }
      assert.deepEqual(await o.reads(), [`protocolTitle:${STUDY_UID}`])
      // The refusal is left to the application's error handling, as before.
      await expect.poll(() => o.errors).toEqual(['Refused <ref>'])
    }
  )

  // The two document panels and the design figure: their waiting and downloading messages are worded when drawn.
  for (const [name, read, file, title, messages, drawn, download, saved] of [
    [
      'objectives',
      'objectivesHtml',
      'objectivesDocx',
      (m) => m.ProtocolElementsObjectiveTable.title,
      (m) => [
        m.ProtocolElementsObjectiveTable.loading,
        m.ProtocolElementsObjectiveTable.downloading,
      ],
      ['To compare HbA1c <a1c>', 'Objectives', 'Objective notes'],
      (m) => m._global.download_docx,
      {
        data: 'docx',
        type: 'application/test-docx',
        name: `${STUDY_UID} study-objectives.docx`,
      },
    ],
    [
      'interventions',
      'interventionsHtml',
      'interventionsDocx',
      (m) => m.ProtocolInterventionsTable.title,
      (m) => [
        m.ProtocolInterventionsTable.loading,
        m.ProtocolInterventionsTable.downloading,
      ],
      ['pinetide <sub> 10 mg', 'Intervention name', 'Intervention notes'],
      (m) => m._global.download_docx,
      {
        data: 'docx',
        type: 'application/test-docx',
        name: `${STUDY_UID} interventions.docx`,
      },
    ],
    [
      'design',
      'designSvg',
      'designSvgFile',
      (m) => m.StudyProtocolElementsView.study_design,
      (m) => [
        m.StudyProtocolElementsView.loading,
        m.StudyProtocolElementsView.downloading,
      ],
      ['Arm A <arm>'],
      (m) => m._global.download_svg,
      { data: 'svg', type: 'image/svg+xml', name: `${STUDY_UID} design.svg` },
    ],
  ]) {
    await t.test(
      `${name}: the waiting and downloading messages follow a language change; the server's document is drawn as read and sanitised`,
      async () => {
        const o = await open(name)
        const { page } = o
        await expect(status(page)).toHaveText(exactly(messages(JA)[0]))
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect(page.getByText(title(m), { exact: true })).toBeVisible()
          await expect(status(page)).toHaveText(exactly(messages(m)[0]))
          await expect(button(page, download(m))).toBeDisabled()
        }
        await o.answer(`${read}:${STUDY_UID}`)
        await expect(status(page)).toHaveText(exactly(''))
        for (const text of drawn)
          await expect(page.getByText(text, { exact: true })).toBeVisible()
        await expect(button(page, download(EN))).toBeEnabled()

        // Downloading: the message follows the language until the file is saved under its own name.
        await o.setLanguage('ja')
        await button(page, download(JA)).click()
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect(status(page)).toHaveText(exactly(messages(m)[1]))
          await expect(button(page, download(m))).toBeDisabled()
          // The document stays as read in every language.
          for (const text of drawn)
            await expect(page.getByText(text, { exact: true })).toBeVisible()
        }
        await o.answer(`${file}:${STUDY_UID}`)
        await expect(status(page)).toHaveText(exactly(''))
        assert.deepEqual(await o.downloads(), [saved])
        assert.deepEqual(await o.reads(), [
          `${read}:${STUDY_UID}`,
          `${file}:${STUDY_UID}`,
        ])
        assert.equal(await o.injected(), 0)
        assert.deepEqual(o.errors, [])
      }
    )
  }

  await t.test(
    'objectives with a chosen study version: the notice that the page is not supported follows a language change',
    async () => {
      const o = await open('objectivesVersion')
      const { page } = o
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('h2')).toHaveText(
          exactly(m.UnderConstruction.not_supported)
        )
        await expect(button(page, m.UnderConstruction.back_home)).toBeVisible()
      }
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'procedures and activities: the default under-construction notice follows a language change',
    async () => {
      const o = await open('procedures')
      const { page } = o
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByText(
            m.StudyProtocolElementsView.procedures_and_activities,
            {
              exact: true,
            }
          )
        ).toBeVisible()
        await expect(page.locator('h2')).toHaveText(
          exactly(m.UnderConstruction.title)
        )
        await expect(button(page, m.UnderConstruction.back_home)).toBeVisible()
      }
      assert.deepEqual(await o.reads(), [])
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study population: the named show/hide choice and the panels stay as chosen across a language change; criteria types and texts as read',
    async () => {
      const o = await open('population')
      const { page } = o
      const choice = (m) =>
        page.getByRole('radiogroup', {
          name: m.StudyPopulationView.criteria_details,
          exact: true,
        })
      const radio = (m, key) =>
        choice(m).getByRole('radio', {
          name: m.StudyPopulationView[key],
          exact: true,
        })
      const panelTitles = page.locator('.v-expansion-panel-title')
      // The criteria types as read, in the panel's own order; a type it does not list is left out.
      await expect(panelTitles).toHaveText([
        exactly('Inclusion Criteria'),
        exactly('Exclusion Criteria'),
      ])
      await expect(radio(JA, 'hide_all')).toBeChecked()
      await radio(JA, 'show_all').check()
      const criteria = page.locator('.v-expansion-panel-text li')
      await expect(criteria).toHaveText([
        'Age at least 18 years <ag>',
        'Signed consent',
        'Prior Activity <pr>',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByText(m.StudyPopulationView.title, { exact: true })
        ).toBeVisible()
        await expect(radio(m, 'show_all')).toBeChecked()
        await expect(radio(m, 'hide_all')).not.toBeChecked()
        await expect(panelTitles).toHaveText([
          exactly('Inclusion Criteria'),
          exactly('Exclusion Criteria'),
        ])
        await expect(criteria.first()).toBeVisible()
        await expect(criteria.last()).toBeVisible()
      }
      assert.deepEqual(await o.reads(), [`criteria:${STUDY_UID}`])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

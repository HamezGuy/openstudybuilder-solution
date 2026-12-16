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

// PLAN-42: the Study Criteria page's panel (the study criteria of one criteria type), the add criteria wizard it
// opens for each method (from standards, from another study, from scratch with its guidance text editor) and the
// edit criteria dialog. Rendered from the shipped English and Japanese catalogs with a synthetic PS-PINE-204 study
// and typed doubles of the study, template, parameter and store APIs. Values read from the server are drawn exactly
// as read and escaped once; a language change rewords what is on screen from what was already read: no new read,
// nothing sent, and typed text, choices, the current step, selections, focus and messages stay.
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
const fill = (message, values) =>
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exactly = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)

const STUDY_UID = 'Study_PINE_204'
const STUDY_ID = 'PS-PINE-204'
const AUTHOR = 'pine.author@example.org'
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
const OTHER_STUDY = {
  uid: 'Study_PINE_101',
  current_metadata: {
    identification_metadata: {
      study_id: 'PS-PINE-101',
      study_acronym: 'PINE <old>',
    },
  },
}
// The criteria type of the panel, as the Study Criteria page reads it from its codelist.
const CRITERIA_TYPE = {
  term_uid: 'CTTerm_inclusion',
  term_uids: ['CTTerm_inclusion'],
  sponsor_preferred_name: 'Inclusion Criteria <inc>',
  sponsor_preferred_name_sentence_case: 'inclusion criteria <inc>',
}
const TERMS = [
  { uid: 'Term_age18', name: '18 years <ag>', type: 'Activity' },
  { uid: 'Term_age21', name: '21 years', type: 'Activity' },
]
const AGE_TEMPLATE = {
  uid: 'CriteriaTemplate_1',
  name: '<p>Age at least [Activity]</p>',
  name_plain: 'Age at least [Activity]',
  guidance_text: '<p>Check the &lt;id&gt; card</p>',
  library: { name: 'Sponsor' },
}
// A criterion longer than a dataset takes (200 characters).
const LONG_HTML = `Documented diagnosis &lt;dx&gt; ${'confirmed by the investigator '.repeat(8)}`
const LONG_PLAIN = LONG_HTML.replace('&lt;dx&gt;', '<dx>')
// The study criteria of the type: one with a newer version of its template, one still a template without values,
// one too long for a dataset whose latest version is retired, and one without parameters.
const CRITERIA = [
  {
    study_criteria_uid: 'StudyCriteria_1',
    study_uid: STUDY_UID,
    order: 1,
    key_criteria: true,
    criteria_type: { term_uid: 'CTTerm_inclusion' },
    criteria: {
      uid: 'Criteria_1',
      name: '<p>Age at least [18 years &lt;ag&gt;]</p>',
      name_plain: 'Age at least 18 years <ag>',
      version: '1.0',
      parameter_terms: [{ position: 1, conjunction: '', terms: [TERMS[0]] }],
      template: AGE_TEMPLATE,
      library: { name: 'Sponsor' },
    },
    latest_criteria: {
      name_plain: 'Age at least 18 years <ag> at screening',
      version: '2.0',
      status: 'Final',
    },
    accepted_version: false,
    template: null,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_criteria_uid: 'StudyCriteria_2',
    study_uid: STUDY_UID,
    order: 2,
    key_criteria: false,
    criteria: null,
    latest_criteria: null,
    template: {
      uid: 'CriteriaTemplate_2',
      name: '<p>Signed [TextValue] consent</p>',
      name_plain: 'Signed [TextValue] consent',
      guidance_text: '<p>Consent &lt;cs&gt; form</p>',
      parameters: [{ name: 'TextValue' }],
      library: { name: 'Sponsor' },
    },
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_criteria_uid: 'StudyCriteria_3',
    study_uid: STUDY_UID,
    order: 3,
    key_criteria: false,
    criteria: {
      uid: 'Criteria_3',
      name: `<p>${LONG_HTML}</p>`,
      name_plain: LONG_PLAIN,
      version: '1.0',
      parameter_terms: [{ position: 1, conjunction: '', terms: [TERMS[1]] }],
      template: { uid: 'CriteriaTemplate_3', guidance_text: '' },
      library: { name: 'Sponsor' },
    },
    latest_criteria: {
      name_plain: 'Retired text',
      version: '1.0',
      status: 'Retired',
    },
    template: null,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_criteria_uid: 'StudyCriteria_4',
    study_uid: STUDY_UID,
    order: 4,
    key_criteria: true,
    criteria: {
      uid: 'Criteria_4',
      name: '<p>No prior insulin &lt;ins&gt;</p>',
      name_plain: 'No prior insulin <ins>',
      version: '1.0',
      parameter_terms: [],
      template: { uid: 'CriteriaTemplate_4', guidance_text: '' },
      library: { name: 'Sponsor' },
    },
    latest_criteria: {
      name_plain: 'No prior insulin <ins>',
      version: '1.0',
      status: 'Final',
    },
    template: null,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
]
const criteriaAudit = [{ ...CRITERIA[0], change_type: 'Create' }]
// The criteria templates the wizard offers, as pre-instances (templates with values).
const PRE_INSTANCES = [
  {
    uid: 'CriteriaPreInstance_1',
    template_uid: 'CriteriaTemplate_1',
    sequence_id: 'C1',
    name: '<p>Age at least [18 years &lt;ag&gt;]</p>',
    name_plain: 'Age at least 18 years <ag>',
    guidance_text: '<p>Check the &lt;id&gt; card</p>',
    parameter_terms: [{ position: 1, conjunction: '', terms: [TERMS[0]] }],
    library: { name: 'Sponsor' },
    indications: null,
    categories: null,
    subCategories: null,
  },
]
// What the copy-from-study table reads for the other study.
const OTHER_CRITERIA = [
  {
    study_criteria_uid: 'StudyCriteria_101',
    criteria: {
      uid: 'Criteria_101',
      name: '<p>No prior [insulin &lt;ins&gt;]</p>',
      name_plain: 'No prior insulin <ins>',
      parameter_terms: [
        {
          position: 1,
          conjunction: '',
          terms: [{ uid: 'Term_insulin', name: 'insulin <ins>' }],
        },
      ],
      template: {
        uid: 'CriteriaTemplate_101',
        name: '<p>No prior [Activity]</p>',
        guidance_text: '<p>Ask the &lt;gp&gt;</p>',
      },
      library: { name: 'Sponsor' },
    },
  },
]
const PARAMETER_TYPES = [
  { name: 'Activity', values: [{ name: '18 years <ag>' }] },
  { name: 'TextValue', values: [] },
]

async function startServer(t) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const prelude = `
    import 'vuetify/styles'
    import { createApp, h, Suspense, watch } from 'vue'
    import { createPinia, setActivePinia } from 'pinia'
    import { createRouter, createMemoryHistory } from 'vue-router'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import { ja as vuetifyJa } from 'vuetify/locale'
    import i18n from '@/plugins/i18n'
    import formRules from '@/plugins/formRules'
    import filters from '@/filters'
    window.fixture = { i18n, reads: [], writes: [], notices: [], closed: 0, flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, props) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component, {
        ...props, onClose: () => { window.fixture.closed += 1 } })) })
      app.use(pinia).use(router).use(i18n).use(vuetify).use(formRules)
      app.provide('notificationHub', {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      })
      app.provide('roles', roles)
      Object.assign(app.config.globalProperties, {
        $roles: roles,
        $filters: filters,
        $globals: { historyDialogFullscreen: false, historyDialogMaxWidth: '1200px' },
      })
      await router.replace('/')
      app.mount('#app')
    }
  `
  // Page name: [component, flags, props].
  const pages = {
    criteria: ['EligibilityCriteriaTable', {}, { criteriaType: CRITERIA_TYPE }],
    criteriaForm: [
      'EligibilityCriteriaForm',
      {},
      { criteriaType: CRITERIA_TYPE },
    ],
    criteriaEdit: [
      'EligibilityCriteriaEditForm',
      {},
      { open: true, studyCriteria: { study_criteria_uid: 'StudyCriteria_1' } },
    ],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data), headers: {} })
    }
    const write = (name, data, response = data) => {
      window.fixture.writes.push(copy({ name, data: data ?? null }))
      return Promise.resolve({ data: response === undefined ? null : copy(response) })
    }`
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
    '@/api/study': `${io}
      const api = {
        getStudyCriteriaWithType: (uid, type, params) =>
          read('criteria:' + type.sponsor_preferred_name_sentence_case,
            { items: ${JSON.stringify(CRITERIA)}, total: 4 }),
        // The criteria table reads the study's design populations it offers to each criterion.
        getStudyDesignPopulations: (uid, params) =>
          read('populations:' + JSON.stringify(params), { items: [], total: 0 }),
        getStudyCriteriaAuditTrail: (uid, criteria) =>
          read('criteriaAudit:' + criteria, ${JSON.stringify(criteriaAudit)}),
        getStudyCriteriaAllAuditTrail: (uid, type) => read('criteriaTypeAudit:' + type, []),
        updateStudyCriteriaOrder: (uid, criteria, order) => write('criteriaOrder:' + criteria, { order }),
        updateStudyCriteriaKeyCriteria: (uid, criteria, value) =>
          write('keyCriteria:' + criteria, { studyUid: uid, value }),
        updateStudyCriteriaAcceptVersion: (uid, criteria) => write('acceptVersion:' + criteria, { studyUid: uid }),
        updateStudyCriteriaLatestVersion: (uid, criteria) => write('latestVersion:' + criteria, { studyUid: uid }),
        deleteStudyCriteria: (uid, criteria) => write('deleteStudyCriteria:' + criteria, { studyUid: uid }),
        getSelectableStudies: (params) => read('selectableStudies:' + Object.keys(params).join(','),
          [${JSON.stringify(STUDY)}, ${JSON.stringify(OTHER_STUDY)}]),
        getAllStudyCriteria: (params) => read('otherCriteria:' + params.filters.study_uid.v[0]
          + ':' + params.filters['criteria_type.term_name'].v[0],
          { items: ${JSON.stringify(OTHER_CRITERIA)}, total: 1 }),
        batchCreateStudyCriteria: (uid, data) => write('batchCreateStudyCriteria', data),
        createStudyCriteria: (uid, data) => write('createStudyCriteria', data),
        getStudyCriteriaObject: (uid, criteria) =>
          read('criteriaObject:' + criteria, ${JSON.stringify(CRITERIA[0])}),
        patchStudyCriteria: (uid, criteria, data) => write('patchStudyCriteria:' + criteria, data),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/criteriaTemplates': `${io}
      export default {
        get: (params) => read('criteriaTemplates', { items: [], total: 0 }),
        create: (data) => write('createCriteriaTemplate', data,
          { uid: 'CriteriaTemplate_new', name: data.name, status: 'Draft', library: { name: 'User Defined' } }),
        approve: (uid) => write('approveCriteriaTemplate:' + uid),
        getObjectTemplateParameters: (uid) => read('criteriaTemplateParameters:' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(TERMS)} }]),
      }`,
    '@/api/templatePreInstances': `${io}
      export default (type) => ({
        get: (params) => read(type + 'PreInstances:' + params.filters.template_type_uid.v.join(','),
          { items: ${JSON.stringify(PRE_INSTANCES)}, total: 1 }),
      })`,
    '@/api/templateParameterTypes': `${io}
      export default {
        getTypes: () => read('parameterTypes', ${JSON.stringify(PARAMETER_TYPES)}),
        getTerms: (name) => read('parameterTerms:' + name, []),
      }`,
    '@/api/libraryObjects': `${io}
      export default (path) => ({
        getObjectParameters: (uid) => read('objectParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(TERMS)} }]),
        getObject: (uid) => read('object:' + path + ':' + uid, { parameter_terms: [
          { position: 1, conjunction: '', terms: [${JSON.stringify(TERMS[0])}] }] }),
      })`,
    '@/api/templates': `${io}
      export default (path) => ({
        getParameters: (uid) => read('templateParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(TERMS)} }]),
        create: (data) => write('createTemplate:' + path, data,
          { uid: 'Template_new', name: data.name, name_plain: data.name, status: 'Final' }),
        approve: (uid) => write('approveTemplate:' + uid),
      })`,
    '@/api/concepts': `${io}
      export default { create: (data, source) => write('createConcept:' + source, data,
        { uid: 'TextValue_new', name: data.name ?? data.value }) }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ rowsPerPage: 10, drawer: false, sidebarAutoMinimize: false,
        addBreadcrumbsLevel() {} })
      export const useAppStore = () => store`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => false })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
    // The selected study as the general store keeps it.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: ${JSON.stringify(STUDY)},
        selectedStudyVersion: null,
        studyId: '${STUDY_ID}',
        trialPhases: [],
        fetchTrialPhases() { window.fixture.reads.push('trialPhases') },
      }))`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-criteria-test-'))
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
        'luxon',
        'dompurify',
        'lodash/get',
        'lodash/isEqual',
        'lodash/isEmpty',
        '@formkit/drag-and-drop/vue',
        '@vueup/vue-quill',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'study-criteria-fixture',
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
        name: 'study-criteria-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [panel, , props] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import Panel from '@/components/studies/${panel}.vue'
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
      viewport: { width: 1600, height: 1000 },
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
    const reads = () => state('reads')
    const settled = async () => {
      let count = -1
      for (;;) {
        const now = (await reads()).length
        if (now === count) return now
        count = now
        await page.waitForTimeout(400)
      }
    }
    return {
      page,
      errors,
      setLanguage: (language) =>
        page.evaluate((l) => {
          window.fixture.i18n.global.locale.value = l
        }, language),
      reads,
      settled,
      writes: () => state('writes'),
      notices: () => state('notices'),
      closed: () => state('closed'),
      // No element was made from a value read from the server or typed.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'inc, ag, id, cs, dx, ins, gp, old, typed'
            ).length
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (page) =>
  page.locator('.v-overlay--active[role="dialog"]').last()
const dataTable = (page) => page.locator('[data-cy="data-table"]').first()
// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
// The cells of one column of the first data table, found by its title, as the reader sees them.
const column = (page, title) =>
  page.evaluate((wanted) => {
    const grid = document.querySelector('[data-cy="data-table"]')
    const titles = [...grid.querySelectorAll('thead th')].map((th) =>
      th.innerText.trim()
    )
    const index = titles.indexOf(wanted)
    if (index < 0) return null
    return [...grid.querySelectorAll('tbody > tr')]
      .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
      .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
  }, title)
async function openActions(page, text, m) {
  await button(
    dataTable(page)
      .locator('tbody tr')
      .filter({ hasText: text, visible: true }),
    m._global.actions
  ).click()
}
async function closeMenu(page) {
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}
async function chooseAction(page, text, m, label) {
  await openActions(page, text, m)
  await menuItems(page)
    .filter({ hasText: exactly(label) })
    .click()
}
// Opens a select by its field and picks a choice by its text as read.
async function choose(page, input, text) {
  await input
    .locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
    )
    .click()
  await page
    .locator('.v-overlay--active .v-list-item')
    .filter({ hasText: exactly(text) })
    .first()
    .click()
}
const stepTitles = (wizard) => wizard.locator('.v-stepper-item__title')
const activeStep = (wizard) => wizard.locator('.v-window-item--active')
const messages = (scope) => scope.locator('.v-messages__message')
const TOOLBAR = [
  'bold',
  'italic',
  'underline',
  'subscript',
  'superscript',
  'ordered_list',
  'bullet_list',
]

test('the Study Criteria page panel and its dialogs read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['EligibilityCriteriaTable', 'key_criteria_of', ['{order}']],
    [
      'EligibilityCriteriaTable',
      'update_version_message',
      ['{oldVersion}', '{newVersion}'],
    ],
    ['EligibilityCriteriaForm', 'add_title', ['{criteriaType}']],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const placeholder of placeholders) {
      assert.ok(EN[section][key].includes(placeholder))
      assert.ok(JA[section][key].includes(placeholder))
    }
  }
  // The English the screens showed before stays as it was: the title is what the code used to join, and the
  // version prompt keeps its words (each part now on its own line, where the old join showed '<br>' as text).
  assert.equal(
    fill(EN.EligibilityCriteriaForm.add_title, { criteriaType: 'x y' }),
    `${EN._global.add} x y`
  )
  assert.equal(
    fill(EN.EligibilityCriteriaTable.update_version_message, {
      oldVersion: 'A',
      newVersion: 'B',
    }),
    [
      EN.EligibilityCriteriaTable.update_version_alert,
      `${EN.EligibilityCriteriaTable.previous_version} A`,
      `${EN.EligibilityCriteriaTable.new_version} B`,
    ].join('\n')
  )

  await t.test(
    'study criteria: columns, named controls and row actions follow a language change; prompts carry the texts as read',
    async () => {
      const o = await open('criteria')
      const { page } = o
      await expect(
        dataTable(page)
          .getByText('No prior insulin <ins>')
          .filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      // The edit dialog is mounted with the table and reads the parameter types it offers; the table reads the
      // study's design populations once.
      assert.deepEqual((await o.reads()).sort(), [
        'criteria:inclusion criteria <inc>',
        'parameterTypes',
        'populations:{"page_size":0}',
        'trialPhases',
      ])
      // The key criteria boxes are offered in the table's edit mode.
      await page.locator('[data-cy="edit-study-criteria-in-table"]').click()
      const keyCriteria = (m, order) =>
        dataTable(page).getByRole('checkbox', {
          name: fill(m.EligibilityCriteriaTable.key_criteria_of, { order }),
          exact: true,
        })
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of [
          '#',
          // The criteria type's name as read.
          'Inclusion Criteria <inc>',
          m.EligibilityCriteriaTable.guidance_text,
          m.EligibilityCriteriaTable.key_criteria,
          m._global.modified,
          m._global.modified_by,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        const names = await column(page, 'Inclusion Criteria <inc>')
        assert.deepEqual(
          [names[0], names[1], names[3]],
          [
            'Age at least 18 years <ag>',
            'Signed [TextValue] consent',
            'No prior insulin <ins>',
          ]
        )
        assert.ok(names[2].startsWith('Documented diagnosis <dx>'))
        assert.deepEqual(
          await column(page, m.EligibilityCriteriaTable.guidance_text),
          ['Check the <id> card', 'Consent <cs> form', '', '']
        )
        // Each key criteria box is named by its criterion's order and keeps its state.
        await expect(keyCriteria(m, 1)).toBeChecked()
        await expect(keyCriteria(m, 2)).not.toBeChecked()
        await expect(keyCriteria(m, 4)).toBeChecked()
        await expect(
          button(page, m.EligibilityCriteriaTable.add_criteria)
        ).toBeVisible()
        await expect(
          page.getByRole('checkbox', {
            name: m.NNTable.reorder_content,
            exact: true,
          })
        ).not.toBeChecked()
        // A criterion longer than a dataset takes is marked by a named warning.
        await expect(
          dataTable(page).getByRole('img', {
            name: m.EligibilityCriteriaTable.criteria_length_warning,
            exact: true,
          })
        ).toHaveCount(1)
        await openActions(page, 'Age at least', m)
        await expect(menuItems(page)).toHaveText([
          m.EligibilityCriteriaTable.update_version_tooltip,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
        await openActions(page, 'Documented diagnosis', m)
        await expect(menuItems(page)).toHaveText([
          m.EligibilityCriteriaTable.update_version_retired_tooltip,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
        await openActions(page, 'No prior insulin', m)
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // A key criteria box sends the criterion's uid and the new state, then the table is read again (the double
      // answers with the same rows, so the box shows the state as read).
      await o.setLanguage('ja')
      await keyCriteria(JA, 2).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['keyCriteria:StudyCriteria_2'])
      assert.deepEqual((await o.writes())[0].data, {
        studyUid: STUDY_UID,
        value: true,
      })

      // A newer version of the template: one message around both versions as read, escaped once, one per line.
      for (const [language, m, answer, written] of [
        [
          'ja',
          JA,
          JA.EligibilityCriteriaTable.keep_old_version,
          'acceptVersion:StudyCriteria_1',
        ],
        [
          'en',
          EN,
          EN.EligibilityCriteriaTable.use_new_version,
          'latestVersion:StudyCriteria_1',
        ],
      ]) {
        await o.setLanguage(language)
        await chooseAction(
          page,
          'Age at least',
          m,
          m.EligibilityCriteriaTable.update_version_tooltip
        )
        const prompt = dialog(page)
        await expect(prompt.locator('.dialogText')).toHaveText(
          exactly(
            fill(m.EligibilityCriteriaTable.update_version_message, {
              oldVersion: 'Age at least 18 years <ag>',
              newVersion: 'Age at least 18 years <ag> at screening',
            }).replace(/\n/g, '')
          )
        )
        await expect(prompt.locator('.dialogText br')).toHaveCount(2)
        await expect(
          button(prompt, m.EligibilityCriteriaTable.keep_old_version)
        ).toBeVisible()
        await button(prompt, answer).click()
        await expect(prompt).toBeHidden()
        await expect
          .poll(async () => (await o.writes()).at(-1)?.name)
          .toBe(written)
        assert.deepEqual((await o.writes()).at(-1).data, {
          studyUid: STUDY_UID,
        })
      }
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.EligibilityCriteriaTable.update_version_successful])

      // Removing: the criterion's plain text as read, without its parameter brackets, in the prompt; the prompt's
      // buttons are its own, worded now.
      for (const [text, shown] of [
        ['Age at least', 'Age at least 18 years <ag>'],
        ['Signed', 'Signed TextValue consent'],
      ]) {
        for (const [language, m] of [
          ['ja', JA],
          ['en', EN],
        ]) {
          await o.setLanguage(language)
          await chooseAction(page, text, m, m._global.delete)
          const prompt = dialog(page)
          await expect(prompt.locator('.dialogText')).toHaveText(
            exactly(
              fill(m.EligibilityCriteriaTable.confirm_delete, {
                criterion: shown,
              })
            )
          )
          await button(prompt, m._global.cancel).click()
          await expect(prompt).toBeHidden()
        }
      }
      await o.setLanguage('ja')
      await chooseAction(page, 'No prior insulin', JA, JA._global.delete)
      await button(dialog(page), JA._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).at(-1)?.name)
        .toBe('deleteStudyCriteria:StudyCriteria_4')
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.EligibilityCriteriaTable.delete_success)

      // A criterion's history: its title carries the uid as read; its columns follow the language.
      await chooseAction(page, 'Age at least', JA, JA._global.history)
      const history = dialog(page)
      const historyTitle = (m) =>
        exactly(
          fill(m.EligibilityCriteriaTable.study_criteria_history_title, {
            studyCriteriaUid: 'StudyCriteria_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(
        historyTitle(JA)
      )
      const historyReads = await o.settled()
      assert.ok(
        (await o.reads()).includes('criteriaAudit:StudyCriteria_1'),
        'the criterion history is read'
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          historyTitle(m)
        )
        await expect(
          header(history, m.EligibilityCriteriaTable.key_criteria)
        ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      // Reordering is offered once the table's edit mode is closed by its button, named in the reader's language.
      await o.setLanguage('ja')
      await button(page, JA._global.close_edit_mode).click()
      await o.setLanguage('en')
      // Reordering: the rows drawn for dragging word their key criteria Yes/No in the reader's language.
      await page
        .getByRole('checkbox', {
          name: EN.NNTable.reorder_content,
          exact: true,
        })
        .check()
      const keyCells = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('tbody')]
            .filter((body) => body.offsetParent !== null)
            .flatMap((body) =>
              // After the order, the criterion, its guidance and its identifier.
              [...body.rows].map((row) => row.cells[5]?.innerText.trim())
            )
        )
      await expect.poll(keyCells).toHaveLength(4)
      const sorting = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect
          .poll(keyCells)
          .toEqual([m._global.yes, m._global.no, m._global.no, m._global.yes])
      }
      assert.equal((await o.reads()).length, sorting)
      await page
        .getByRole('checkbox', {
          name: EN.NNTable.reorder_content,
          exact: true,
        })
        .uncheck()

      // The named add button opens the wizard titled with the criteria type as read.
      await o.setLanguage('ja')
      await button(page, JA.EligibilityCriteriaTable.add_criteria).click()
      const wizard = page.locator('.horizontal-stepper-form')
      await expect(wizard.locator('.dialog-title')).toHaveText(
        exactly(
          fill(JA.EligibilityCriteriaForm.add_title, {
            criteriaType: 'inclusion criteria <inc>',
          })
        )
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add study criteria: the steps of each method follow a language change while the method, step, selections and typed text stay; requests carry codes as read',
    async () => {
      const o = await open('criteriaForm')
      const { page } = o
      const wizard = page.locator('.horizontal-stepper-form')
      const title = (m) =>
        exactly(
          fill(m.EligibilityCriteriaForm.add_title, {
            criteriaType: 'inclusion criteria <inc>',
          })
        )
      await expect(wizard.locator('.dialog-title')).toHaveText(title(JA))
      const radio = (m, key) =>
        wizard
          .getByRole('radiogroup', {
            name: m.EligibilityCriteriaForm.creation_mode_label,
            exact: true,
          })
          .getByRole('radio', {
            name: m.EligibilityCriteriaForm[key],
            exact: true,
          })
      const steps = {
        template: (m) => [
          m.EligibilityCriteriaForm.creation_mode_label,
          m.EligibilityCriteriaForm.select_criteria_templates,
        ],
        select: (m) => [
          m.EligibilityCriteriaForm.creation_mode_label,
          m.EligibilityCriteriaForm.select_criteria,
        ],
        scratch: (m) => [
          m.EligibilityCriteriaForm.creation_mode_label,
          m.EligibilityCriteriaForm.create_from_scratch,
          m.EligibilityCriteriaForm.create_criteria,
        ],
      }
      const methods = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(wizard.locator('.dialog-title')).toHaveText(title(m))
        await expect(stepTitles(wizard)).toHaveText(steps.template(m))
        await expect(radio(m, 'create_from_template')).toBeChecked()
        await expect(radio(m, 'select_from_studies')).not.toBeChecked()
        await expect(radio(m, 'create_from_scratch')).not.toBeChecked()
      }
      assert.equal((await o.reads()).length, methods)

      // From standards: the templates of the type as read, a named way to remove a chosen one, and the batch
      // request.
      await o.setLanguage('ja')
      await button(wizard, JA._global.continue).click()
      const templates = activeStep(wizard).locator('[data-cy="data-table"]')
      await expect(
        templates.getByText('Age at least 18 years <ag>')
      ).toBeVisible()
      assert.ok(
        (await o.reads()).includes('criteriaPreInstances:CTTerm_inclusion'),
        'the templates of the criteria type are read'
      )
      await button(templates, JA.StudyObjectiveForm.copy_template).click()
      const removeTemplate = (m) =>
        button(
          wizard,
          fill(m.StudySelectionTable.remove_selected_item, {
            name: 'Age at least 18 years <ag>',
          })
        )
      await expect(removeTemplate(JA)).toBeVisible()
      const chosen = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(wizard.locator('.dialog-title')).toHaveText(title(m))
        await expect(stepTitles(wizard)).toHaveText(steps.template(m))
        // The wizard stays on its second step with the chosen template.
        await expect(removeTemplate(m)).toBeVisible()
        await expect(
          wizard.getByRole('checkbox', {
            name: m.StudyObjectiveForm.show_pre_instances,
            exact: true,
          })
        ).toBeChecked()
        await expect(
          activeStep(wizard).getByText(m.StudyObjectiveForm.copy_instructions, {
            exact: true,
          })
        ).toBeVisible()
        for (const title of [
          m._global.number,
          m.EligibilityCriteriaForm.criteria_template,
          m.EligibilityCriteriaForm.guidance_text,
        ])
          await expect(header(templates, title), title).toHaveCount(1)
        for (const title of [
          m.EligibilityCriteriaForm.criteria_text,
          m.EligibilityCriteriaForm.guidance_text,
        ])
          await expect(
            header(activeStep(wizard).locator('table').first(), title),
            title
          ).toHaveCount(1)
        await expect(
          button(templates, m.StudyObjectiveForm.copy_template)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, chosen)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(wizard, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['batchCreateStudyCriteria'])
      assert.deepEqual((await o.writes())[0].data, [
        {
          criteria_template_uid: 'CriteriaTemplate_1',
          parameter_terms: PRE_INSTANCES[0].parameter_terms,
          library_name: 'Sponsor',
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.EligibilityCriteriaForm.add_success])
      await expect.poll(() => o.closed()).toBe(1)
      await expect(stepTitles(wizard)).toHaveText(steps.template(JA))

      // From studies: the study chooser's required message follows the language; the chosen criterion is copied
      // with its template and values as read.
      await radio(JA, 'select_from_studies').check()
      await expect(stepTitles(wizard)).toHaveText(steps.select(JA))
      const study = (m) =>
        wizard.getByRole('combobox', {
          name: m.StudyQuickSelectForm.study_id_or_acronym,
          exact: true,
        })
      await button(wizard, JA._global.continue).click()
      await expect(study(JA)).toHaveAccessibleDescription(JA._errors.required)
      const refused = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.select(m))
        await expect(radio(m, 'select_from_studies')).toBeChecked()
        await expect(study(m)).toHaveAccessibleDescription(m._errors.required)
      }
      assert.equal((await o.reads()).length, refused)
      await choose(page, study(EN), 'PS-PINE-101 (PINE <old>)')
      await button(wizard, EN._global.continue).click()
      const copyTable = activeStep(wizard).locator('[data-cy="data-table"]')
      await expect(copyTable.getByText('No prior insulin <ins>')).toBeVisible()
      assert.ok(
        (await o.reads()).includes(
          'otherCriteria:Study_PINE_101:Inclusion Criteria <inc>'
        ),
        'the other study criteria of the type are read'
      )
      await button(copyTable, EN.StudySelectionTable.copy_item).click()
      const removeCriterion = (m) =>
        button(
          wizard,
          fill(m.StudySelectionTable.remove_selected_item, {
            name: 'No prior insulin <ins>',
          })
        )
      await expect(removeCriterion(EN)).toBeVisible()
      // The chosen criterion's guidance as read, from its template.
      await expect(
        activeStep(wizard)
          .locator('table')
          .first()
          .getByText('Ask the <gp>', { exact: true })
      ).toBeVisible()
      const copied = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.select(m))
        await expect(removeCriterion(m)).toBeVisible()
        await expect(
          wizard.getByText(m.EligibilityCriteriaForm.selected_criteria, {
            exact: true,
          })
        ).toBeVisible()
        for (const title of [
          m.Study.study_id,
          m.EligibilityCriteriaForm.criteria_text,
          m.EligibilityCriteriaForm.guidance_text,
        ])
          await expect(header(copyTable, title), title).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, copied)
      await button(wizard, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([
          'batchCreateStudyCriteria',
          'createStudyCriteria',
          'batchCreateStudyCriteria',
        ])
      assert.deepEqual((await o.writes())[1].data, {
        criteria_data: {
          parameter_terms: OTHER_CRITERIA[0].criteria.parameter_terms,
          criteria_template_uid: 'CriteriaTemplate_101',
          library_name: 'Sponsor',
        },
      })
      assert.deepEqual((await o.writes())[2].data, [])
      await expect.poll(() => o.closed()).toBe(2)

      // From scratch: the template editor and the guidance text editor are named text boxes; their placeholders,
      // toolbars and the required message follow the language; typed guidance and focus stay.
      await o.setLanguage('ja')
      await radio(JA, 'create_from_scratch').check()
      await expect(stepTitles(wizard)).toHaveText(steps.scratch(JA))
      await button(wizard, JA._global.continue).click()
      const editor = (m) =>
        wizard.getByRole('textbox', {
          name: m.EligibilityCriteriaForm.criteria_template,
          exact: true,
        })
      const guidance = (m) =>
        wizard.getByRole('textbox', {
          name: m.CriteriaTemplateForm.guidance_text,
          exact: true,
        })
      await expect(editor(JA)).toBeVisible()
      await expect(guidance(JA)).toBeVisible()
      await button(wizard, JA._global.continue).click()
      await expect(messages(activeStep(wizard))).toHaveText([
        JA._errors.required,
      ])
      await guidance(JA).click()
      await page.keyboard.type('Read the <typed> leaflet')
      const empty = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(editor(m)).toHaveAttribute(
          'data-placeholder',
          m.EligibilityCriteriaForm.criteria_template
        )
        await expect(guidance(m)).toHaveAttribute(
          'data-placeholder',
          m.CriteriaTemplateForm.guidance_text
        )
        await expect(guidance(m)).toHaveText('Read the <typed> leaflet')
        await expect(guidance(m)).toBeFocused()
        await expect(messages(activeStep(wizard))).toHaveText([
          m._errors.required,
        ])
        // Both editors' toolbars are named in the reader's language.
        for (const name of TOOLBAR)
          await expect(
            button(wizard, m.NNTemplateInputField[`toolbar_${name}`]),
            name
          ).toHaveCount(2)
      }
      assert.equal((await o.reads()).length, empty)
      assert.deepEqual(
        (await o.writes()).map((w) => w.name),
        [
          'batchCreateStudyCriteria',
          'createStudyCriteria',
          'batchCreateStudyCriteria',
        ]
      )
      // The template text: the parameter list offers each type as read; the template is created with the typed
      // guidance and the criteria type's code.
      await editor(EN).click()
      await page.keyboard.type('Age at least [')
      const offered = wizard.locator('[data-cy="types-dropdown"] .v-list-item')
      await expect(offered).toHaveCount(2)
      await offered.first().click()
      await expect(editor(EN)).toHaveText('Age at least [Activity]')
      await button(wizard, EN._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).slice(3))
        .toEqual([
          'createCriteriaTemplate',
          'approveCriteriaTemplate:CriteriaTemplate_new',
        ])
      const created = (await o.writes())[3].data
      assert.match(created.name, /^<p>Age at least \[Activity\]\s*<\/p>$/)
      assert.equal(
        created.guidance_text,
        '<p>Read the &lt;typed&gt; leaflet</p>'
      )
      assert.equal(created.library_name, 'User Defined')
      assert.equal(created.type_uid, 'CTTerm_inclusion')
      assert.equal(created.study_uid, STUDY_UID)

      // The criterion's values: the parameter as read names its field; the request carries the chosen term.
      const parameter = activeStep(wizard).getByRole('combobox', {
        name: 'Activity',
        exact: true,
      })
      await expect(parameter).toBeVisible()
      await choose(page, parameter, '21 years')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(parameter).toBeVisible()
        await expect(
          activeStep(wizard).getByText(m.ParameterValueSelector.preview, {
            exact: true,
          })
        ).toBeVisible()
      }
      await button(wizard, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).at(-1))
        .toBe('createStudyCriteria')
      const added = (await o.writes()).at(-1).data.criteria_data
      assert.equal(added.criteria_template_uid, 'CriteriaTemplate_new')
      assert.equal(added.library_name, 'Sponsor')
      assert.deepEqual(
        added.parameter_terms[0].terms.map((term) => term.uid),
        ['Term_age21']
      )
      await expect.poll(() => o.closed()).toBe(3)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit study criteria: the template, its values and the key criteria choice follow a language change; a message already shown is reworded',
    async () => {
      const o = await open('criteriaEdit')
      const { page } = o
      const edit = dialog(page)
      await expect(edit.locator('.dialog-title')).toHaveText(
        exactly(JA.EligibilityCriteriaEditForm.title)
      )
      const parameter = edit.getByRole('combobox', {
        name: 'Activity',
        exact: true,
      })
      const keyCriteria = (m) =>
        edit.getByRole('radiogroup', {
          name: m.EligibilityCriteriaEditForm.key_criteria,
          exact: true,
        })
      const answer = (m, key) =>
        keyCriteria(m).getByRole('radio', { name: m._global[key], exact: true })
      await expect(answer(JA, 'yes')).toBeChecked()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'criteriaObject:StudyCriteria_1',
        'object:/criteria:Criteria_1',
        'objectParameters:/criteria:Criteria_1',
        'parameterTypes',
        'templateParameters:/criteria-templates:CriteriaTemplate_1',
      ])
      await answer(JA, 'no').check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(edit.locator('.dialog-title')).toHaveText(
          exactly(m.EligibilityCriteriaEditForm.title)
        )
        await expect(
          edit.locator('.text-headline-small').filter({
            hasText: exactly(m.EligibilityCriteriaEditForm.key_criteria),
          })
        ).toHaveCount(1)
        // The choice stays, by its value.
        await expect(answer(m, 'no')).toBeChecked()
        await expect(answer(m, 'yes')).not.toBeChecked()
        await expect(edit.getByText('Age at least [Activity]')).toBeVisible()
        // The template's guidance as read.
        await expect(
          edit.getByText(m.CriteriaTemplateForm.guidance_text, { exact: true })
        ).toBeVisible()
        await expect(edit.getByText('Check the <id> card')).toBeVisible()
        await expect(
          button(edit, m.StudySelectionEditForm.edit_syntax)
        ).toBeVisible()
        await expect(parameter).toBeVisible()
        await expect(button(edit, m._global.save)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, count)

      // A value left out: the required message follows the language; nothing is read or sent.
      await parameter
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .locator('.v-field__clearable .v-icon')
        .click()
      await button(edit, EN._global.save).click()
      await expect(parameter).toHaveAccessibleDescription(EN._errors.required)
      const refused = await o.settled()
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await o.setLanguage(language)
        await expect(parameter).toHaveAccessibleDescription(m._errors.required)
        await expect(answer(m, 'no')).toBeChecked()
      }
      assert.equal((await o.reads()).length, refused)
      assert.deepEqual(await o.writes(), [])
      await choose(page, parameter, '21 years')
      await edit.locator('.dialog-title').click()
      await button(edit, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['patchStudyCriteria:StudyCriteria_1'])
      const sent = (await o.writes())[0].data
      assert.equal(sent.key_criteria, false)
      assert.equal(sent.criteria_template_uid, 'CriteriaTemplate_1')
      assert.equal(sent.library_name, 'Sponsor')
      assert.deepEqual(
        sent.parameter_terms[0].terms.map((term) => term.uid),
        ['Term_age21']
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.EligibilityCriteriaEditForm.update_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

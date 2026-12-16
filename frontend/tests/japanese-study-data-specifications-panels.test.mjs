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
import { en as vuetifyEn, ja as vuetifyJa } from 'vuetify/locale'

// PLAN-42: the panels of the Study Data Specifications page (the study activity instances and the operational SoA)
// and the dialogs the instances open (edit or add an activity's instances, update one instance to its new version,
// review the instance updates in a batch). Rendered from the shipped English and Japanese catalogs with a synthetic
// PS-PINE-204 study, the real study activities store and typed doubles of the APIs the panels and dialogs read.
// Every value read from the server is drawn as read and escaped once (the fixtures carry markup-like text), and that
// includes the state of each instance, which is the server's own state code. A language change rewords what is on
// screen from what was already read: no new read, nothing sent, and choices, focus, expanded rows and open dialogs
// stay. The dialogs and the table's edit mode send what they sent before.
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
const VUETIFY = { en: vuetifyEn, ja: vuetifyJa }
const fill = (message, values) =>
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exactly = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)
const list = (m, values) => values.join(m.StudyMetadataSummary.value_separator)
const plain = (html) => html.replace(/<\/?strong>/g, '')

const STUDY_UID = 'Study_PINE_204'
const STUDY_ID = 'PS-PINE-204'
const AUTHOR = 'pine.author@example.org'
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
const VISITS = [
  { uid: 'StudyVisit_1', visit_name: 'V1 <vone>' },
  { uid: 'StudyVisit_2', visit_name: 'V2' },
]
const CLASS_LAB = { uid: 'Class_lab', name: 'Laboratory <cls>' }
const CLASS_RESULT = { uid: 'Class_result', name: 'Lab result <cls2>' }
// The library's activity instances (as the activity instances endpoint lists them), with their items.
const items = (...list) =>
  list.map(([label, terms, units = []]) => ({
    activity_item_class: { name: label },
    ct_terms: terms.map((name) => ({ name })),
    unit_definitions: units.map((name) => ({ name })),
  }))
const AI1 = {
  uid: 'ActivityInstance_1',
  name: 'HbA1c in blood <ai1>',
  activity_instance_class: CLASS_LAB,
  topic_code: 'HBA1C_B <tc>',
  test_name_code: 'HBA1C',
  specimen: 'Blood <bl>',
  standard_unit: '% <u>',
  adam_param_code: 'HBA1CB',
  status: 'Final',
  is_required_for_activity: true,
  is_default_selected_for_activity: false,
  activity_items: items(
    ['Specimen <ic>', ['Blood <bl>', 'Serum']],
    ['Unit', [], ['% <u>']]
  ),
}
const AI2 = {
  uid: 'ActivityInstance_2',
  name: 'HbA1c in plasma <ai2>',
  activity_instance_class: CLASS_LAB,
  topic_code: 'HBA1C_P',
  adam_param_code: null,
  status: 'Final',
  is_required_for_activity: false,
  is_default_selected_for_activity: true,
  activity_items: items(['Specimen <ic>', ['Plasma <pl>']]),
}
const AI3 = {
  uid: 'ActivityInstance_3',
  name: 'HbA1c capillary <ai3>',
  activity_instance_class: CLASS_LAB,
  topic_code: 'HBA1C_C',
  adam_param_code: 'HBA1CC',
  status: 'Final',
  is_required_for_activity: false,
  is_default_selected_for_activity: false,
  activity_items: [],
}
const AI_GLUCOSE = {
  uid: 'ActivityInstance_glucose',
  name: 'Glucose in serum <aig>',
  activity_instance_class: CLASS_LAB,
  topic_code: 'GLUC',
  adam_param_code: 'GLUC',
  status: 'Final',
}
const PULSE = {
  uid: 'ActivityInstance_pulse',
  name: 'Pulse <pls>',
  activity_instance_class: { uid: 'Class_vs', name: 'Vital sign <vsc>' },
  topic_code: 'PULSE',
  adam_param_code: 'PULSE',
  status: 'Final',
  is_required_for_activity: false,
  is_default_selected_for_activity: false,
  activity_items: [],
}
const BLOOD_PRESSURE = {
  ...PULSE,
  uid: 'ActivityInstance_bp',
  name: 'Blood pressure <bp>',
  topic_code: 'SYSBP',
  adam_param_code: 'SYSBP',
}
const LIBRARY = {
  'HbA1c <lab>': [AI1, AI2, AI3],
  'Vital signs <vit>': [PULSE, BLOOD_PRESSURE],
  'Informed consent <inf>': [],
}
const HBA1C = {
  uid: 'Activity_hba1c',
  name: 'HbA1c <lab>',
  library_name: 'Sponsor',
  is_data_collected: true,
}
const GLUCOSE = {
  uid: 'Activity_glucose',
  name: 'Glucose <glu>',
  library_name: 'Sponsor',
  is_data_collected: true,
}
const VITALS = {
  uid: 'Activity_vitals',
  name: 'Vital signs <vit>',
  library_name: 'Sponsor',
  is_data_collected: true,
}
const CONSENT = {
  uid: 'Activity_consent',
  name: 'Informed consent <inf>',
  library_name: 'Requested <req>',
  is_data_collected: false,
}
const COLLECTED = { term_uid: 'CTTerm_collected', term_name: 'Collected <ot>' }
const INVESTIGATOR = {
  term_uid: 'CTTerm_investigator',
  term_name: 'Investigator <os>',
}
// The study activity instances as the study endpoint returns them. The state is the server's code.
const row = (number, activity, activityInstance, fields) => ({
  study_uid: STUDY_UID,
  study_activity_uid: `StudyActivity_${number}`,
  study_activity_instance_uid: `StudyActivityInstance_${number}`,
  study_soa_group: { soa_group_term_name: 'PINE <soa>' },
  study_activity_group: { activity_group_name: 'Laboratory <grp>' },
  study_activity_subgroup: { activity_subgroup_name: 'Chemistry <sub>' },
  activity,
  activity_instance: activityInstance,
  latest_activity_instance: null,
  state: 'Review needed',
  is_reviewed: false,
  is_important: false,
  keep_old_version: false,
  is_activity_instance_updated: false,
  baseline_visits: [],
  study_data_supplier_uid: null,
  study_data_supplier_name: null,
  origin_type: null,
  origin_source: null,
  ...fields,
})
const ROW1 = row(1, HBA1C, AI1, {
  is_important: true,
  baseline_visits: VISITS,
  study_data_supplier_uid: 'StudyDataSupplier_1',
  study_data_supplier_name: 'Central lab <sup>',
  origin_type: COLLECTED,
  origin_source: INVESTIGATOR,
  is_activity_instance_updated: true,
  latest_activity_instance: {
    ...AI1,
    name: 'HbA1c in whole blood <ai1n>',
    activity_instance_class: CLASS_RESULT,
    topic_code: 'HBA1C_WB <tcn>',
  },
})
const ROW2 = row(2, GLUCOSE, AI_GLUCOSE, {
  state: 'Reviewed',
  is_reviewed: true,
  is_activity_instance_updated: true,
  keep_old_version: true,
  latest_activity_instance: { ...AI_GLUCOSE, name: 'Glucose <aig2>' },
})
const ROW3 = row(3, VITALS, null, { state: 'Add instance' })
const ROW4 = row(4, CONSENT, null, { state: 'Not applicable' })
const ROW5 = row(5, HBA1C, AI3, {
  state: 'Remove instance',
  is_activity_instance_updated: true,
  latest_activity_instance: { ...AI3, status: 'Retired' },
})
const ROWS = [ROW1, ROW2, ROW3, ROW4, ROW5]
const STUDY_SUPPLIERS = [
  {
    study_data_supplier_uid: 'StudyDataSupplier_1',
    name: 'Central lab <sup>',
    data_supplier_uid: 'DataSupplier_1',
  },
  {
    study_data_supplier_uid: 'StudyDataSupplier_2',
    name: 'Site <site>',
    data_supplier_uid: 'DataSupplier_2',
  },
]
const LIBRARY_SUPPLIERS = [
  {
    uid: 'DataSupplier_1',
    origin_type: { term_uid: 'CTTerm_collected' },
    origin_source: { term_uid: 'CTTerm_investigator' },
  },
  { uid: 'DataSupplier_2', origin_type: null, origin_source: null },
]
const TERMS = {
  originType: [
    { term_uid: 'CTTerm_collected', sponsor_preferred_name: 'Collected <ot>' },
    { term_uid: 'CTTerm_derived', sponsor_preferred_name: 'Derived' },
  ],
  originSource: [
    {
      term_uid: 'CTTerm_investigator',
      sponsor_preferred_name: 'Investigator <os>',
    },
    { term_uid: 'CTTerm_sponsor', sponsor_preferred_name: 'Sponsor <sp>' },
  ],
}
// The operational SoA as the flowchart endpoint returns it: four header rows (the epoch row also carries the
// server's topic code and ADaM parameter code titles), a SoA group, a group, a subgroup, an activity and its instance.
// Each data row refers to its study item, as the endpoint sends it; the screen keeps each row's open state by it.
const text = (value, style, refs) => ({ text: value, style, refs })
const OPERATIONAL = {
  num_header_rows: 4,
  rows: [
    {
      cells: [
        text(''),
        text('Topic Code <tch>'),
        text('ADaM Param Code <ach>'),
        text('Screening <epoch>'),
        text('Treatment <epoch>'),
      ],
    },
    {
      cells: [
        text('Visit short name'),
        text(''),
        text(''),
        text('V1 <vone>'),
        text('V2'),
      ],
    },
    {
      cells: [
        text('Study day <day>'),
        text(''),
        text(''),
        text('-14'),
        text('1'),
      ],
    },
    {
      cells: [
        text('Visit window (days)'),
        text(''),
        text(''),
        text('±3'),
        text('0'),
      ],
    },
    { cells: [text('PINE <soa>', 'soaGroup', [{ uid: 'StudySoAGroup_1' }])] },
    {
      cells: [
        text('Laboratory <grp>', 'group', [{ uid: 'StudyActivityGroup_1' }]),
      ],
    },
    {
      cells: [
        text('Chemistry <sub>', 'subGroup', [
          { uid: 'StudyActivitySubGroup_1' },
        ]),
      ],
    },
    {
      cells: [
        text('HbA1c <lab>', 'activity', [{ uid: 'StudyActivity_1' }]),
        text(''),
        text(''),
        text('X'),
        text(''),
      ],
    },
    {
      cells: [
        text('HbA1c in blood <ai1>', 'activityInstance', [
          { uid: 'StudyActivityInstance_1' },
        ]),
        text('HBA1C_B <tc>'),
        text('HBA1CB'),
        text('X'),
        text(''),
      ],
    },
  ],
}
const audit = (item) => [
  {
    ...item,
    change_type: 'Create',
    start_date: '2026-11-02T10:00:00Z',
    end_date: null,
    author_username: AUTHOR,
  },
]
// Elements made from a value read from the server, if one were drawn as markup.
const TAGS = [
  'vone',
  'cls',
  'cls2',
  'ai1',
  'ai1n',
  'ai2',
  'ai3',
  'aig',
  'aig2',
  'pls',
  'bp',
  'vsc',
  'tc',
  'tcn',
  'bl',
  'u',
  'ic',
  'pl',
  'lab',
  'glu',
  'vit',
  'inf',
  'req',
  'ot',
  'os',
  'sp',
  'sup',
  'site',
  'soa',
  'grp',
  'sub',
  'tch',
  'ach',
  'epoch',
  'day',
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/library/activity_instances/:id', name: 'ActivityInstanceOverview', component: page },
    ] })
    // The stores live before a panel is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component, props)) })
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
  const panel = (file, props = '{}') => `
    import { mount, on } from '/prelude.js'
    import Panel from '@/components/studies/${file}.vue'
    await mount(Panel, ${props})`
  const edit = (activity) =>
    panel(
      'StudyActivityInstancesEditForm',
      `{ open: true, editedActivity: ${JSON.stringify(activity)}, onClose: on('close') }`
    )
  const update = (activity) =>
    panel(
      'UpdateActivityInstanceForm',
      `{ open: true, activity: ${JSON.stringify(activity)}, onClose: on('close') }`
    )
  // Page name: [module, flags]. refuseSuppliers: the study data suppliers read for the edit mode is refused.
  // locked: a released study version is selected (read only). noUpdates: no instance has an update to review.
  const pages = {
    instances: [panel('StudyActivityInstancesTable'), {}],
    instancesRefused: [
      panel('StudyActivityInstancesTable'),
      { refuseSuppliers: true },
    ],
    instancesLocked: [panel('StudyActivityInstancesTable'), { locked: true }],
    editInstances: [edit(ROW1), {}],
    addInstance: [edit(ROW3), {}],
    noInstance: [edit(ROW4), {}],
    updateInstance: [update(ROW1), {}],
    updateRetired: [update(ROW5), {}],
    batch: [
      panel('BatchUpdateActivityInstanceForm', `{ onClose: on('close') }`),
      {},
    ],
    batchEmpty: [
      panel('BatchUpdateActivityInstanceForm', `{ onClose: on('close') }`),
      { noUpdates: true },
    ],
    operational: [panel('OperationalSoa'), {}],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data), headers: {} })
    }
    const refuse = (name) => {
      window.fixture.reads.push(name)
      return Promise.reject(new Error('Refused <ref>'))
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
      const rows = ${JSON.stringify(ROWS)}
      // The study activity instances, narrowed the way the server narrows them for the filters this page sends.
      const instances = (params) => {
        const filters = typeof params.filters === 'string' ? JSON.parse(params.filters) : params.filters
        let items = rows
        if (params.has_activity_instance) items = items.filter((r) => r.activity_instance)
        if (filters?.['activity.uid'])
          items = items.filter((r) => r.activity.uid === filters['activity.uid'].v[0])
        if (filters?.is_activity_instance_updated)
          items = items.filter((r) => r.is_activity_instance_updated && !r.keep_old_version && !flags().noUpdates)
        else if (filters?.keep_old_version) items = items.filter((r) => r.keep_old_version)
        return read('instances:' + JSON.stringify(filters ?? null) + (params.has_activity_instance ? ':linked' : ''),
          { items, total: items.length })
      }
      const api = {
        getStudyActivityInstances: (uid, params) => instances(params),
        getStudyActivityInstancesAuditTrail: () => read('instancesAudit', []),
        getStudyActivityInstanceAuditTrail: (uid, id) => read('instanceAudit:' + id, ${JSON.stringify(audit(ROW1))}),
        getStudyDataSuppliers: () => flags().refuseSuppliers ? refuse('studySuppliers')
          : read('studySuppliers', { items: ${JSON.stringify(STUDY_SUPPLIERS)} }),
        getBaselineVisitsForStudyActivityInstance: (uid, id) => read('baselineVisits:' + id, ${JSON.stringify(VISITS)}),
        getStudyProtocolFlowchart: (uid, params) => read('soa:' + params.layout, ${JSON.stringify(OPERATIONAL)}),
        // The row as the server returns it after a change; a change of the reviewed mark changes its state.
        updateStudyActivityInstance: (uid, id, data) => write('updateStudyActivityInstance:' + id, data,
          { ...rows.find((r) => r.study_activity_instance_uid === id), ...data,
            ...('is_reviewed' in data ? { state: data.is_reviewed ? 'Reviewed' : 'Review needed' } : {}) }),
        deleteStudyActivityInstance: (uid, id) => write('deleteStudyActivityInstance', { uid, id }),
        updateStudyActivityInstanceToLatest: (uid, id) => write('updateStudyActivityInstanceToLatest', { uid, id }),
        batchUpdateStudyActivityInstances: (uid, data) => write('batchUpdateStudyActivityInstances', data,
          data.map(() => ({ response_code: 200 }))),
        batchSelectStudyActivityInstances: (uid, data) => write('batchSelectStudyActivityInstances', data,
          data.map(() => ({ response_code: 201 }))),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/activities': `${io}
      const library = ${JSON.stringify(LIBRARY)}
      export default {
        get: (params, type) => read(type + ':' + params.activity_names[0],
          { items: library[params.activity_names[0]] ?? [], total: 0 }),
      }`,
    '@/api/dataSuppliers': `${io}
      export default { get: () => read('librarySuppliers', { items: ${JSON.stringify(LIBRARY_SUPPLIERS)} }) }`,
    '@/api/controlledTerminology/terms': `${io}
      const terms = ${JSON.stringify(TERMS)}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: terms[name] ?? [] }) }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    '@/utils/soaDownloads': `${io}
      export default {
        csvDownload: (layout) => write('download:csv', layout),
        excelDownload: (layout) => write('download:excel', layout),
        docxDownload: (layout) => write('download:docx', layout),
      }`,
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
        selectedStudyVersion: window.fixture.flags.locked ? '1.0' : null,
        studyId: '${STUDY_ID}',
      }))`,
  }
  const cacheDir = await mkdtemp(
    join(tmpdir(), 'osb-study-data-specifications-test-')
  )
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
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'study-data-specifications-fixture',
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
        name: 'study-data-specifications-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (id.startsWith('\0page:'))
            return pages[id.slice('\0page:'.length)][0]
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
      if (
        m.type() === 'warning' &&
        /Not found|Fall back|Unhandled error/.test(m.text())
      )
        errors.push(m.text())
    })
    await page.goto(server.resolvedUrls.local[0] + `${name}.html`)
    const state = (key) =>
      page.evaluate((k) => JSON.parse(JSON.stringify(window.fixture[k])), key)
    const reads = () => state('reads')
    // The number of reads once the screen has stopped reading.
    const settled = async () => {
      let count = -1
      for (;;) {
        const now = (await reads()).length
        if (now === count) return now
        count = now
        await page.waitForTimeout(400)
      }
    }
    // A select's input lies under its field: open the menu from the field and pick a choice by its text as read.
    const choose = async (input, text) => {
      await fieldOf(input).click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly(text) })
        .first()
        .click()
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
      events: () => state('events'),
      focusedName: () =>
        page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      choose,
      body: page.locator('[data-cy="form-body"]').first(),
      // No element was made from a value read from the server.
      injected: () =>
        page.evaluate(
          (tags) => document.querySelectorAll(tags.join(', ')).length,
          TAGS
        ),
    }
  }
}

const fieldOf = (input) =>
  input.locator(
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
  )
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const checkbox = (scope, name) =>
  scope.getByRole('checkbox', { name, exact: true })
const combobox = (scope, name) =>
  scope.getByRole('combobox', { name, exact: true })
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
// The cells of one column of a table, found by its title, as the reader sees them.
const columnOf = (grid, title) =>
  grid.evaluate((root, wanted) => {
    const titles = [...root.querySelectorAll('thead th')].map((th) =>
      th.innerText.trim()
    )
    const index = titles.indexOf(wanted)
    if (index < 0) return null
    return [...root.querySelectorAll('tbody > tr')]
      .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
      .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
  }, title)
// A column of the panel's data table, or of the table in an open dialog.
const column = (scope, title) =>
  columnOf(
    scope.locator(scope.goto ? '[data-cy="data-table"]' : 'table').first(),
    title
  )
// What a select of the table's edit mode shows as chosen.
const shown = (input) => fieldOf(input).locator('.selection-tooltip-wrapper')
const chips = (input) => fieldOf(input).locator('.v-chip__content')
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
// The name of a control in a row of the instances table.
const rowName = (m, fieldKey, activity, instance) =>
  instance
    ? fill(m.StudyActivityInstances.row_field_instance, {
        field: m.StudyActivityInstances[fieldKey],
        activity,
        instance,
      })
    : fill(m.StudyActivityInstances.row_field_activity, {
        field: m.StudyActivityInstances[fieldKey],
        activity,
      })
// The name of a control in a row of the edit dialog.
const instanceName = (m, fieldKey, instance) =>
  fill(m.StudyActivityInstances.instance_field, {
    field: m.StudyActivityInstances[fieldKey],
    instance,
  })
// The details of a library instance, one line each, as the edit dialog words them.
const detailLines = (m, instance) => {
  const s = m.StudyActivityInstances
  return [
    fill(s.details_class, { name: instance.activity_instance_class.name }),
    fill(s.details_topic_code, { code: instance.topic_code ?? '' }),
    fill(s.details_adam_param, { code: instance.adam_param_code ?? '' }),
    ...instance.activity_items.map((item) =>
      fill(s.details_item, {
        label: item.activity_item_class.name,
        values: list(
          m,
          (item.ct_terms.length ? item.ct_terms : item.unit_definitions).map(
            (value) => value.name
          )
        ),
      })
    ),
  ].map((line) => line.trim())
}

test('the Study Data Specifications page panels and dialogs read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['StudyActivityInstances', 'status_updated', []],
    [
      'StudyActivityInstances',
      'row_field_instance',
      ['{field}', '{activity}', '{instance}'],
    ],
    ['StudyActivityInstances', 'row_field_activity', ['{field}', '{activity}']],
    ['StudyActivityInstances', 'instance_field', ['{field}', '{instance}']],
    ['StudyActivityInstances', 'details_class', ['{name}']],
    ['StudyActivityInstances', 'details_topic_code', ['{code}']],
    ['StudyActivityInstances', 'details_adam_param', ['{code}']],
    ['StudyActivityInstances', 'details_item', ['{label}', '{values}']],
    ['StudyActivityUpdateForms', 'accept_instance', ['{instance}']],
    ['StudyActivityUpdateForms', 'decline_instance', ['{instance}']],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const m of [EN, JA])
      assert.deepEqual(
        m[section][key].match(/\{\w+\}/g) ?? [],
        placeholders,
        `${section}.${key}`
      )
  }
  // The details lines read in English exactly as the dialog built them before (each value as read).
  const before = (instance) => [
    `Class: ${instance.activity_instance_class.name}`,
    `Topic code: ${instance.topic_code}`,
    `ADaM param: ${instance.adam_param_code}`,
    ...instance.activity_items.map(
      (item) =>
        `${item.activity_item_class.name}: ${(item.ct_terms.length
          ? item.ct_terms
          : item.unit_definitions
        )
          .map((value) => value.name)
          .join(', ')}`
    ),
  ]
  assert.deepEqual(detailLines(EN, AI1), before(AI1))
  // The visits listed in the table use the catalog's existing separator row.
  assert.equal(EN.StudyMetadataSummary.value_separator, ', ')
  assert.equal(JA.StudyMetadataSummary.value_separator, '、')

  await t.test(
    'study activity instances: columns, values as read, status tabs, named controls and actions follow a language change',
    async () => {
      const o = await open('instances')
      const { page } = o
      await expect(
        dataTable(page)
          .getByText('HbA1c in blood <ai1>')
          .filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['instances:null'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = m.StudyActivityInstances
        for (const title of [
          s.state_actions,
          s.reviewed,
          m._global.library,
          m.StudyActivity.flowchart_group,
          m.StudyActivity.activity_group,
          m.StudyActivity.activity_sub_group,
          m.StudyActivity.activity,
          m.StudyActivity.data_collection,
          s.activity_instance,
          s.topic_code,
          s.test_name_code,
          s.specimen,
          s.standard_unit,
          s.adam_code,
          s.important,
          s.baseline_visits,
          s.data_supplier,
          s.origin_type,
          s.origin_source,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        // The state code is worded in Japanese; English draws the code as read.
        assert.deepEqual(await column(page, s.state_actions), [
          m.RecordStates.review_needed,
          m.RecordStates.reviewed,
          m.RecordStates.add_instance,
          m.RecordStates.not_applicable,
          m.RecordStates.remove_instance,
        ])
        assert.deepEqual(await column(page, m.StudyActivity.activity), [
          'HbA1c <lab>',
          'Glucose <glu>',
          'Vital signs <vit>',
          'Informed consent <inf>',
          'HbA1c <lab>',
        ])
        assert.deepEqual(await column(page, m.StudyActivity.data_collection), [
          m._global.yes,
          m._global.yes,
          m._global.yes,
          m._global.no,
          m._global.yes,
        ])
        assert.deepEqual(await column(page, s.activity_instance), [
          'HbA1c in blood <ai1>',
          'Glucose in serum <aig>',
          '',
          '',
          'HbA1c capillary <ai3>',
        ])
        assert.deepEqual(await column(page, s.important), [
          m._global.yes,
          '',
          '',
          '',
          '',
        ])
        assert.deepEqual(await column(page, s.baseline_visits), [
          list(m, ['V1 <vone>', 'V2']),
          '',
          '',
          '',
          '',
        ])
        assert.deepEqual(await column(page, s.data_supplier), [
          'Central lab <sup>',
          '',
          '',
          '',
          '',
        ])
        assert.deepEqual(await column(page, s.origin_type), [
          'Collected <ot>',
          '',
          '',
          '',
          '',
        ])
        // The status tabs: the icon-only ones are named by what they show.
        for (const name of [
          m._global.all,
          s.status_updated,
          m.StudyActivityTable.status_reviewed,
          m.StudyActivityTable.review_instances,
          m._global.edit_in_table,
        ])
          await expect(button(page, name), name).toBeVisible()
        // Each reviewed box is named by its column, the activity and the instance as read. An instance updated in
        // the library, with its update neither taken nor declined, cannot be marked reviewed.
        const reviewed = (activity, instance) =>
          checkbox(page, rowName(m, 'reviewed', activity, instance))
        await expect(
          reviewed('HbA1c <lab>', 'HbA1c in blood <ai1>')
        ).not.toBeChecked()
        await expect(
          reviewed('HbA1c <lab>', 'HbA1c in blood <ai1>')
        ).toBeDisabled()
        await expect(
          reviewed('Glucose <glu>', 'Glucose in serum <aig>')
        ).toBeChecked()
        await expect(
          reviewed('Glucose <glu>', 'Glucose in serum <aig>')
        ).toBeEnabled()
        await expect(reviewed('Vital signs <vit>')).toBeDisabled()
        await expect(reviewed('Informed consent <inf>')).toBeDisabled()
        await expect(
          reviewed('HbA1c <lab>', 'HbA1c capillary <ai3>')
        ).toBeDisabled()
        await openActions(page, 'HbA1c in blood', m)
        await expect(menuItems(page)).toHaveText([
          s.edit_relationship,
          s.delete_relationship,
          s.update_to_new_version,
          m._global.history,
        ])
        await closeMenu(page)
        await openActions(page, 'Vital signs', m)
        await expect(menuItems(page)).toHaveText([
          s.edit_relationship,
          s.delete_relationship,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // A status tab chosen in Japanese stays chosen in English; the filter it reads is the same code.
      await o.setLanguage('ja')
      await button(page, JA.StudyActivityInstances.status_updated).click()
      await expect
        .poll(o.reads)
        .toContain(
          'instances:{"is_activity_instance_updated":{"v":[true]},"keep_old_version":{"v":[false]}}'
        )
      await expect(
        dataTable(page).getByText('Glucose <glu>').filter({ visible: true })
      ).toHaveCount(0)
      const chosen = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          button(page, m.StudyActivityInstances.status_updated)
        ).toHaveClass(/v-btn--active/)
        assert.deepEqual(
          await column(page, m.StudyActivityInstances.activity_instance),
          ['HbA1c in blood <ai1>', 'HbA1c capillary <ai3>']
        )
      }
      assert.equal((await o.reads()).length, chosen)
      await button(page, EN._global.all).click()
      await expect(
        dataTable(page).getByText('Glucose <glu>').filter({ visible: true })
      ).toBeVisible()

      // Clearing a reviewed mark in Japanese sends what it sent before; the state comes back as read.
      await o.setLanguage('ja')
      await checkbox(
        page,
        rowName(JA, 'reviewed', 'Glucose <glu>', 'Glucose in serum <aig>')
      ).uncheck()
      await expect
        .poll(async () => (await o.writes()).at(-1))
        .toEqual({
          name: 'updateStudyActivityInstance:StudyActivityInstance_2',
          data: { is_reviewed: false },
        })
      await expect
        .poll(() => column(page, JA.StudyActivityInstances.state_actions))
        .toEqual([
          JA.RecordStates.review_needed,
          JA.RecordStates.review_needed,
          JA.RecordStates.add_instance,
          JA.RecordStates.not_applicable,
          JA.RecordStates.remove_instance,
        ])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // A released study version is read only: the review and edit buttons are named and disabled, and a row
      // offers only its history.
      const locked = await open('instancesLocked')
      await expect(
        dataTable(locked.page)
          .getByText('HbA1c in blood <ai1>')
          .filter({ visible: true })
      ).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await locked.setLanguage(language)
        for (const name of [
          m.StudyActivityTable.review_instances,
          m._global.edit_in_table,
        ])
          await expect(button(locked.page, name), name).toBeDisabled()
        await openActions(locked.page, 'HbA1c in blood', m)
        await expect(menuItems(locked.page)).toHaveText([m._global.history])
        await closeMenu(locked.page)
      }
      assert.deepEqual(await locked.writes(), [])
      assert.deepEqual(locked.errors, [])
    }
  )

  await t.test(
    'study activity instances: the delete prompt, the history and the update dialog follow a language change',
    async () => {
      const o = await open('instances')
      const { page } = o
      await expect(
        dataTable(page)
          .getByText('HbA1c in blood <ai1>')
          .filter({ visible: true })
      ).toBeVisible()
      // Removing: the instance and the activity as read, escaped once inside the prompt's emphasis.
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await o.setLanguage(language)
        await chooseAction(
          page,
          'HbA1c in blood',
          m,
          m.StudyActivityInstances.delete_relationship
        )
        const prompt = dialog(page)
        await expect(prompt.locator('.dialogText')).toHaveText(
          exactly(
            plain(
              fill(m.StudyActivityInstances.confirm_delete, {
                instance: 'HbA1c in blood <ai1>',
                activity: 'HbA1c <lab>',
              })
            )
          )
        )
        await expect(prompt.locator('.dialogText strong')).toHaveText([
          ...(language === 'ja'
            ? ['HbA1c <lab>', 'HbA1c in blood <ai1>']
            : ['HbA1c in blood <ai1>', 'HbA1c <lab>']),
        ])
        await expect(button(prompt, m._global.delete)).toBeVisible()
        await button(prompt, m._global.cancel).click()
        await expect(prompt).toBeHidden()
      }
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await chooseAction(
        page,
        'HbA1c capillary',
        JA,
        JA.StudyActivityInstances.delete_relationship
      )
      await button(dialog(page), JA._global.delete).click()
      await expect
        .poll(async () => (await o.writes()).at(-1)?.name)
        .toBe('deleteStudyActivityInstance')
      assert.deepEqual((await o.writes()).at(-1).data, {
        uid: STUDY_UID,
        id: 'StudyActivityInstance_5',
      })
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyActivityInstances.instance_deleted)

      // A row's history: the title carries the uid as read; the columns follow the language while it is open.
      await chooseAction(page, 'HbA1c in blood', JA, JA._global.history)
      const history = dialog(page)
      const title = (m) =>
        exactly(
          fill(m.StudyActivityInstances.study_activity_instance_history_title, {
            studyActivityInstanceUid: 'StudyActivityInstance_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(title(JA))
      const historyReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(title(m))
        for (const name of [
          m.StudyActivityInstances.activity_instance,
          m.StudyActivityInstances.state_actions,
          m.HistoryTable.change_type,
        ])
          await expect(header(history, name), name).toHaveCount(1)
        assert.deepEqual(
          await column(history, m.StudyActivityInstances.activity_instance),
          ['HbA1c in blood <ai1>']
        )
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      // The update dialog opened from a row, then closed from its corner: nothing fails while it closes.
      await o.setLanguage('ja')
      await chooseAction(
        page,
        'HbA1c in blood',
        JA,
        JA.StudyActivityInstances.update_to_new_version
      )
      const updateDialog = dialog(page)
      await expect(updateDialog.locator('.dialog-title')).toHaveText(
        JA.StudyActivityUpdateForms.update_to_activity
      )
      await button(updateDialog, JA._global.close).click()
      await expect(updateDialog).toBeHidden()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study activity instances in edit mode: named cell controls keep their choices through a language change; the requests are as before',
    async () => {
      const o = await open('instances')
      const { page, choose } = o
      await expect(
        dataTable(page)
          .getByText('HbA1c in blood <ai1>')
          .filter({ visible: true })
      ).toBeVisible()
      await o.setLanguage('ja')
      await button(page, JA._global.edit_in_table).click()
      await expect(button(page, JA._global.save_and_close)).toBeVisible()
      await expect(
        combobox(
          page,
          rowName(
            JA,
            'data_supplier',
            'Glucose <glu>',
            'Glucose in serum <aig>'
          )
        )
      ).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).slice(1).sort(), [
        'instances:null:linked',
        'librarySuppliers',
        'studySuppliers',
        'terms:originSource',
        'terms:originType',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = m.StudyActivityInstances
        for (const title of [
          m._global.library,
          m.StudyActivity.activity,
          s.activity_instance,
          s.important,
          s.baseline_visits,
          s.data_supplier,
          s.origin_type,
          s.origin_source,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        for (const title of [s.state_actions, s.reviewed, s.topic_code])
          await expect(header(dataTable(page), title), title).toHaveCount(0)
        for (const name of [m._global.save_and_close, m._global.cancel])
          await expect(button(page, name)).toBeVisible()
        const hba1c = ['HbA1c <lab>', 'HbA1c in blood <ai1>']
        await expect(
          checkbox(page, rowName(m, 'important', ...hba1c))
        ).toBeChecked()
        await expect(
          chips(combobox(page, rowName(m, 'baseline_visits', ...hba1c)))
        ).toHaveText(['V1 <vone>', 'V2'])
        await expect(
          shown(combobox(page, rowName(m, 'data_supplier', ...hba1c)))
        ).toHaveText('Central lab <sup>')
        await expect(
          shown(combobox(page, rowName(m, 'origin_type', ...hba1c)))
        ).toHaveText('Collected <ot>')
        await expect(
          shown(combobox(page, rowName(m, 'origin_source', ...hba1c)))
        ).toHaveText('Investigator <os>')
      }
      assert.equal((await o.reads()).length, count)

      // A supplier chosen in Japanese brings its library defaults; the choices and the focus stay through a
      // language change.
      const glucose = ['Glucose <glu>', 'Glucose in serum <aig>']
      await o.setLanguage('ja')
      await choose(
        combobox(page, rowName(JA, 'data_supplier', ...glucose)),
        'Central lab <sup>'
      )
      await expect(
        shown(combobox(page, rowName(JA, 'origin_type', ...glucose)))
      ).toHaveText('Collected <ot>')
      await checkbox(page, rowName(JA, 'important', ...glucose)).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          shown(combobox(page, rowName(m, 'data_supplier', ...glucose)))
        ).toHaveText('Central lab <sup>')
        await expect(
          shown(combobox(page, rowName(m, 'origin_source', ...glucose)))
        ).toHaveText('Investigator <os>')
        assert.equal(await o.focusedName(), rowName(m, 'important', ...glucose))
      }
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await button(page, JA._global.save_and_close).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'updateStudyActivityInstance:StudyActivityInstance_2',
          data: {
            study_data_supplier_uid: 'StudyDataSupplier_1',
            origin_type_uid: 'CTTerm_collected',
            origin_source_uid: 'CTTerm_investigator',
            baseline_visit_uids: [],
            is_important: false,
          },
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          fill(JA.StudyActivityInstances.instances_updated, { count: 1 }),
        ])
      await expect(
        button(page, JA.StudyActivityTable.review_instances)
      ).toBeVisible()

      // The edit mode's choices cannot be read: the notice is in the reader's language and the table stays as it was.
      const refused = await open('instancesRefused')
      await expect(
        dataTable(refused.page)
          .getByText('HbA1c in blood <ai1>')
          .filter({ visible: true })
      ).toBeVisible()
      await refused.setLanguage('ja')
      await button(refused.page, JA._global.edit_in_table).click()
      await expect
        .poll(async () => (await refused.notices()).map((n) => n.msg))
        .toEqual([JA.Workspace.detail_unavailable])
      await expect(
        button(refused.page, JA.StudyActivityTable.review_instances)
      ).toBeVisible()
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      assert.deepEqual(refused.errors, [])
    }
  )

  await t.test(
    "edit an activity's instances: the details, states, named selection and fields follow a language change; the request is as before",
    async () => {
      const o = await open('editInstances')
      const { body, choose } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityInstances.edit_add_instance
      )
      await expect(body.getByText('HbA1c in plasma <ai2>')).toBeVisible()
      await expect(body.getByText('HbA1c capillary <ai3>')).toHaveCount(0)
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'activity-instances:HbA1c <lab>',
        'baselineVisits:StudyActivityInstance_1',
        'instances:{"activity.uid":{"v":["Activity_hba1c"],"op":"co"}}',
        'librarySuppliers',
        'studySuppliers',
        'terms:originSource',
        'terms:originType',
      ])
      const detailsOf = (name) => detailsCell(body, name)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = m.StudyActivityInstances
        await expect(body.locator('.dialog-title')).toHaveText(
          s.edit_add_instance
        )
        await expect(body.locator('.v-card-title').nth(1)).toHaveText(
          s.activity_selected
        )
        await expect(
          body.getByRole('textbox', { name: s.activity_selected, exact: true })
        ).toHaveValue('Laboratory <grp>/Chemistry <sub>/HbA1c <lab>')
        for (const title of [
          s.instance,
          s.details,
          s.library_status,
          s.important,
          s.baseline_flags,
          s.data_supplier,
          s.origin_type,
          s.origin_source,
        ])
          await expect(header(body, title), title).toHaveCount(1)
        assert.deepEqual(await column(body, s.instance), [
          'HbA1c in blood <ai1>',
          'HbA1c in plasma <ai2>',
        ])
        assert.deepEqual(await column(body, s.library_status), [
          s.required,
          s.defaulted,
        ])
        await expect(detailsOf('HbA1c in blood <ai1>')).toHaveText(
          detailLines(m, AI1)
        )
        await expect(detailsOf('HbA1c in plasma <ai2>')).toHaveText(
          detailLines(m, AI2)
        )
        await expect(
          checkbox(body, m.ActivityInstancePicker.select_all)
        ).toBeVisible()
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'HbA1c in blood <ai1>',
            })
          )
        ).toBeChecked()
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'HbA1c in plasma <ai2>',
            })
          )
        ).not.toBeChecked()
        await expect(
          checkbox(body, instanceName(m, 'important', 'HbA1c in blood <ai1>'))
        ).toBeChecked()
        // The chosen baseline visits as read (Vuetify lists them with its own comma).
        await expect(
          fieldOf(
            combobox(
              body,
              instanceName(m, 'baseline_flags', 'HbA1c in blood <ai1>')
            )
          ).locator('.v-select__selection-text')
        ).toHaveText(['V1 <vone>,', 'V2'])
        for (const fieldKey of [
          'data_supplier',
          'origin_type',
          'origin_source',
        ])
          await expect(
            combobox(body, instanceName(m, fieldKey, 'HbA1c in plasma <ai2>'))
          ).toBeVisible()
        for (const name of [s.save_reviewed, m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
        await expect(body.locator('.v-alert')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)
      // In English the details read as the dialog built them before, except that a code the instance does not have
      // is now left empty (the old lines showed the word "undefined").
      await expect(detailsOf('HbA1c in blood <ai1>')).toHaveText(before(AI1))
      await expect(detailsOf('HbA1c in plasma <ai2>')).toHaveText([
        'Class: Laboratory <cls>',
        'Topic code: HBA1C_P',
        'ADaM param:',
        'Specimen <ic>: Plasma <pl>',
      ])

      // A second instance chosen in Japanese: the notice about new instances follows the language and the choices
      // stay.
      await o.setLanguage('ja')
      await checkbox(
        body,
        fill(JA.ActivityInstancePicker.select_instance, {
          name: 'HbA1c in plasma <ai2>',
        })
      ).check()
      await choose(
        combobox(
          body,
          instanceName(JA, 'data_supplier', 'HbA1c in plasma <ai2>')
        ),
        'Central lab <sup>'
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.v-alert')).toHaveText(
          exactly(m.StudyActivityInstances.multiple_select_info)
        )
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'HbA1c in plasma <ai2>',
            })
          )
        ).toBeChecked()
        await expect(
          fieldOf(
            combobox(
              body,
              instanceName(m, 'origin_type', 'HbA1c in plasma <ai2>')
            )
          ).locator('.v-select__selection-text')
        ).toHaveText('Collected <ot>')
      }
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'batchSelectStudyActivityInstances',
          data: [
            {
              method: 'PATCH',
              content: {
                is_reviewed: false,
                activity_instance_uid: 'ActivityInstance_1',
                study_activity_uid: 'StudyActivity_1',
                study_activity_instance_uid: 'StudyActivityInstance_1',
                is_important: true,
                baseline_visit_uids: ['StudyVisit_1', 'StudyVisit_2'],
                study_data_supplier_uid: 'StudyDataSupplier_1',
                origin_type_uid: 'CTTerm_collected',
                origin_source_uid: 'CTTerm_investigator',
              },
            },
            {
              method: 'POST',
              content: {
                is_reviewed: false,
                activity_instance_uid: 'ActivityInstance_2',
                study_activity_uid: 'StudyActivity_1',
                is_important: false,
                baseline_visit_uids: [],
                study_data_supplier_uid: 'StudyDataSupplier_1',
                origin_type_uid: 'CTTerm_collected',
                origin_source_uid: 'CTTerm_investigator',
              },
            },
          ],
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityInstances.instance_created])
      await expect.poll(() => o.events()).toEqual(['close'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add an instance to an activity without one, and an activity with no instance to offer',
    async () => {
      const o = await open('addInstance')
      const { body } = o
      await expect(body.getByText('Pulse <pls>')).toBeVisible()
      const count = await o.settled()
      // With more than one instance on offer, the dialog reads the activity's rows to leave out the instances other
      // rows already use; this activity's only row has no instance yet, and both instances stay on offer.
      assert.deepEqual((await o.reads()).sort(), [
        'activity-instances:Vital signs <vit>',
        'baselineVisits:StudyActivityInstance_3',
        'instances:{"activity.uid":{"v":["Activity_vitals"],"op":"co"}}',
        'librarySuppliers',
        'studySuppliers',
        'terms:originSource',
        'terms:originType',
      ])
      const pulse = (m) =>
        checkbox(
          body,
          fill(m.ActivityInstancePicker.select_instance, {
            name: 'Pulse <pls>',
          })
        )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(pulse(m)).not.toBeChecked()
        await expect(detailsCell(body, 'Pulse <pls>')).toHaveText(
          detailLines(m, PULSE)
        )
        assert.deepEqual(
          await column(body, m.StudyActivityInstances.instance),
          ['Pulse <pls>', 'Blood pressure <bp>']
        )
        assert.deepEqual(
          await column(body, m.StudyActivityInstances.library_status),
          ['', '']
        )
      }
      assert.equal((await o.reads()).length, count)
      await o.setLanguage('ja')
      await pulse(JA).check()
      await button(body, JA.StudyActivityInstances.save_reviewed).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'batchSelectStudyActivityInstances',
          data: [
            {
              method: 'PATCH',
              content: {
                is_reviewed: true,
                activity_instance_uid: 'ActivityInstance_pulse',
                study_activity_uid: 'StudyActivity_3',
                is_important: false,
                baseline_visit_uids: [],
                study_data_supplier_uid: null,
                origin_type_uid: null,
                origin_source_uid: null,
                study_activity_instance_uid: 'StudyActivityInstance_3',
              },
            },
          ],
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityInstances.instance_created])
      assert.deepEqual(o.errors, [])

      // Nothing to offer: Vuetify's own words follow the language.
      const none = await open('noInstance')
      await expect(none.body.locator('.dialog-title')).toBeVisible()
      for (const [language] of LANGUAGES) {
        await none.setLanguage(language)
        await expect(none.body.locator('tbody')).toHaveText(
          exactly(VUETIFY[language].noDataText)
        )
      }
      assert.deepEqual(none.errors, [])
    }
  )

  await t.test(
    'update one instance: the changes as read, the question and the actions follow a language change',
    async () => {
      const o = await open('updateInstance')
      const { body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityUpdateForms.update_to_activity
      )
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(body.locator('.dialog-title')).toHaveText(
          u.update_to_activity
        )
        await expect(body.locator('.label')).toHaveText([
          u.instance_name,
          u.instance_class,
          u.topic_code,
          u.accept_change,
        ])
        await expect(body.locator('.v-chip')).toHaveText([
          'HbA1c in blood <ai1>',
          'HbA1c in whole blood <ai1n>',
          'Laboratory <cls>',
          'Lab result <cls2>',
          'HBA1C_B <tc>',
          'HBA1C_WB <tcn>',
        ])
        for (const name of [u.decline_keep, u.accept, m._global.close])
          await expect(button(body, name), name).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      await o.setLanguage('ja')
      await button(body, JA.StudyActivityUpdateForms.accept).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'updateStudyActivityInstanceToLatest',
            data: { uid: STUDY_UID, id: 'StudyActivityInstance_1' },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityUpdateForms.update_success])
      await expect.poll(() => o.events()).toEqual(['close'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // A retired new version: only the status change as read, and only declining is offered.
      const retired = await open('updateRetired')
      const retiredBody = retired.body
      await expect(retiredBody.locator('.dialog-title')).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await retired.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(retiredBody.locator('.label')).toHaveText([
          m._global.status,
        ])
        await expect(retiredBody.locator('.v-chip')).toHaveText([
          m.RecordStates.final,
          m.RecordStates.retired,
        ])
        await expect(button(retiredBody, u.decline_keep)).toBeVisible()
        await expect(button(retiredBody, u.accept)).toHaveCount(0)
      }
      await retired.setLanguage('ja')
      await button(
        retiredBody,
        JA.StudyActivityUpdateForms.decline_keep
      ).click()
      await expect.poll(async () => (await retired.writes()).length).toBe(1)
      const [declined] = await retired.writes()
      assert.equal(
        declined.name,
        'updateStudyActivityInstance:StudyActivityInstance_5'
      )
      assert.deepEqual(declined.data, {
        ...ROW5,
        keep_old_version: true,
        is_reviewed: true,
      })
      await expect
        .poll(async () => (await retired.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityUpdateForms.decline_success])
      assert.equal(await retired.injected(), 0)
      assert.deepEqual(retired.errors, [])
    }
  )

  await t.test(
    'review instance updates in a batch: step, columns and the named, pressed choices follow a language change; the request is as before',
    async () => {
      const o = await open('batch')
      const { page, body } = o
      await expect(body.getByText('HbA1c in whole blood <ai1n>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'instances:{"is_activity_instance_updated":{"v":[true]},"keep_old_version":{"v":[false]}}',
      ])
      const choice = (m, key, instance) =>
        button(body, fill(m.StudyActivityUpdateForms[key], { instance }))
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(body.locator('.dialog-title')).toHaveText(
          u.batch_instances_title
        )
        await expect(body.locator('.v-stepper-item__title')).toHaveText([
          u.review_changes,
        ])
        for (const title of [
          u.instance_name,
          u.instance_class,
          u.topic_code,
          m._global.status,
        ])
          await expect(header(body, title), title).toHaveCount(1)
        assert.deepEqual(await column(body, u.instance_name), [
          'HbA1c in blood <ai1> → HbA1c in whole blood <ai1n>',
          'HbA1c capillary <ai3>',
        ])
        assert.deepEqual(await column(body, u.instance_class), [
          'Laboratory <cls> → Lab result <cls2>',
          '-',
        ])
        assert.deepEqual(await column(body, m._global.status), [
          '-',
          `${m.RecordStates.final} → ${m.RecordStates.retired}`,
        ])
        for (const [key, instance] of [
          ['accept_instance', 'HbA1c in whole blood <ai1n>'],
          ['decline_instance', 'HbA1c in whole blood <ai1n>'],
          ['decline_instance', 'HbA1c capillary <ai3>'],
        ]) {
          await expect(choice(m, key, instance)).toHaveText(
            exactly(key === 'accept_instance' ? u.accept : u.decline)
          )
          await expect(choice(m, key, instance)).toHaveAttribute(
            'aria-pressed',
            'false'
          )
        }
        await expect(
          choice(m, 'accept_instance', 'HbA1c capillary <ai3>')
        ).toHaveCount(0)
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // Choices made in Japanese stay pressed through a language change.
      await o.setLanguage('ja')
      await choice(JA, 'accept_instance', 'HbA1c in whole blood <ai1n>').click()
      await choice(JA, 'decline_instance', 'HbA1c capillary <ai3>').click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          choice(m, 'accept_instance', 'HbA1c in whole blood <ai1n>')
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(
          choice(m, 'decline_instance', 'HbA1c in whole blood <ai1n>')
        ).toHaveAttribute('aria-pressed', 'false')
        await expect(
          choice(m, 'decline_instance', 'HbA1c capillary <ai3>')
        ).toHaveAttribute('aria-pressed', 'true')
      }
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the question in Japanese, then the request as before.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      const prompt = dialog(page)
      await expect(prompt.locator('.dialogText')).toHaveText(
        exactly(JA._global.save_question)
      )
      await button(prompt, JA._global.continue).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'batchUpdateStudyActivityInstances',
            data: [
              {
                action: 'Accept',
                uid: 'StudyActivityInstance_1',
                content: null,
              },
              {
                action: 'Decline',
                uid: 'StudyActivityInstance_5',
                content: { keep_old_version: true },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          fill(JA.StudyActivityUpdateForms.update_confirm_instances, {
            number: 2,
          }),
        ])
      await expect.poll(() => o.events()).toEqual(['close'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // Nothing to review: Vuetify's own words follow the language, and so do the step and the buttons.
      const empty = await open('batchEmpty')
      await expect(empty.body.locator('.dialog-title')).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await empty.setLanguage(language)
        await expect(empty.body.locator('tbody')).toHaveText(
          exactly(VUETIFY[language].noDataText)
        )
        await expect(empty.body.locator('.v-stepper-item__title')).toHaveText([
          m.StudyActivityUpdateForms.review_changes,
        ])
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(empty.body, name)).toBeVisible()
      }
      assert.deepEqual(empty.errors, [])
    }
  )

  await t.test(
    'operational SoA: headers, switches, the named export and expand buttons follow a language change; values as read',
    async () => {
      const o = await open('operational')
      const { page } = o
      const table = (m) =>
        page.getByRole('table', {
          name: m.DetailedFlowchart.table_caption,
          exact: true,
        })
      await expect(table(JA)).toBeVisible()
      await expect(page.getByText('Laboratory <grp>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['soa:operational'])
      const headerRows = () =>
        table(EN)
          .or(table(JA))
          .evaluate((root) =>
            [...root.querySelectorAll('thead tr')].map((tr) =>
              [...tr.cells].map((cell) => cell.innerText.trim())
            )
          )
      const visibleRows = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('tbody tr')].map((tr) =>
            tr.cells[1].innerText.trim()
          )
        )
      const toggle = (m, key, name) =>
        button(page, fill(m.DetailedFlowchart[key], { name }))
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const d = m.DetailedFlowchart
        await expect(table(m)).toBeVisible()
        // The page's own titles follow the language; the server's titles and values stay as read.
        assert.deepEqual(await headerRows(), [
          [
            '',
            d.activities,
            d.study_epoch,
            'Topic Code <tch>',
            'ADaM Param Code <ach>',
            'Screening <epoch>',
            'Treatment <epoch>',
          ],
          [d.visit_short_name, '', '', 'V1 <vone>', 'V2'],
          ['Study day <day>', '', '', '-14', '1'],
          [d.visit_window, '', '', '±3', '0'],
        ])
        for (const name of [d.expand_all, d.show_flowchart_groups])
          await expect(
            page.getByRole('checkbox', { name, exact: true })
          ).toBeVisible()
        await expect(button(page, m.DataTableExportButton.export)).toBeVisible()
        await expect(
          toggle(m, 'expand_row', 'Laboratory <grp>')
        ).toHaveAttribute('aria-expanded', 'false')
        assert.deepEqual(await visibleRows(), ['Laboratory <grp>'])
      }
      assert.equal((await o.reads()).length, count)

      // Rows opened in Japanese stay open in English; each button says what it does to which row.
      await o.setLanguage('ja')
      await toggle(JA, 'expand_row', 'Laboratory <grp>').click()
      await toggle(JA, 'expand_row', 'Chemistry <sub>').click()
      await toggle(JA, 'expand_row', 'HbA1c <lab>').click()
      await expect(
        page.getByRole('link', { name: 'HbA1c in blood <ai1>', exact: true })
      ).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const name of [
          'Laboratory <grp>',
          'Chemistry <sub>',
          'HbA1c <lab>',
        ])
          await expect(toggle(m, 'collapse_row', name)).toHaveAttribute(
            'aria-expanded',
            'true'
          )
        assert.deepEqual(await visibleRows(), [
          'Laboratory <grp>',
          'Chemistry <sub>',
          'HbA1c <lab>',
          'HbA1c in blood <ai1>',
        ])
      }
      assert.equal((await o.reads()).length, count)

      // The export menu offers the file formats; choosing one asks for the operational layout.
      await button(page, EN.DataTableExportButton.export).click()
      await expect(menuItems(page)).toHaveText(['CSV', 'EXCEL', 'DOCX'])
      await menuItems(page)
        .filter({ hasText: exactly('CSV') })
        .click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([{ name: 'download:csv', data: 'operational' }])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

// The details cell of a library instance's row in the edit dialog, one element per line.
function detailsCell(body, name) {
  return body
    .locator('tbody tr')
    .filter({ hasText: name })
    .locator('td')
    .nth(2)
    .locator('div')
}

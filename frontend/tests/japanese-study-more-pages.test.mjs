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

// PLAN-42: four study pages that had their labels looked up once or joined from fragments: the study disclosure
// (clinical transparency) page, the analysis study metadata page with its listing table, the study data suppliers
// pages (the overview, the list with its edit, audit trail, history and delete actions, the edit page with the data
// supplier dialog it opens) and the protocol process map. Rendered as the router opens them from the shipped English
// and Japanese catalogs, with a synthetic PS-PINE-204 study and typed doubles of the APIs and stores they use. Every
// value read from the server is drawn as read and escaped once (the fixtures carry markup-like text). A language
// change rewords what is on screen from what was already read: no new read, nothing sent, and typed text, choices,
// the open tab and open dialogs stay. The pages send what they sent before.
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
const list = (m, values) => values.join(m.StudyMetadataSummary.value_separator)

const STUDY_UID = 'Study_PINE_204'
const STUDY_ID = 'PS-PINE-204'
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
// Markup-like text in the fixtures: none of these may become an element.
const TAGS = ['pine', 'oak', 'fir']

// The study disclosure (PharmaCM) record as the server gives it.
const PHARMA_CM = {
  unique_protocol_identification_number: STUDY_ID,
  brief_title: 'PINE <pine>brief</pine>',
  acronym: 'PINE',
  official_title: 'A study of "pinetide" & placebo <oak>',
  secondary_ids: [
    {
      secondary_id: 'EU-CT-2026-0042 <fir>',
      id_type: 'EU CT number',
      description: 'EU registry',
    },
  ],
  study_type: 'Interventional',
  primary_purpose: ['Treatment', 'Prevention <pine>'],
  study_phase: 'Phase 2',
  interventional_study_model: 'Parallel',
  number_of_arms: 2,
  allocation: 'Randomized',
  intervention_type: 'Drug <oak>',
  study_arms: [
    {
      arm_title: 'Pinetide <fir>',
      arm_type: 'Experimental',
      arm_description: 'Pinetide 10 mg',
    },
  ],
  outcome_measures: [
    {
      title: 'Change in FEV1 <pine>',
      timeframe: 'Week 12',
      description: 'Primary outcome',
    },
  ],
  primary_disease_or_condition_being_studied: ['Asthma <oak>', 'COPD'],
}
const XML = '<pharma-cm study="PS-PINE-204" />'

// Analysis study metadata rows: a timed visit, and an untimed one whose day and week are not fixed.
const MDVISIT = [
  {
    STUDYID: STUDY_ID,
    VISTPCD: 'SCREENING <pine>',
    AVISITN: 100,
    AVISIT: 'Visit 1',
    VISIT_DESCRIPTION: 'Screening visit <oak>',
    VISLABEL: 'V1',
    AVISIT1: 'Day -14',
    AVISIT1N: -14,
    AVISIT2: 'Week -2',
    AVISIT2N: -2,
    TIMING_MODE: 'TIMED',
    SOURCE_VISIT_UID: 'StudyVisit_1',
  },
  {
    STUDYID: STUDY_ID,
    VISTPCD: 'UNSCHEDULED',
    AVISITN: 200,
    AVISIT: 'Unscheduled <fir>',
    VISIT_DESCRIPTION: null,
    VISLABEL: 'UV',
    AVISIT1: null,
    AVISIT1N: null,
    AVISIT2: null,
    AVISIT2N: null,
    TIMING_MODE: 'UNTIMED',
    SOURCE_VISIT_UID: 'StudyVisit_2',
  },
]
const MDENDPNT = [
  {
    STUDYID_OBJ: STUDY_ID,
    OBJTVLVL: 'Primary',
    OBJTV: 'To assess glucose',
    OBJTVPT: 'To assess glucose',
    ENDPNTLVL: 'Primary',
    ENDPNTSL: null,
    ENDPNT: 'HbA1c change',
    ENDPNTPT: 'HbA1c change',
    UNITDEF: '%',
    UNIT: '%',
    TMFRM: 'Week 12',
    TMFRMPT: 'Week 12',
    RACTGRP: ['Laboratory <oak>'],
    RACTSGRP: ['Chemistry'],
    RACT: ['Glucose <fir>', 'HbA1c'],
    RACTINST: null,
  },
]
const MDFLOW = [
  {
    STUDYID_FLOWCHART: STUDY_ID,
    SOURCE_ACTIVITY_NAME: 'Glucose <pine>',
    AVISITN: 100,
    PARAMCD: null,
    AVISIT: 'Visit 1',
    VISIT_DESCRIPTION: 'Screening visit',
    PARAM: 'Glucose',
    PARAMN: 0,
    ATPTN: 1,
    ATPT: 'Pre-dose',
    TOPICCD: 'GLUC',
    BASETYPE: null,
    ABLFL: 'Y',
    ASSMTYPE: 'Lab',
    SOURCE_SCHEDULE_UID: 'StudyActivitySchedule_1',
  },
]

// The data supplier types of the sponsor's codelist, the study's suppliers (one whose type was not read) and the
// library's suppliers, as the server gives them.
const TYPES = [
  {
    term_uid: 'CTTerm_EDC',
    term_name: 'EDC System',
    sponsor_preferred_name: 'EDC System',
    sponsor_preferred_name_sentence_case: 'EDC system',
  },
  {
    term_uid: 'CTTerm_LAB',
    term_name: 'Lab Data <pine>',
    sponsor_preferred_name: 'Lab Data <pine>',
    sponsor_preferred_name_sentence_case: 'lab data <pine>',
  },
  {
    term_uid: 'CTTerm_ECOA',
    term_name: 'eCOA',
    sponsor_preferred_name: 'eCOA',
    sponsor_preferred_name_sentence_case: 'eCOA',
  },
]
const SUPPLIERS = [
  {
    study_data_supplier_uid: 'StudyDataSupplier_1',
    data_supplier_uid: 'DataSupplier_1',
    name: 'Pine EDC <oak>',
    description: 'Main EDC',
    study_data_supplier_order: 1,
    study_data_supplier_type: {
      term_uid: 'CTTerm_EDC',
      term_name: 'EDC System',
    },
    library_name: 'Sponsor',
    origin_type: { term_name: 'Collected Value' },
    origin_source: { name: 'Investigator' },
    ui_base_url: 'https://edc.example/ui',
    api_base_url: null,
    start_date: '2026-12-01T10:00:00Z',
    author_username: 'pine.dm@example.com',
    blinded: true,
  },
  {
    study_data_supplier_uid: 'StudyDataSupplier_2',
    data_supplier_uid: 'DataSupplier_2',
    name: 'Central Lab',
    description: null,
    study_data_supplier_order: 2,
    study_data_supplier_type: {
      term_uid: 'CTTerm_LAB',
      term_name: 'Lab Data <pine>',
    },
    library_name: 'Sponsor',
    origin_type: null,
    origin_source: null,
    ui_base_url: null,
    api_base_url: 'https://lab.example/api',
    start_date: '2026-11-03T12:00:00Z',
    author_username: 'pine.dm@example.com',
    blinded: false,
  },
  {
    study_data_supplier_uid: 'StudyDataSupplier_3',
    data_supplier_uid: 'DataSupplier_3',
    name: 'Legacy vendor <fir>',
    description: null,
    study_data_supplier_order: 3,
    study_data_supplier_type: null,
    library_name: null,
    origin_type: null,
    origin_source: null,
    ui_base_url: null,
    api_base_url: null,
    start_date: null,
    author_username: null,
    blinded: null,
  },
]
const LIBRARY = [
  {
    uid: 'DataSupplier_1',
    name: 'Pine EDC <oak>',
    supplier_type: { uid: 'CTTerm_EDC' },
  },
  {
    uid: 'DataSupplier_2',
    name: 'Central Lab',
    supplier_type: { uid: 'CTTerm_LAB' },
  },
  {
    uid: 'DataSupplier_4',
    name: 'Spruce eCOA',
    supplier_type: { uid: 'CTTerm_ECOA' },
  },
]
const CREATED = {
  uid: 'DataSupplier_5',
  name: 'Birch EDC',
  supplier_type: { uid: 'CTTerm_EDC' },
}
const AUDIT = [
  {
    start_date: '2026-12-01T10:00:00Z',
    author_username: 'pine.dm@example.com',
    change_type: 'Create <oak>',
    name: 'Pine EDC <oak>',
    order: 1,
    blinded: null,
  },
  {
    start_date: '2026-12-02T09:30:00Z',
    author_username: 'pine.lead@example.com',
    change_type: 'Edit',
    name: 'Pine EDC <oak>',
    order: 1,
    blinded: true,
  },
]
const EDITED_SUPPLIER = {
  uid: 'DataSupplier_1',
  name: 'Pine EDC <oak>',
  description: 'Main EDC',
  order: 1,
  supplier_type: { uid: 'CTTerm_EDC' },
  origin_source: null,
  origin_type: null,
  api_base_url: null,
  ui_base_url: null,
}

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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], downloads: [],
      flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const study = (path, name) => ({ path: '/studies/:study_id/' + path, name, component: page })
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/studies/protocol_process', name: 'ProtocolProcess', component: page },
      { path: '/studies/select_or_add_study/:tab?', name: 'SelectOrAddStudy', component: page },
      study('study_disclosure', 'StudyDisclosure'),
      study('analysis_study_metadata_new/:tab?', 'AnalysisStudyMetadataNew'),
      study('data-suppliers', 'StudyDataSuppliers'),
      study('data-suppliers/edit', 'StudyDataSuppliersEdit'),
      study('study_structure/:tab?', 'StudyStructure'),
      study('study_title', 'StudyTitle'),
      study('study_purpose/:tab?', 'StudyPurpose'),
      study('population', 'StudyPopulation'),
      study('selection_criteria/:tab?', 'StudySelectionCriteria'),
      study('activities/:tab?', 'StudyActivities'),
    ] })
    window.fixture.router = router
    // The stores live before a page is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}, path = '/') {
      const app = createApp({ render: () => h(components.VApp, null,
        () => h(Suspense, null, () => h(component, props))) })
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
      await router.replace(path)
      app.mount('#app')
    }
  `
  const view = (file, path) => `
    import { mount } from '/prelude.js'
    import View from '@/views/studies/${file}.vue'
    await mount(View, {}, ${JSON.stringify(path)})`
  const at = (path) => `/studies/${STUDY_UID}/${path}`
  // The library's data suppliers table: the chosen supplier is set after the table is drawn, then the dialog opens.
  const supplierForm = `
    import { mount, on } from '/prelude.js'
    import { defineComponent, h, onMounted, ref } from 'vue'
    import Form from '@/components/library/DataSupplierForm.vue'
    const Host = defineComponent({ setup() {
      const open = ref(false)
      const selected = ref(null)
      onMounted(() => { selected.value = ${JSON.stringify(EDITED_SUPPLIER)}; open.value = true })
      const close = () => { window.fixture.events.push('close'); open.value = false; selected.value = null }
      return () => h(Form, { open: open.value, selectedDataSupplier: selected.value, onClose: close })
    } })
    await mount(Host)`
  // Page name: [module, flags]. refuse: the server refuses the page's read. noStudy: no study is selected.
  const pages = {
    disclosure: [view('StudyDisclosure', at('study_disclosure')), {}],
    disclosureRefused: [
      view('StudyDisclosure', at('study_disclosure')),
      { refuse: true },
    ],
    mdvisit: [
      view(
        'AnalysisStudyMetadataNew',
        at('analysis_study_metadata_new/mdvisit')
      ),
      {},
    ],
    mdendpnt: [
      view(
        'AnalysisStudyMetadataNew',
        at('analysis_study_metadata_new/mdendpnt')
      ),
      {},
    ],
    mdRefused: [
      view(
        'AnalysisStudyMetadataNew',
        at('analysis_study_metadata_new/mdvisit')
      ),
      { refuse: true },
    ],
    suppliers: [view('StudyDataSuppliers', at('data-suppliers')), {}],
    suppliersEdit: [
      view('StudyDataSuppliersEdit', at('data-suppliers/edit')),
      {},
    ],
    supplierForm: [supplierForm, {}],
    process: [view('ProtocolProcess', '/studies/protocol_process'), {}],
    processNoStudy: [
      view('ProtocolProcess', '/studies/protocol_process'),
      { noStudy: true },
    ],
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
      const error = new Error('Request failed')
      error.response = { status: 403, data: { message: 'Refused for PS-PINE-204 <oak>' } }
      return Promise.reject(error)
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
      const suppliers = ${JSON.stringify(SUPPLIERS)}
      const api = {
        getPharmaCm: (uid) => flags().refuse ? refuse('pharmaCm:' + uid)
          : read('pharmaCm:' + uid, ${JSON.stringify(PHARMA_CM)}),
        getPharmaCmXml: (uid) => read('pharmaCmXml:' + uid, ${JSON.stringify(XML)}),
        getStudyDataSuppliers: (uid, params) => read('studySuppliers:' + uid,
          { items: suppliers, total: suppliers.length }),
        getStudyDataSupplier: (uid, id) => read('studySupplier:' + id, suppliers.find((s) =>
          s.study_data_supplier_uid === id)),
        updateStudyDataSupplier: (uid, id, data) => write('updateStudySupplier:' + id, data, {}),
        deleteStudyDataSupplier: (uid, id) => write('deleteStudySupplier:' + id, null, {}),
        getStudyDataSupplierAuditTrail: (uid, id) => read('supplierAudit:' + id, ${JSON.stringify(AUDIT)}),
        getStudyDataSuppliersAuditTrail: (uid) => read('suppliersHistory:' + uid,
          [{ ...suppliers[0], change_type: 'Create <oak>', study_data_supplier_type: { name: 'EDC System' } }]),
        syncStudyDataSuppliers: (uid, data) => write('syncStudySuppliers:' + uid, data, []),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/listings': `${io}
      const rows = { mdvisit: ${JSON.stringify(MDVISIT)}, mdendpnt: ${JSON.stringify(MDENDPNT)},
        mdflow: ${JSON.stringify(MDFLOW)} }
      export default {
        getAllAdam: (uid, type) => flags().refuse ? refuse('adam:' + type)
          : read('adam:' + type, { items: rows[type], total: rows[type].length }),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      const types = ${JSON.stringify(TYPES)}
      export default { getTermsByCodelist: (name) => read('terms:' + name,
        { items: name === 'dataSupplierType' ? types : [] }) }`,
    '@/api/dataSuppliers': `${io}
      let created = false
      export default {
        get: () => read('librarySuppliers', { items: ${JSON.stringify(LIBRARY)}
          .concat(created ? [${JSON.stringify(CREATED)}] : []) }),
        create: (data) => { created = true; return write('createSupplier', data, ${JSON.stringify(CREATED)}) },
        update: (data, uid) => write('updateSupplier:' + uid, data, {}),
      }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    '@/utils/exportLoader': `
      export default {
        downloadFile: (data, type, name) => window.fixture.downloads.push({ data, type, name }),
        generateDownload: () => {},
      }`,
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ rowsPerPage: 10, drawer: false, sidebarAutoMinimize: false,
        screenNavigation: null, section: null, addBreadcrumbsLevel() {},
        findMenuItemPath: () => [undefined, undefined] })
      export const useAppStore = () => { window.fixture.store = store; return store }`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => true })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
    // The selected study as the general store keeps it.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: window.fixture.flags.noStudy ? null : ${JSON.stringify(STUDY)},
        selectedStudyVersion: null,
        studyUid: '${STUDY_UID}',
        studyId: '${STUDY_ID}',
      }))`,
    // The study picker the protocol process map opens: its own screen.
    '@/components/studies/StudyQuickSelectForm.vue': `
      import { h } from 'vue'
      export default { name: 'StudyQuickSelectForm', emits: ['close', 'selected'],
        render: () => h('div', { 'data-panel': 'StudyQuickSelectForm' }, 'StudyQuickSelectForm') }`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-more-pages-test-'))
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
        name: 'study-more-pages-fixture',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          if (id.startsWith('\0')) return
          const resolved = await this.resolve(
            id.startsWith('@/') ? '/src/' + id.slice(2) : id,
            importer,
            { skipSelf: true }
          )
          // A relative import of a doubled module is the double too.
          const file = resolved?.id.replace(/\\/g, '/').split('/src/')[1]
          if (file && Object.hasOwn(doubles, '@/' + file))
            return '\0fixture:@/' + file
          return resolved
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
                `<div id="app"></div><script>window.flags = ${JSON.stringify(flags)};` +
                  `localStorage.setItem('selectedStudy', ${JSON.stringify(
                    JSON.stringify(flags.noStudy ? null : { uid: STUDY_UID })
                  )})</script>` +
                  `<script type="module" src="/${name}.js"></script>`
              )
            })
        },
      },
      {
        name: 'study-more-pages-pages',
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
    // The number of reads once the page has stopped reading.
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
      events: () => state('events'),
      downloads: () => state('downloads'),
      route: () =>
        page.evaluate(() => window.fixture.router.currentRoute.value.fullPath),
      sections: () =>
        page.evaluate(
          () =>
            window.fixture.store.screenNavigation?.choices.map(
              (choice) => choice.title
            ) ?? null
        ),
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
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-input ")][1]'
  )
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const combobox = (scope, name) =>
  scope.getByRole('combobox', { name, exact: true })
const textbox = (scope, name) =>
  scope.getByRole('textbox', { name, exact: true })
const dialog = (page) =>
  page.locator('.v-overlay--active[role="dialog"]').last()
// The open confirmation prompt (a ConfirmDialog), found by its text.
const prompt = (page) =>
  page
    .locator('.v-overlay--active[role="dialog"]')
    .filter({ has: page.locator('.dialogText') })
// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
// The header titles of a table as the reader sees them.
const headers = (table) =>
  table.evaluate((root) =>
    [...root.querySelectorAll('thead th')].map((th) => th.innerText.trim())
  )
// The cells of one column of a table, found by its title, as the reader sees them.
const column = (table, title) =>
  table.evaluate((root, wanted) => {
    const titles = [...root.querySelectorAll('thead th')].map((th) =>
      th.innerText.trim()
    )
    const index = titles.indexOf(wanted)
    if (index < 0) return null
    return [...root.querySelectorAll('tbody > tr')]
      .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
      .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
  }, title)
const rows = (table) =>
  table.evaluate((root) =>
    [...root.querySelectorAll('tbody > tr')].map((tr) =>
      [...tr.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())
    )
  )
// The messages a field shows, without one that is leaving after a language change.
const messages = (scope) =>
  scope.locator('.v-messages__message:not([class*="-leave-"])')
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
const subheaders = (page) =>
  page.locator('.v-overlay--active .v-list-subheader')
// Opens a select by its field and picks a choice by its text as read.
async function choose(page, input, text) {
  await fieldOf(input).locator('.v-field').click()
  await page
    .locator('.v-overlay--active .v-list-item')
    .filter({ hasText: exactly(text) })
    .first()
    .click()
}
// The visible text of what a select shows as chosen.
const chosen = (input) =>
  fieldOf(input).evaluate((field) =>
    [
      ...field.querySelectorAll(
        '.v-autocomplete__selection, .v-select__selection'
      ),
    ]
      // Vuetify draws its own comma after each choice of a multiple select.
      .map((element) => element.innerText.trim().replace(/,$/, ''))
      .join(' | ')
  )
const day = (language, iso) =>
  new Date(iso).toLocaleDateString(language === 'ja' ? 'ja-JP' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

test('the study disclosure, analysis metadata, data suppliers and protocol process pages read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  const NEW_ROWS = [
    ['AnalysisMetadataTable.protocol_visit_description', []],
    ['AnalysisMetadataTable.source_activity', []],
    ['AnalysisMetadataTable.value_not_configured', []],
    ['AnalysisMetadataTable.value_not_fixed', []],
    ['StudyDisclosure.intervention_type_value', ['{value}']],
    ['StudyDisclosure.download_file_name', ['{study}']],
    ['StudyDataSuppliers.data_supplier_type_value', ['{type}']],
    ['StudyDataSuppliers.data_supplier_value', ['{name}']],
    ['StudyDataSuppliers.blinded_value', ['{value}']],
    ['StudyDataSuppliers.unknown_type', []],
    ['StudyDataSuppliers.order_required', []],
    ['StudyDataSuppliers.data_supplier_required', []],
    ['StudyDataSuppliers.data_supplier_type_field', []],
    ['StudyDataSuppliers.data_supplier_type_required', []],
    ['StudyDataSuppliers.data_supplier_of_type', ['{type}']],
    ['StudyDataSuppliers.add_supplier_of_type', ['{type}']],
    ['DataSupplierView.DataSupplierForm.edit_data_supplier_named', ['{name}']],
  ]
  const get = (m, key) => key.split('.').reduce((o, k) => o?.[k], m)
  for (const [key, placeholders] of NEW_ROWS) {
    assert.ok(get(EN, key), `${key} has English`)
    assert.notEqual(get(JA, key), get(EN, key), key)
    for (const m of [EN, JA])
      assert.deepEqual(get(m, key).match(/\{\w+\}/g) ?? [], placeholders, key)
  }
  // The English reads as the screens wrote or joined it before.
  assert.equal(
    EN.AnalysisMetadataTable.protocol_visit_description,
    'Protocol visit description'
  )
  assert.equal(EN.AnalysisMetadataTable.source_activity, 'Source activity')
  assert.equal(EN.AnalysisMetadataTable.value_not_configured, 'Not configured')
  assert.equal(EN.AnalysisMetadataTable.value_not_fixed, 'Not fixed')
  assert.equal(
    fill(EN.StudyDisclosure.intervention_type_value, { value: 'Drug' }),
    `${EN.StudyDisclosure.intervention_type}: Drug`
  )
  assert.equal(
    fill(EN.StudyDisclosure.download_file_name, { study: STUDY_ID }),
    `${EN.StudyDisclosure.study_disclosure} ${STUDY_ID}`
  )
  assert.equal(
    fill(EN.StudyDataSuppliers.data_supplier_type_value, { type: 'EDC' }),
    `${EN.StudyDataSuppliers.data_supplier_type} EDC`
  )
  assert.equal(
    fill(EN.StudyDataSuppliers.data_supplier_value, { name: 'Pine' }),
    `${EN.StudyDataSuppliers.data_supplier_label} Pine`
  )
  assert.equal(
    fill(EN.StudyDataSuppliers.blinded_value, { value: 'Yes' }),
    `${EN.StudyDataSuppliers.blinded_field}: Yes`
  )
  assert.equal(EN.StudyDataSuppliers.unknown_type, 'Unknown')
  assert.equal(EN.StudyDataSuppliers.order_required, 'Order is required')
  assert.equal(
    EN.StudyDataSuppliers.data_supplier_required,
    'Data Supplier is required'
  )
  assert.equal(
    EN.StudyDataSuppliers.data_supplier_type_field,
    'Data Supplier Type'
  )
  assert.equal(
    EN.StudyDataSuppliers.data_supplier_type_required,
    'Data Supplier Type is required'
  )
  assert.equal(
    fill(EN.DataSupplierView.DataSupplierForm.edit_data_supplier_named, {
      name: 'Pine',
    }),
    `${EN.DataSupplierView.DataSupplierForm.edit_data_supplier} - Pine`
  )
  assert.equal(EN._global.or, 'OR')

  await t.test(
    'study disclosure: sections, tables and values as read follow the language; the choice of sections stays',
    async () => {
      const o = await open('disclosure')
      const { page } = o
      const sectionTitles = (m) => [
        m.StudyDisclosure.table_1,
        m.StudyDisclosure.table_2,
        m.StudyDisclosure.table_8,
        m.StudyDisclosure.table_4,
        m.StudyDisclosure.table_5,
        m.StudyDisclosure.table_6,
      ]
      const titles = page.locator('.page-title.ml-4')
      await expect(titles).toHaveText(sectionTitles(JA))
      const count = await o.settled()
      const tables = page.locator('[data-cy="data-table"] table')
      const select = combobox(page, JA._global.select)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title').first()).toHaveText(
          exactly(m.StudyDisclosure.study_disclosure)
        )
        await expect(titles).toHaveText(sectionTitles(m))
        await expect(combobox(page, m._global.select)).toBeAttached()
        assert.equal(
          await chosen(combobox(page, m._global.select)),
          sectionTitles(m).join(' | ')
        )
        await expect(
          page.getByText(
            exactly(
              fill(m.StudyDisclosure.intervention_type_value, {
                value: PHARMA_CM.intervention_type,
              })
            )
          )
        ).toBeVisible()
        const terms = [
          m.StudyDisclosure.sb_term,
          m.StudyDisclosure.pharma_term,
          m._global.values,
        ]
        // Identification, secondary IDs, conditions, design, interventions (arms), outcome measures.
        assert.deepEqual(await headers(tables.nth(0)), terms)
        assert.deepEqual(await rows(tables.nth(0)), [
          [m.StudyDisclosure.study_id, m.StudyDisclosure.unique_id, STUDY_ID],
          [
            m.StudyDisclosure.short_title,
            m.StudyDisclosure.brief_title,
            PHARMA_CM.brief_title,
          ],
          [m.StudyDisclosure.study_acronym, m.StudyDisclosure.acronym, 'PINE'],
          [
            m.StudyDisclosure.study_title,
            m.StudyDisclosure.official_title,
            PHARMA_CM.official_title,
          ],
        ])
        assert.deepEqual(await headers(tables.nth(1)), [
          m.StudyDisclosure.secondary_id,
          m.StudyDisclosure.secondary_id_type,
          m.StudyDisclosure.registry_id,
        ])
        assert.deepEqual(await rows(tables.nth(1)), [
          ['EU-CT-2026-0042 <fir>', 'EU CT number', 'EU registry'],
        ])
        assert.deepEqual(await headers(tables.nth(2)), terms)
        assert.deepEqual(await rows(tables.nth(2)), [
          [
            m.StudyDisclosure.indication_dict,
            m.StudyDisclosure.studied_trial,
            list(m, PHARMA_CM.primary_disease_or_condition_being_studied),
          ],
        ])
        assert.deepEqual(await rows(tables.nth(3)), [
          [
            m.StudyDisclosure.study_type,
            m.StudyDisclosure.study_type,
            'Interventional',
          ],
          [
            m.StudyDisclosure.intent_type,
            m.StudyDisclosure.primary_purpose,
            list(m, PHARMA_CM.primary_purpose),
          ],
          [
            m.StudyDisclosure.study_phase_class,
            m.StudyDisclosure.study_phase,
            'Phase 2',
          ],
          [
            m.StudyDisclosure.intervention_model,
            m.StudyDisclosure.intervention_study_model,
            'Parallel',
          ],
          [m.StudyDisclosure.arms_num, m.StudyDisclosure.arms_num, '2'],
          [
            m.StudyDisclosure.study_randomised,
            m.StudyDisclosure.allocation,
            'Randomized',
          ],
        ])
        assert.deepEqual(await headers(tables.nth(4)), [
          m.StudyDisclosure.arm_title,
          m._global.type,
          m._global.description,
        ])
        assert.deepEqual(await rows(tables.nth(4)), [
          ['Pinetide <fir>', 'Experimental', 'Pinetide 10 mg'],
        ])
        assert.deepEqual(await headers(tables.nth(5)), [
          m.StudyDisclosure.outcome_measure,
          m.StudyDisclosure.timeframe,
          m._global.description,
        ])
        assert.deepEqual(await rows(tables.nth(5)), [
          ['Change in FEV1 <pine>', 'Week 12', 'Primary outcome'],
        ])
        await expect(button(page, m.StudyDisclosure.download_xml)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, count)

      // Hide the secondary IDs: the choice stays through a language change, then "View All" shows every section.
      await o.setLanguage('ja')
      await fieldOf(select).locator('.v-field').click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly(JA.StudyDisclosure.table_2) })
        .click()
      await page.keyboard.press('Escape')
      const without = (m) =>
        sectionTitles(m).filter((title) => title !== m.StudyDisclosure.table_2)
      await expect(titles).toHaveText(without(JA))
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(titles).toHaveText(without(m))
      }
      await fieldOf(combobox(page, EN._global.select))
        .locator('.v-field')
        .click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly(EN._global.view_all) })
        .click()
      await expect(titles).toHaveText(sectionTitles(EN))
      await page.keyboard.press('Escape')

      // The XML download is named in the reader's language; the English name reads as before.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await button(page, m.StudyDisclosure.download_xml).click()
        await expect(button(page, m.StudyDisclosure.download_xml)).toBeEnabled()
      }
      await expect
        .poll(() => o.downloads())
        .toEqual(
          LANGUAGES.map(([, m]) => ({
            data: XML,
            type: 'text/xml',
            name: fill(m.StudyDisclosure.download_file_name, {
              study: STUDY_ID,
            }),
          }))
        )
      assert.equal(
        (await o.downloads())[0].name,
        'Clinical Transparency PS-PINE-204'
      )
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // A refused read: the page keeps its title and offers no table, in both languages, without a page error.
      const refused = await open('disclosureRefused')
      await refused.settled()
      for (const [language, m] of LANGUAGES) {
        await refused.setLanguage(language)
        await expect(refused.page.locator('.page-title').first()).toHaveText(
          exactly(m.StudyDisclosure.study_disclosure)
        )
        await expect(refused.page.locator('.page-title.ml-4')).toHaveCount(0)
        await expect(
          button(refused.page, m.StudyDisclosure.download_xml)
        ).toBeEnabled()
      }
      assert.deepEqual(refused.errors, [])
      await refused.page.close()
    }
  )

  await t.test(
    'analysis study metadata: column titles, empty cells and lists follow the language; the open tab stays',
    async () => {
      const o = await open('mdvisit')
      const { page } = o
      const table = page.locator('.v-table').first()
      const visitHeaders = (m) => [
        m.AnalysisMetadataTable.study_id,
        m.AnalysisMetadataTable.visit_type_name,
        m.AnalysisMetadataTable.visit_num,
        m.AnalysisMetadataTable.visit_name,
        m.AnalysisMetadataTable.protocol_visit_description,
        m.AnalysisMetadataTable.visit_short_label,
        m.AnalysisMetadataTable.day_name,
        m.AnalysisMetadataTable.day_value,
        m.AnalysisMetadataTable.week_name,
        m.AnalysisMetadataTable.week_value,
      ]
      await expect(
        header(table, JA.AnalysisMetadataTable.protocol_visit_description)
      ).toHaveCount(1)
      await expect(table.getByText('Unscheduled <fir>')).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(m.Sidebar.study.analysis_study_metadata_new)
        )
        await expect
          .poll(() => o.sections())
          .toEqual([
            m.AnalysisStudyMetadata.mdvisit,
            m.AnalysisStudyMetadata.mdendpnt,
            m.AnalysisStudyMetadata.mdflow,
          ])
        for (const title of visitHeaders(m))
          await expect(header(table, title), title).toHaveCount(1)
        const gap = m.AnalysisMetadataTable.value_not_configured
        const unfixed = m.AnalysisMetadataTable.value_not_fixed
        assert.deepEqual(
          await column(table, m.AnalysisMetadataTable.visit_name),
          ['Visit 1', 'Unscheduled <fir>']
        )
        assert.deepEqual(
          await column(table, m.AnalysisMetadataTable.visit_type_name),
          ['SCREENING <pine>', 'UNSCHEDULED']
        )
        assert.deepEqual(
          await column(
            table,
            m.AnalysisMetadataTable.protocol_visit_description
          ),
          ['Screening visit <oak>', gap]
        )
        assert.deepEqual(
          await column(table, m.AnalysisMetadataTable.day_name),
          ['Day -14', unfixed]
        )
        assert.deepEqual(
          await column(table, m.AnalysisMetadataTable.week_value),
          ['-2', unfixed]
        )
        await expect(
          page.locator('.section-picker .v-select__selection-text')
        ).toHaveText(m.AnalysisStudyMetadata.mdvisit)
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // The flowchart tab: the source activity column, a real zero and a missing code.
      await fieldOf(page.locator('.section-picker input'))
        .locator('.v-field')
        .click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly(EN.AnalysisStudyMetadata.mdflow) })
        .click()
      await expect.poll(() => o.route()).toMatch(/\/mdflow$/)
      const flow = page.locator('.v-window-item--active .v-table').first()
      await expect(flow.getByText('Glucose <pine>')).toBeVisible()
      const flowCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.deepEqual(
          await column(flow, m.AnalysisMetadataTable.source_activity),
          ['Glucose <pine>']
        )
        assert.deepEqual(
          await column(
            flow,
            m.AnalysisMetadataTable.protocol_visit_description
          ),
          ['Screening visit']
        )
        assert.deepEqual(await column(flow, m.AnalysisMetadataTable.paramn), [
          '0',
        ])
        assert.deepEqual(
          await column(flow, m.AnalysisMetadataTable.param_code),
          [m.AnalysisMetadataTable.value_not_configured]
        )
        await expect(
          page.locator('.section-picker .v-select__selection-text')
        ).toHaveText(m.AnalysisStudyMetadata.mdflow)
      }
      assert.equal((await o.reads()).length, flowCount)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // The endpoints tab: lists as read joined with the catalog's separator.
      const e = await open('mdendpnt')
      const endpoints = e.page.locator('.v-table').first()
      await expect(
        endpoints.getByRole('cell').filter({ hasText: 'Glucose <fir>' })
      ).toHaveCount(1)
      const endpointCount = await e.settled()
      for (const [language, m] of LANGUAGES) {
        await e.setLanguage(language)
        assert.deepEqual(
          await column(endpoints, m.AnalysisMetadataTable.related_activities),
          [list(m, MDENDPNT[0].RACT)]
        )
        assert.deepEqual(
          await column(
            endpoints,
            m.AnalysisMetadataTable.related_activity_groups
          ),
          ['Laboratory <oak>']
        )
        // A list not read shows a dash, an empty sub-level is not configured.
        assert.deepEqual(
          await column(
            endpoints,
            m.AnalysisMetadataTable.related_activity_instances
          ),
          ['—']
        )
        assert.deepEqual(
          await column(endpoints, m.AnalysisMetadataTable.endpoint_sub_level),
          [m.AnalysisMetadataTable.value_not_configured]
        )
      }
      assert.equal((await e.reads()).length, endpointCount)
      assert.equal(await e.injected(), 0)
      assert.deepEqual(e.errors, [])
      await e.page.close()

      // A refused listing: the refusal with the server's message as read, and a retry.
      const r = await open('mdRefused')
      await r.settled()
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        const alert = r.page.getByRole('alert')
        await expect(alert).toContainText(m._global.listing_read_failed)
        await expect(alert).toContainText('Refused for PS-PINE-204 <oak>')
        await expect(button(alert, m._global.retry)).toBeVisible()
      }
      assert.equal(await r.injected(), 0)
      await r.page.close()
    }
  )

  await t.test(
    'study data suppliers: the overview by type, the list, and the edit, audit trail, history and delete actions',
    async () => {
      const o = await open('suppliers')
      const { page } = o
      const typeLine = (m, type) =>
        fill(m.StudyDataSuppliers.data_supplier_type_value, { type })
      const groups = page.locator('.supplier-type-section')
      await expect(groups).toHaveCount(4)
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title span').first()).toHaveText(
          fill(m.StudyDataSuppliers.page_title_overview, { studyId: STUDY_ID })
        )
        await expect(page.getByRole('tab')).toHaveText([
          m.StudyDataSuppliers.overview_tab,
          m.StudyDataSuppliers.list_tab,
        ])
        for (const name of [
          m.NNTableTooltips.edit,
          m.NNTableTooltips.download,
          m.NNTableTooltips.history,
          m._global.online_help,
        ])
          await expect(button(page, name), name).toBeVisible()
        await expect(page.getByRole('alert').first()).toContainText(
          m.StudyDataSuppliers.info_message
        )
        // Each type of the codelist in its order, then the suppliers whose type was not read.
        await expect(groups.locator('.text-headline-small')).toHaveText([
          typeLine(m, 'EDC System'),
          typeLine(m, 'Lab Data <pine>'),
          typeLine(m, 'eCOA'),
          typeLine(m, m.StudyDataSuppliers.unknown_type),
        ])
        await expect(groups.nth(0).locator('strong').first()).toHaveText(
          'EDC System'
        )
        await expect(groups.nth(0).locator('.text-body-large')).toHaveText(
          fill(m.StudyDataSuppliers.data_supplier_value, {
            name: 'Pine EDC <oak>',
          })
        )
        await expect(groups.nth(0).locator('.text-body-medium')).toHaveText(
          fill(m.StudyDataSuppliers.blinded_value, { value: m._global.yes })
        )
        await expect(groups.nth(1).locator('.text-body-medium')).toHaveText(
          fill(m.StudyDataSuppliers.blinded_value, { value: m._global.no })
        )
        await expect(groups.nth(2)).toContainText(
          m.StudyDataSuppliers.empty_state
        )
        // Blinded not decided: no blinded line.
        await expect(groups.nth(3).locator('.text-body-large')).toHaveText(
          fill(m.StudyDataSuppliers.data_supplier_value, {
            name: 'Legacy vendor <fir>',
          })
        )
        await expect(groups.nth(3).locator('.text-body-medium')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)

      // The list tab.
      await page
        .getByRole('tab', { name: EN.StudyDataSuppliers.list_tab })
        .click()
      const table = page.locator('.v-window-item--active .v-table').first()
      await expect(table.getByText('Central Lab')).toBeVisible()
      const listCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.deepEqual((await headers(table)).slice(1), [
          '#',
          m.StudyDataSuppliers.study_data_supplier_type_field,
          m.StudyDataSuppliers.history_name,
          m.StudyDataSuppliers.blinded_field,
          m._global.description,
          m._global.library,
          m.DataSupplierView.DataSupplierTable.origin_type,
          m.DataSupplierView.DataSupplierTable.origin_source,
          m.DataSupplierView.DataSupplierTable.ui_base_url,
          m.DataSupplierView.DataSupplierTable.api_base_url,
          m._global.modified,
          m._global.modified_by,
        ])
        assert.deepEqual(
          await column(table, m.StudyDataSuppliers.history_name),
          ['Pine EDC <oak>', 'Central Lab', 'Legacy vendor <fir>']
        )
        assert.deepEqual(
          await column(table, m.StudyDataSuppliers.blinded_field),
          [m._global.yes, m._global.no, m._global.tbd]
        )
        assert.deepEqual(await column(table, m._global.modified), [
          day(language, SUPPLIERS[0].start_date),
          day(language, SUPPLIERS[1].start_date),
          '-',
        ])
        assert.deepEqual(
          await column(
            table,
            m.StudyDataSuppliers.study_data_supplier_type_field
          ),
          ['EDC System', 'Lab Data <pine>', '-']
        )
        await expect(button(table, m._global.actions)).toHaveCount(3)
        await expect(
          page
            .getByRole('switch', { name: m.StudyDataSuppliers.reorder_content })
            .or(
              page.getByLabel(m.StudyDataSuppliers.reorder_content, {
                exact: true,
              })
            )
            .first()
        ).toBeVisible()
      }
      assert.equal(day('en', SUPPLIERS[0].start_date), 'Dec 1, 2026')
      assert.equal(day('ja', SUPPLIERS[0].start_date), '2026年12月1日')
      assert.equal((await o.reads()).length, listCount)

      // Edit a study data supplier.
      await o.setLanguage('ja')
      await button(table, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA.StudyDataSuppliers.edit_action) })
        .click()
      const edit = dialog(page)
      await expect(edit).toContainText(JA.StudyDataSuppliers.edit_dialog_title)
      const supplierField = (m) =>
        combobox(edit, m.StudyDataSuppliers.data_supplier_field)
      const orderField = (m) =>
        edit.getByRole('spinbutton', { name: m._global.order, exact: true })
      await expect(supplierField(JA)).toBeVisible()
      await expect.poll(() => chosen(supplierField(JA))).toBe('Pine EDC <oak>')
      await expect(orderField(JA)).toHaveValue('1')
      // Clear the order and the supplier: their messages appear, then follow a language change.
      await orderField(JA).fill('')
      await orderField(JA).blur()
      await fieldOf(supplierField(JA)).locator('.v-field__clearable i').click()
      await supplierField(JA).blur()
      await expect(messages(fieldOf(orderField(JA)))).toHaveText(
        JA.StudyDataSuppliers.order_required
      )
      await expect(messages(fieldOf(supplierField(JA)))).toHaveText(
        JA.StudyDataSuppliers.data_supplier_required
      )
      const editCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(edit).toContainText(m.StudyDataSuppliers.edit_dialog_title)
        await expect(messages(fieldOf(orderField(m)))).toHaveText(
          m.StudyDataSuppliers.order_required
        )
        await expect(messages(fieldOf(supplierField(m)))).toHaveText(
          m.StudyDataSuppliers.data_supplier_required
        )
        await expect(
          combobox(edit, m.StudyDataSuppliers.study_data_supplier_type_field)
        ).toBeVisible()
        await expect(
          combobox(edit, m.StudyDataSuppliers.blinded_field)
        ).toBeVisible()
        assert.equal(
          await chosen(combobox(edit, m.StudyDataSuppliers.blinded_field)),
          m._global.yes
        )
        assert.equal(
          await chosen(
            combobox(edit, m.StudyDataSuppliers.study_data_supplier_type_field)
          ),
          'EDC system'
        )
        await expect(
          button(edit, m.StudyDataSuppliers.save_button)
        ).toBeDisabled()
      }
      assert.equal((await o.reads()).length, editCount)
      assert.deepEqual(await o.writes(), [])
      // Fill both again in English and save: the request is as before.
      await choose(page, supplierField(EN), 'Spruce eCOA')
      await choose(
        page,
        combobox(edit, EN.StudyDataSuppliers.blinded_field),
        EN._global.tbd
      )
      await orderField(EN).fill('4')
      await button(edit, EN.StudyDataSuppliers.save_button).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'updateStudySupplier:StudyDataSupplier_1',
            data: {
              data_supplier_uid: 'DataSupplier_4',
              study_data_supplier_type_uid: 'CTTerm_EDC',
              study_data_supplier_order: 4,
              blinded: null,
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyDataSuppliers.update_success])
      await expect(edit).toBeHidden()

      // The audit trail of one supplier: dates in the reader's language, the change type as read.
      await o.setLanguage('ja')
      await button(table, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA.StudyDataSuppliers.audit_trail_action) })
        .click()
      const audit = dialog(page)
      await expect(audit).toContainText(JA.StudyDataSuppliers.audit_trail_title)
      await expect(audit.getByText('Create <oak>')).toBeVisible()
      const auditCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const auditTable = audit.locator('table')
        assert.deepEqual(await headers(auditTable), [
          m.HistoryTable.date,
          m._global.user,
          m.HistoryTable.change_type,
          m._global.name,
          m._global.order,
          m.StudyDataSuppliers.blinded_field,
        ])
        assert.deepEqual(await rows(auditTable), [
          [
            day(language, AUDIT[0].start_date),
            'pine.dm@example.com',
            'Create <oak>',
            'Pine EDC <oak>',
            '1',
            m._global.tbd,
          ],
          [
            day(language, AUDIT[1].start_date),
            'pine.lead@example.com',
            'Edit',
            'Pine EDC <oak>',
            '1',
            m._global.yes,
          ],
        ])
        await expect(button(audit, m._global.close)).toBeVisible()
      }
      assert.equal((await o.reads()).length, auditCount)
      await button(audit, EN._global.close).click()
      await expect(audit).toBeHidden()

      // The history of every supplier of the study.
      await button(page, EN.NNTableTooltips.history).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history.getByText('Create <oak>').first()).toBeVisible()
      const historyCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          m.StudyDataSuppliers.history_title
        )
        // The history table adds its own change type column; in Japanese both read 変更の種類, as before.
        await expect(
          header(history, m.StudyDataSuppliers.history_change_type).first()
        ).toBeVisible()
        for (const title of [
          m.StudyDataSuppliers.history_type,
          m.StudyDataSuppliers.history_name,
          m.StudyDataSuppliers.history_description,
        ])
          await expect(header(history, title), title).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyCount)
      await page.keyboard.press('Escape')
      await expect(history).toBeHidden()

      // Delete: the browser's prompt names the supplier as read in the reader's language; declining sends nothing.
      const prompts = []
      let accept = false
      page.on('dialog', async (d) => {
        prompts.push(d.message())
        if (accept) await d.accept()
        else await d.dismiss()
      })
      await o.setLanguage('ja')
      const deleteRow = async (m, index) => {
        await button(table, m._global.actions).nth(index).click()
        await menuItems(page)
          .filter({ hasText: exactly(m.StudyDataSuppliers.delete_action) })
          .click()
      }
      await deleteRow(JA, 1)
      await expect.poll(() => prompts.length).toBe(1)
      assert.equal(
        prompts[0],
        fill(JA.StudyDataSuppliers.confirm_delete, { name: 'Central Lab' })
      )
      await o.setLanguage('en')
      accept = true
      await deleteRow(EN, 1)
      await expect.poll(() => prompts.length).toBe(2)
      assert.equal(
        prompts[1],
        fill(EN.StudyDataSuppliers.confirm_delete, { name: 'Central Lab' })
      )
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([
          'updateStudySupplier:StudyDataSupplier_1',
          'deleteStudySupplier:StudyDataSupplier_2',
        ])

      // Edit mode opens the edit page.
      await button(page, EN.NNTableTooltips.edit).click()
      await expect
        .poll(() => o.route())
        .toBe(`/studies/${STUDY_UID}/data-suppliers/edit`)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'study data suppliers edit page: named fields by type, the supplier groups, the data supplier dialog and saving',
    async () => {
      const o = await open('suppliersEdit')
      const { page } = o
      const sections = page.locator('.supplier-type-section')
      await expect(sections).toHaveCount(3)
      const supplierSelect = (m, type) =>
        combobox(
          page,
          fill(m.StudyDataSuppliers.data_supplier_of_type, { type })
        )
      await expect(supplierSelect(JA, 'EDC System')).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(m.StudyDataSuppliers.page_title)
        )
        await expect(sections.locator('.text-headline-small')).toHaveText([
          fill(m.StudyDataSuppliers.data_supplier_type_value, {
            type: 'EDC System',
          }),
          fill(m.StudyDataSuppliers.data_supplier_type_value, {
            type: 'Lab Data <pine>',
          }),
          fill(m.StudyDataSuppliers.data_supplier_type_value, { type: 'eCOA' }),
        ])
        await expect(sections.nth(0)).toContainText(
          m.StudyDataSuppliers.data_supplier_label
        )
        await expect(sections.nth(2)).toContainText(
          m.StudyDataSuppliers.empty_state
        )
        assert.equal(
          await chosen(supplierSelect(m, 'EDC System')),
          'Pine EDC <oak>'
        )
        assert.equal(
          await chosen(
            sections.nth(0).getByRole('combobox', {
              name: m.StudyDataSuppliers.blinded_field,
              exact: true,
            })
          ),
          m._global.yes
        )
        for (const type of ['EDC System', 'Lab Data <pine>', 'eCOA'])
          await expect(
            button(
              page,
              fill(m.StudyDataSuppliers.add_supplier_of_type, { type })
            )
          ).toBeVisible()
        await expect(
          button(page, m.StudyDataSuppliers.remove_button)
        ).toHaveCount(2)
        await expect(
          button(page, m.StudyDataSuppliers.cancel_button)
        ).toBeVisible()
        await expect(
          button(page, m.StudyDataSuppliers.save_button)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // Add a supplier for eCOA: its list puts the dedicated suppliers first, under headings in the reader's language.
      await button(
        page,
        fill(EN.StudyDataSuppliers.add_supplier_of_type, { type: 'eCOA' })
      ).click()
      const ecoa = supplierSelect(EN, 'eCOA')
      await expect(ecoa).toBeVisible()
      await expect(
        button(page, EN.StudyDataSuppliers.add_user_defined)
      ).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(sections.nth(2)).toContainText(
          m.StudyDataSuppliers.not_present_prompt
        )
        await fieldOf(supplierSelect(m, 'eCOA')).locator('.v-field').click()
        await expect(subheaders(page)).toHaveText([
          m.StudyDataSuppliers.dedicated_suppliers_header,
          m.StudyDataSuppliers.other_suppliers_header,
        ])
        await expect(menuItems(page)).toHaveText([
          'Spruce eCOA',
          'Pine EDC <oak>',
          'Central Lab',
        ])
        await page.keyboard.press('Escape')
      }
      assert.equal((await o.reads()).length, count)

      // Add a user-defined supplier through the data supplier dialog.
      await o.setLanguage('ja')
      await button(page, JA.StudyDataSuppliers.add_user_defined).click()
      const form = dialog(page)
      const nameField = (m) =>
        textbox(form, m.DataSupplierView.DataSupplierForm.name + '*')
      await expect(nameField(JA)).toBeVisible()
      await button(form, JA._global.save).click()
      await expect(messages(fieldOf(nameField(JA)))).toHaveText(
        JA._errors.required
      )
      const formCount = await o.settled()
      await nameField(JA).fill('Birch <oak>')
      await nameField(JA).fill('')
      // Typed text and focus stay through a language change.
      const description = (m) =>
        textbox(form, m.DataSupplierView.DataSupplierForm.description)
      await description(JA).fill('Notes <oak>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form).toContainText(
          m.DataSupplierView.DataSupplierForm.add_data_supplier
        )
        await expect(nameField(m)).toBeVisible()
        await expect(messages(fieldOf(nameField(m)))).toHaveText(
          m._errors.required
        )
        await expect(
          combobox(
            form,
            m.DataSupplierView.DataSupplierForm.supplier_type + '*'
          )
        ).toBeVisible()
        assert.equal(
          await chosen(
            combobox(
              form,
              m.DataSupplierView.DataSupplierForm.supplier_type + '*'
            )
          ),
          'eCOA'
        )
        await expect(
          form.getByLabel(m.DataSupplierView.DataSupplierForm.order, {
            exact: true,
          })
        ).toHaveAttribute(
          'placeholder',
          m._help.DataSupplierView.DataSupplierForm.order_placeholder
        )
        await expect(form).toContainText(
          m._help.DataSupplierView.DataSupplierForm.order_hint
        )
        await expect(description(m)).toHaveValue('Notes <oak>')
        await expect(description(m)).toBeFocused()
      }
      assert.equal((await o.reads()).length, formCount)
      await nameField(EN).fill('Birch EDC')
      await description(EN).fill('')
      await button(form, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['createSupplier'])
      assert.equal((await o.writes())[0].data.name, 'Birch EDC')
      assert.equal((await o.writes())[0].data.supplier_type_uid, 'CTTerm_ECOA')
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.DataSupplierView.DataSupplierForm.data_supplier_created])
      await expect(form).toBeHidden()

      // Save the page: the study's suppliers as chosen, the notice, then back to the overview.
      await button(
        page.locator('.v-footer'),
        EN.StudyDataSuppliers.save_button
      ).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['createSupplier', `syncStudySuppliers:${STUDY_UID}`])
      assert.deepEqual((await o.writes())[1].data, [
        {
          data_supplier_uid: 'DataSupplier_1',
          study_data_supplier_type_uid: 'CTTerm_EDC',
          blinded: true,
        },
        {
          data_supplier_uid: 'DataSupplier_2',
          study_data_supplier_type_uid: 'CTTerm_LAB',
          blinded: false,
        },
        // A supplier whose type was not read is not drawn on this page, and is kept as before.
        {
          data_supplier_uid: 'DataSupplier_3',
          study_data_supplier_type_uid: null,
          blinded: null,
        },
        {
          data_supplier_uid: 'DataSupplier_5',
          study_data_supplier_type_uid: 'CTTerm_ECOA',
          blinded: null,
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          EN.DataSupplierView.DataSupplierForm.data_supplier_created,
          EN.StudyDataSuppliers.update_success,
        ])
      await expect
        .poll(() => o.route())
        .toBe(`/studies/${STUDY_UID}/data-suppliers`)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // The library's data supplier dialog in edit mode: the title carries the supplier's name as read.
      const f = await open('supplierForm')
      const edit = dialog(f.page)
      for (const [language, m] of LANGUAGES) {
        await f.setLanguage(language)
        await expect(
          edit.locator('.dialog-title, .v-card-title').first()
        ).toContainText(
          fill(m.DataSupplierView.DataSupplierForm.edit_data_supplier_named, {
            name: 'Pine EDC <oak>',
          })
        )
      }
      assert.equal(await f.injected(), 0)
      assert.deepEqual(f.errors, [])
      await f.page.close()
    }
  )

  await t.test(
    'protocol process: the steps, their menus and the prompt follow the language; the Cypress hooks stay English',
    async () => {
      const o = await open('process')
      const { page } = o
      const steps = (m) => [
        m.ProtocolProcessView.select_study,
        m.ProtocolProcessView.add_new_study,
        m.ProtocolProcessView.study_structure,
        m.ProtocolProcessView.study_purpose,
        m.ProtocolProcessView.study_population,
        m.ProtocolProcessView.schedules,
      ]
      const hooks = [
        'Select study',
        'Add New Study',
        'Study Structure',
        'Study Purpose',
        'Study Population',
        'Study Activities',
      ]
      // The hooks are the English names, as before.
      assert.deepEqual(steps(EN), hooks)
      const card = page.locator('.v-card').first()
      const stepButtons = card.locator('.v-card-text .v-btn')
      await expect(stepButtons).toHaveText(steps(JA))
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(m.ProtocolProcessView.title)
        )
        await expect(card).toContainText(m.ProtocolProcessView.sub_title)
        await expect(card).toContainText(m.ProtocolProcessView.description)
        await expect(stepButtons).toHaveText(steps(m))
        for (const [index, hook] of hooks.entries())
          await expect(stepButtons.nth(index)).toHaveAttribute('data-cy', hook)
        await expect(card.locator('strong')).toHaveText(m._global.or)
      }
      // A step's menu, in the reader's language.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await stepButtons.nth(2).click()
        await expect(menuItems(page)).toHaveText([
          m.ProtocolProcessView.study_arms,
          m.ProtocolProcessView.study_epochs,
          m.ProtocolProcessView.study_elements,
          m.ProtocolProcessView.study_visits,
          m.ProtocolProcessView.design_matrix,
        ])
        await page.locator('.page-title').click()
        await expect(menuItems(page)).toHaveCount(0)
      }
      await o.setLanguage('ja')
      await stepButtons.nth(4).click()
      await expect(menuItems(page)).toHaveText([
        JA.ProtocolProcessView.study_population,
        JA.ProtocolProcessView.inclusion_criteria,
        JA.ProtocolProcessView.exclusion_criteria,
        JA.ProtocolProcessView.runin_criteria,
        JA.ProtocolProcessView.randomisation_criteria,
        JA.ProtocolProcessView.dosing_criteria,
        JA.ProtocolProcessView.withdrawal_criteria,
      ])
      await page.locator('.page-title').click()
      await expect(menuItems(page)).toHaveCount(0)
      // Choosing a page goes there for the selected study, in either language.
      await stepButtons.nth(2).click()
      await menuItems(page)
        .filter({ hasText: exactly(JA.ProtocolProcessView.study_visits) })
        .click()
      await expect
        .poll(() => o.route())
        .toBe(`/studies/${STUDY_UID}/study_structure/visits`)
      // The study picker opens from the first step.
      await stepButtons.nth(0).click()
      await expect(
        page.locator('[data-panel="StudyQuickSelectForm"]')
      ).toBeVisible()
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
      await page.close()

      // Without a selected study the page asks for one, in the reader's language.
      const n = await open('processNoStudy')
      const buttons = n.page
        .locator('.v-card')
        .first()
        .locator('.v-card-text .v-btn')
      for (const [language, m] of LANGUAGES) {
        await n.setLanguage(language)
        await buttons.nth(3).click()
        await menuItems(n.page)
          .filter({ hasText: exactly(m.ProtocolProcessView.objectives) })
          .click()
        const ask = prompt(n.page)
        await expect(ask).toContainText(m._global.no_study_selected)
        await expect(button(ask, m._global.select_study)).toBeVisible()
        await expect(button(ask, m._global.add_study)).toBeVisible()
        // Vuetify passes Escape to the prompt only once it is the top overlay,
        // which it is by the time it has moved focus inside itself.
        await expect
          .poll(() => ask.evaluate((el) => el.contains(document.activeElement)))
          .toBe(true)
        await n.page.keyboard.press('Escape')
        await expect(ask).toBeHidden()
      }
      assert.equal(await n.route(), '/studies/protocol_process')
      assert.deepEqual(n.errors, [])
      await n.page.close()
    }
  )
})

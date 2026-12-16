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

// PLAN-42: the panels of the Study Purpose page (study objectives and study endpoints), the add and edit dialogs
// they open, and the template parts those draw with (the template text editor, the parameter value chooser and the
// copy-from-study table). Rendered from the shipped English and Japanese catalogs with a synthetic PS-PINE-204
// study and typed doubles of the study, template, parameter and store APIs. Values read from the server are drawn
// exactly as read and escaped once; a language change rewords what is on screen from what was already read: no
// new read, nothing sent, and typed text, choices, the current step, selections and messages stay.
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

const level = (uid, name) => ({
  term_uid: uid,
  term_name: name,
  sponsor_preferred_name: name,
  preferred_term: name,
})
const PRIMARY = level('CTTerm_primary', 'Primary <lvl>')
const SECONDARY = level('CTTerm_secondary', 'Secondary')
const EP_PRIMARY = level('CTTerm_ep_primary', 'Primary endpoint <epl>')
const EP_EFFICACY = level('CTTerm_ep_efficacy', 'Efficacy <eff>')
const UNITS = [
  { uid: 'UnitDefinition_pct', name: '% <u>' },
  { uid: 'UnitDefinition_mmol', name: 'mmol/mol' },
]

// The study objectives: one with a newer version of its text, one still a template without values, and one whose
// latest version is retired.
const OBJECTIVE_TEMPLATE = {
  uid: 'ObjectiveTemplate_1',
  name: '<p>To compare [Activity]</p>',
  name_plain: 'To compare [Activity]',
  library: { name: 'Sponsor' },
}
const OBJECTIVES = [
  {
    study_objective_uid: 'StudyObjective_1',
    study_uid: STUDY_UID,
    order: 1,
    objective_level: PRIMARY,
    objective: {
      uid: 'Objective_1',
      name: '<p>To compare [HbA1c &lt;a1c&gt;] change</p>',
      name_plain: 'To compare HbA1c <a1c> change',
      version: '1.0',
      template: OBJECTIVE_TEMPLATE,
      library: { name: 'Sponsor' },
    },
    latest_objective: {
      uid: 'Objective_1',
      name_plain: 'To compare HbA1c <a1c> change at week 26',
      version: '2.0',
      status: 'Final',
    },
    accepted_version: false,
    template: null,
    endpoint_count: 2,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_objective_uid: 'StudyObjective_2',
    study_uid: STUDY_UID,
    order: 2,
    objective_level: null,
    objective: null,
    latest_objective: null,
    template: {
      uid: 'ObjectiveTemplate_2',
      name: '<p>To assess [Activity]</p>',
      name_plain: 'To assess [Activity]',
      parameters: [{ name: 'Activity' }],
    },
    endpoint_count: 0,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_objective_uid: 'StudyObjective_3',
    study_uid: STUDY_UID,
    order: 3,
    objective_level: SECONDARY,
    objective: {
      uid: 'Objective_3',
      name: '<p>To describe safety &lt;saf&gt;</p>',
      name_plain: 'To describe safety <saf>',
      version: '1.0',
    },
    latest_objective: {
      uid: 'Objective_3',
      name_plain: 'To describe safety <saf>',
      version: '1.0',
      status: 'Retired',
    },
    template: null,
    endpoint_count: 1,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
]
// The study endpoints: one with newer versions of its title and its time frame and two units, one still a template
// with neither objective nor time frame, and one whose title is longer than registries take and whose latest
// version is retired.
const LONG_TITLE = `Change from baseline in fasting plasma glucose &lt;fpg&gt; ${'measured centrally '.repeat(13)}`
const ENDPOINTS = [
  {
    study_endpoint_uid: 'StudyEndpoint_1',
    study_uid: STUDY_UID,
    order: 1,
    endpoint_level: EP_PRIMARY,
    endpoint_sublevel: EP_EFFICACY,
    endpoint: {
      uid: 'Endpoint_1',
      name: '<p>Change in [HbA1c &lt;a1c&gt;]</p>',
      name_plain: 'Change in HbA1c <a1c>',
      version: '1.0',
    },
    latest_endpoint: {
      name_plain: 'Change in HbA1c <a1c> from baseline',
      version: '2.0',
      status: 'Final',
    },
    timeframe: {
      uid: 'Timeframe_1',
      name: '<p>Week [26 &lt;tf&gt;]</p>',
      name_plain: 'Week 26 <tf>',
      version: '1.0',
    },
    latest_timeframe: {
      name_plain: 'Week 26 <tf> after randomisation',
      version: '2.0',
      status: 'Final',
    },
    endpoint_units: { units: UNITS, separator: 'or' },
    study_objective: {
      study_objective_uid: 'StudyObjective_1',
      objective: {
        name: '<p>To compare [HbA1c &lt;a1c&gt;] change</p>',
        name_plain: 'To compare HbA1c <a1c> change',
      },
    },
    template: null,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_endpoint_uid: 'StudyEndpoint_2',
    study_uid: STUDY_UID,
    order: 2,
    endpoint_level: null,
    endpoint_sublevel: null,
    endpoint: null,
    latest_endpoint: null,
    timeframe: null,
    latest_timeframe: null,
    endpoint_units: null,
    study_objective: null,
    template: {
      name: '<p>Number of [Event]</p>',
      name_plain: 'Number of [Event]',
      parameters: [{ name: 'Event' }],
    },
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    study_endpoint_uid: 'StudyEndpoint_3',
    study_uid: STUDY_UID,
    order: 3,
    endpoint_level: EP_PRIMARY,
    endpoint_sublevel: null,
    endpoint: {
      uid: 'Endpoint_3',
      name: `<p>${LONG_TITLE}</p>`,
      name_plain: LONG_TITLE.replace('&lt;fpg&gt;', '<fpg>'),
      version: '1.0',
    },
    latest_endpoint: {
      name_plain: 'Retired title',
      version: '1.0',
      status: 'Retired',
    },
    timeframe: null,
    latest_timeframe: null,
    endpoint_units: null,
    study_objective: null,
    template: null,
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
]
// The template parameter types the template editor offers, with example values as read.
const PARAMETER_TYPES = [
  {
    name: 'Activity',
    values: [
      { name: 'HbA1c <a1c>' },
      { name: 'Glucose' },
      { name: 'Lipids' },
      { name: 'Weight' },
    ],
  },
  { name: 'TextValue', values: [] },
]
const ACTIVITY_TERMS = [
  { uid: 'Activity_a1c', name: 'HbA1c <a1c>', type: 'Activity' },
  { uid: 'Activity_glucose', name: 'Glucose', type: 'Activity' },
]
const PRE_INSTANCES = [
  {
    uid: 'ObjectivePreInstance_1',
    template_uid: 'ObjectiveTemplate_1',
    sequence_id: 'O1',
    name: '<p>To compare [HbA1c &lt;a1c&gt;] in adults</p>',
    name_plain: 'To compare HbA1c <a1c> in adults',
    parameter_terms: [
      { position: 1, conjunction: '', terms: [ACTIVITY_TERMS[0]] },
    ],
    library: { name: 'Sponsor' },
    indications: null,
    categories: null,
    is_confirmatory_testing: null,
  },
]
const ENDPOINT_PRE_INSTANCES = [
  {
    uid: 'EndpointPreInstance_1',
    template_uid: 'EndpointTemplate_1',
    sequence_id: 'E1',
    name: '<p>Change in [HbA1c &lt;a1c&gt;] from baseline</p>',
    name_plain: 'Change in HbA1c <a1c> from baseline',
    parameter_terms: [
      { position: 1, conjunction: '', terms: [ACTIVITY_TERMS[0]] },
    ],
    library: { name: 'Sponsor' },
    indications: null,
    categories: null,
    sub_categories: null,
  },
]
const TIMEFRAME_TEMPLATES = [
  {
    uid: 'TimeframeTemplate_1',
    name: '<p>Week [TextValue]</p>',
    name_plain: 'Week [TextValue]',
    library: { name: 'Sponsor' },
  },
]
// What the copy-from-study tables read for the other study.
const OTHER_OBJECTIVES = [
  {
    study_objective_uid: 'StudyObjective_101',
    objective_level: PRIMARY,
    objective: {
      uid: 'Objective_101',
      name: '<p>To evaluate [Weight &lt;wt&gt;]</p>',
      name_plain: 'To evaluate Weight <wt>',
    },
  },
]
const OTHER_ENDPOINTS = [
  {
    study_endpoint_uid: 'StudyEndpoint_101',
    endpoint_level: EP_PRIMARY,
    endpoint_sublevel: null,
    endpoint: {
      uid: 'Endpoint_101',
      name: '<p>Body [Weight &lt;wt&gt;]</p>',
      name_plain: 'Body Weight <wt>',
    },
    timeframe: null,
  },
]
const objectiveAudit = [{ ...OBJECTIVES[0], change_type: 'Create' }]
const endpointAudit = [{ ...ENDPOINTS[0], change_type: 'Create' }]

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
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/terms/:term_id', name: 'CodelistTermDetail', component: page },
    ] })
    window.fixture.router = router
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
    objectives: ['ObjectiveTable', {}],
    endpoints: ['EndpointTable', {}],
    objectiveForm: ['ObjectiveForm', {}],
    endpointForm: ['EndpointForm', {}],
    objectiveEdit: [
      'ObjectiveEditForm',
      {},
      {
        open: true,
        studyObjective: { study_objective_uid: 'StudyObjective_1' },
      },
    ],
    endpointEdit: [
      'EndpointEditForm',
      {},
      { open: true, studyEndpoint: { study_endpoint_uid: 'StudyEndpoint_1' } },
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
        getStudyObjectivesAuditTrail: () => read('objectivesAudit', []),
        getStudyObjectiveAuditTrail: (uid, objective) =>
          read('objectiveAudit:' + objective, ${JSON.stringify(objectiveAudit)}),
        updateStudyObjectiveOrder: (uid, objective, order) => write('objectiveOrder:' + objective, { order }),
        getStudyObjective: (uid, objective) =>
          read('objective:' + objective, ${JSON.stringify(OBJECTIVES[0])}),
        getStudyObjectivePreview: (uid, data) => read('objectivePreview', {
          objective: { name: '<p>To compare [Glucose] change</p>' } }),
        getSelectableStudies: (params) => read('selectableStudies:' + Object.keys(params).join(','),
          [${JSON.stringify(STUDY)}, ${JSON.stringify(OTHER_STUDY)}]),
        batchCreateStudyObjectives: (uid, data) => write('batchCreateStudyObjectives', data),
        getAllStudyObjectives: (params) => read('otherObjectives:' + params.filters.study_uid.v[0],
          { items: ${JSON.stringify(OTHER_OBJECTIVES)}, total: 1 }),
        getStudyObjectives: (uid, params) => read('objectives', { items: ${JSON.stringify(OBJECTIVES)}, total: 3 }),
        getStudyEndpointsAuditTrail: () => read('endpointsAudit', []),
        getStudyEndpointAuditTrail: (uid, endpoint) =>
          read('endpointAudit:' + endpoint, ${JSON.stringify(endpointAudit)}),
        updateStudyEndpointOrder: (uid, endpoint, order) => write('endpointOrder:' + endpoint, { order }),
        getStudyEndpoint: (uid, endpoint) => read('endpoint:' + endpoint, {
          ...${JSON.stringify(ENDPOINTS[0])},
          endpoint: { ...${JSON.stringify(ENDPOINTS[0].endpoint)}, template: { uid: 'EndpointTemplate_1',
            name: '<p>Change in [Activity]</p>', name_plain: 'Change in [Activity]' }, library: { name: 'Sponsor' } },
          timeframe: { ...${JSON.stringify(ENDPOINTS[0].timeframe)}, template: ${JSON.stringify(TIMEFRAME_TEMPLATES[0])},
            parameter_terms: [] } }),
        getStudyEndpointPreview: () => read('endpointPreview', { endpoint: { name: '<p>Change in [HbA1c &lt;a1c&gt;]</p>' } }),
        getAllStudyEndpoints: (params) => read('otherEndpoints:' + params.filters.study_uid.v[0],
          { items: ${JSON.stringify(OTHER_ENDPOINTS)}, total: 1 }),
        batchCreateStudyEndpoints: (uid, data) => write('batchCreateStudyEndpoints', data),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/objectiveTemplates': `${io}
      export default {
        get: () => read('objectiveTemplates', { items: [], total: 0 }),
        getParameters: (uid) => read('objectiveTemplateParameters:' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
        create: (data) => write('createObjectiveTemplate', data,
          { uid: 'ObjectiveTemplate_new', name: data.name, status: 'Draft', library: { name: 'User Defined' } }),
        approve: (uid) => write('approveObjectiveTemplate:' + uid),
      }`,
    '@/api/templatePreInstances': `${io}
      const items = { objective: ${JSON.stringify(PRE_INSTANCES)}, endpoint: ${JSON.stringify(ENDPOINT_PRE_INSTANCES)} }
      export default (type) => ({
        get: () => read(type + 'PreInstances', { items: items[type], total: items[type].length }),
        getParameters: (uid) => read(type + 'PreInstanceParameters:' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
      })`,
    '@/api/templateParameterTypes': `${io}
      export default {
        getTypes: () => read('parameterTypes', ${JSON.stringify(PARAMETER_TYPES)}),
        getTerms: (name) => read('parameterTerms:' + name, []),
      }`,
    '@/api/endpointTemplates': `${io}
      export default {
        get: () => read('endpointTemplates', { items: [], total: 0 }),
        getParameters: (uid) => read('endpointTemplateParameters:' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
        create: (data) => write('createEndpointTemplate', data,
          { uid: 'EndpointTemplate_new', name: data.name, status: 'Draft', library: { name: 'User Defined' } }),
        approve: (uid) => write('approveEndpointTemplate:' + uid),
      }`,
    '@/api/endpoints': `${io}
      export default { getObjectParameters: (uid) => read('endpointParameters:' + uid, []) }`,
    '@/api/timeframes': `${io}
      export default {
        getObjectParameters: (uid) => read('timeframeParameters:' + uid,
          [{ name: 'TextValue', terms: [], selectedValues: '26 <tf>' }]),
        getPreview: () => read('timeframePreview', { name: '<p>Week [26 &lt;tf&gt;]</p>' }),
      }`,
    '@/api/timeframeTemplates': `${io}
      export default {
        get: () => read('timeframeTemplates', { items: ${JSON.stringify(TIMEFRAME_TEMPLATES)}, total: 1 }),
        getParameters: (uid) => read('timeframeTemplateParameters:' + uid, [{ name: 'TextValue', terms: [] }]),
      }`,
    '@/api/libraryObjects': `${io}
      export default (path) => ({
        getObjectParameters: (uid) => read('objectParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
        getObject: (uid) => read('object:' + path + ':' + uid, { parameter_terms: [
          { position: 1, conjunction: '', terms: [${JSON.stringify(ACTIVITY_TERMS[0])}] }] }),
      })`,
    '@/api/templates': `${io}
      export default (path) => ({
        getParameters: (uid) => read('templateParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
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
    // The selected study, its level codelists and units as the general store keeps them.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: ${JSON.stringify(STUDY)},
        selectedStudyVersion: null,
        studyId: '${STUDY_ID}',
        objectiveLevels: ${JSON.stringify([PRIMARY, SECONDARY])},
        endpointLevels: ${JSON.stringify([EP_PRIMARY])},
        endpointSubLevels: ${JSON.stringify([EP_EFFICACY])},
        allUnits: ${JSON.stringify(UNITS)},
        fetchObjectiveLevels() { window.fixture.reads.push('objectiveLevels') },
        fetchEndpointLevels() { window.fixture.reads.push('endpointLevels') },
        fetchEndpointSubLevels() { window.fixture.reads.push('endpointSubLevels') },
        fetchAllUnits() { window.fixture.reads.push('units') },
      }))`,
    '@/stores/studies-objectives': `${io}
      import { reactive } from 'vue'
      let store
      export const useStudiesObjectivesStore = () => (store ??= reactive({
        studyObjectives: [],
        total: 0,
        async fetchStudyObjectives(params) {
          const resp = await read('objectives', { items: ${JSON.stringify(OBJECTIVES)}, total: 3 })
          store.studyObjectives = resp.data.items
          store.total = resp.data.total
          return resp
        },
        deleteStudyObjective: (args) => write('deleteStudyObjective', args),
        updateStudyObjectiveLatestVersion: (args) => write('updateStudyObjectiveLatestVersion', args),
        updateStudyObjectiveAcceptVersion: (args) => write('updateStudyObjectiveAcceptVersion', args),
        addStudyObjectiveFromTemplate: (args) => write('addStudyObjectiveFromTemplate', args),
        addStudyObjective: (args) => write('addStudyObjective', args),
        updateStudyObjective: (args) => write('updateStudyObjective', args),
      }))`,
    '@/stores/studies-endpoints': `${io}
      import { reactive } from 'vue'
      let store
      export const useStudiesEndpointsStore = () => (store ??= reactive({
        studyEndpoints: [],
        total: 0,
        async fetchStudyEndpoints(params) {
          const resp = await read('endpoints', { items: ${JSON.stringify(ENDPOINTS)}, total: 3 })
          store.studyEndpoints = resp.data.items
          store.total = resp.data.total
          return resp
        },
        deleteStudyEndpoint: (args) => write('deleteStudyEndpoint', args),
        updateStudyEndpointTimeframeLatestVersion: (args) =>
          write('updateStudyEndpointTimeframeLatestVersion', args),
        updateStudyEndpointEndpointLatestVersion: (args) =>
          write('updateStudyEndpointEndpointLatestVersion', args),
        updateStudyEndpointAcceptVersion: (args) => write('updateStudyEndpointAcceptVersion', args),
        addStudyEndpoint: (args) => write('addStudyEndpoint', args),
        selectFromStudyEndpoint: (args) => write('selectFromStudyEndpoint', args),
        updateStudyEndpoint: (args) => write('updateStudyEndpoint', args),
      }))`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-purpose-test-'))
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
        name: 'study-purpose-fixture',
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
        name: 'study-purpose-pages',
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
      // No element was made from a value read from the server.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'a1c, saf, lvl, epl, eff, u, tf, fpg, old, wt'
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

test('the Study Purpose page panels read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    [
      'StudyObjectivesTable',
      'update_version_message',
      ['{oldVersion}', '{newVersion}'],
    ],
    ['StudyObjectivesTable', 'unnamed_objective', []],
    [
      'StudyEndpointsTable',
      'update_timeframe_version_message',
      ['{oldVersion}', '{newVersion}'],
    ],
    [
      'StudyEndpointsTable',
      'update_endpoint_version_message',
      ['{oldVersion}', '{newVersion}'],
    ],
    ['StudyEndpointsTable', 'unnamed_endpoint', []],
    ['StudyEndpointForm', 'toggle_units', []],
    ['StudyEndpointForm', 'unit_list_separator', []],
    ['ParameterValueSelector', 'toggle_parameter', ['{parameter}']],
    ['NNTemplateInputField', 'examples', ['{values}']],
    ['NNTemplateInputField', 'example_separator', []],
    ['NNTemplateInputField', 'toolbar_bold', []],
    ['NNTemplateInputField', 'toolbar_italic', []],
    ['NNTemplateInputField', 'toolbar_underline', []],
    ['NNTemplateInputField', 'toolbar_subscript', []],
    ['NNTemplateInputField', 'toolbar_superscript', []],
    ['NNTemplateInputField', 'toolbar_ordered_list', []],
    ['NNTemplateInputField', 'toolbar_bullet_list', []],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const placeholder of placeholders) {
      assert.ok(EN[section][key].includes(placeholder))
      assert.ok(JA[section][key].includes(placeholder))
    }
  }
  // The English the screens showed before stays exactly as it was: each new row is what the code used to build.
  const versions = { oldVersion: 'A', newVersion: 'B' }
  assert.equal(
    fill(EN.StudyObjectivesTable.update_version_message, versions),
    [
      EN.StudyObjectivesTable.update_version_alert,
      EN.StudyObjectivesTable.previous_version,
      'A',
      EN.StudyObjectivesTable.new_version,
      'B',
    ].join('\n')
  )
  assert.equal(
    fill(EN.StudyEndpointsTable.update_timeframe_version_message, versions),
    [
      EN.StudyEndpointsTable.update_timeframe_version_alert,
      EN.StudyEndpointsTable.previous_version,
      'A',
      EN.StudyEndpointsTable.new_version,
      'B',
    ].join('\n')
  )
  assert.equal(
    fill(EN.StudyEndpointsTable.update_endpoint_version_message, versions),
    [
      EN.StudyEndpointsTable.update_endpoint_version_alert,
      EN.StudyEndpointsTable.previous_version,
      'A',
      EN.StudyEndpointsTable.new_version,
      'B',
    ].join(' ')
  )
  assert.equal(EN.StudyObjectivesTable.unnamed_objective, '(unnamed)')
  assert.equal(EN.StudyEndpointsTable.unnamed_endpoint, '(unnamed)')
  assert.equal(EN.StudyEndpointForm.unit_list_separator, ', ')
  assert.equal(EN.NNTemplateInputField.example_separator, ', ')
  assert.equal(
    fill(EN.NNTemplateInputField.examples, { values: 'A, B, C' }),
    '(e.g. A, B, C ...)'
  )
  // The editor's toolbar buttons keep the English names Quill gives them.
  assert.deepEqual(
    [
      'bold',
      'italic',
      'underline',
      'subscript',
      'superscript',
      'ordered_list',
      'bullet_list',
    ].map((name) => EN.NNTemplateInputField[`toolbar_${name}`]),
    [
      'bold',
      'italic',
      'underline',
      'script: sub',
      'script: super',
      'list: ordered',
      'list: bullet',
    ]
  )

  await t.test(
    'study objectives: columns, the named add button and row actions follow a language change; prompts carry the texts as read',
    async () => {
      const o = await open('objectives')
      const { page } = o
      await expect(
        dataTable(page)
          .getByText('To describe safety <saf>')
          .filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'objectiveLevels',
        'objectives',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of [
          m.StudyObjectivesTable.order,
          m.StudyObjectivesTable.objective_level,
          m._global.objective,
          m.StudyObjectivesTable.endpoint_count,
          m._global.modified,
          m._global.modified_by,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        assert.deepEqual(await column(page, m._global.objective), [
          'To compare HbA1c <a1c> change',
          'To assess [Activity]',
          'To describe safety <saf>',
        ])
        assert.deepEqual(
          await column(page, m.StudyObjectivesTable.objective_level),
          ['Primary <lvl>', '', 'Secondary']
        )
        await expect(button(page, m.StudyObjectiveForm.add_title)).toBeVisible()
        await expect(
          page.getByRole('checkbox', {
            name: m.NNTable.reorder_content,
            exact: true,
          })
        ).not.toBeChecked()
        await openActions(page, 'HbA1c', m)
        await expect(menuItems(page)).toHaveText([
          m.StudyObjectivesTable.update_version_tooltip,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
        await openActions(page, 'safety', m)
        await expect(menuItems(page)).toHaveText([
          m.StudyObjectivesTable.update_version_retired_tooltip,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // A newer version of the text: one message around both versions as read, escaped once, one per line.
      for (const [language, m, answer, written] of [
        [
          'ja',
          JA,
          JA.StudyObjectivesTable.keep_old_version,
          'updateStudyObjectiveAcceptVersion',
        ],
        [
          'en',
          EN,
          EN.StudyObjectivesTable.use_new_version,
          'updateStudyObjectiveLatestVersion',
        ],
      ]) {
        await o.setLanguage(language)
        await chooseAction(
          page,
          'HbA1c',
          m,
          m.StudyObjectivesTable.update_version_tooltip
        )
        const prompt = dialog(page)
        await expect(prompt.locator('.dialogText')).toHaveText(
          exactly(
            fill(m.StudyObjectivesTable.update_version_message, {
              oldVersion: 'To compare HbA1c <a1c> change',
              newVersion: 'To compare HbA1c <a1c> change at week 26',
            }).replace(/\n/g, '')
          )
        )
        await expect(prompt.locator('.dialogText br')).toHaveCount(4)
        await expect(
          button(prompt, m.StudyObjectivesTable.keep_old_version)
        ).toBeVisible()
        await button(prompt, answer).click()
        await expect(prompt).toBeHidden()
        await expect
          .poll(async () => (await o.writes()).at(-1)?.name)
          .toBe(written)
      }
      assert.deepEqual((await o.writes()).at(-1).data, {
        studyUid: STUDY_UID,
        studyObjectiveUid: 'StudyObjective_1',
      })
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyObjectivesTable.update_version_successful])

      // Removing: the objective's text as read in the prompt; an objective without text is unnamed. The prompt's
      // buttons are its own (Cancel), worded now, not the version prompt's labels in the language they were given.
      for (const [text, shown] of [
        ['HbA1c', 'To compare HbA1c <a1c> change'],
        ['To assess', null],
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
              fill(m.StudyObjectivesTable.confirm_delete, {
                objective: shown ?? m.StudyObjectivesTable.unnamed_objective,
              })
            )
          )
          await button(prompt, m._global.cancel).click()
          await expect(prompt).toBeHidden()
        }
      }
      await o.setLanguage('ja')
      await chooseAction(page, 'safety', JA, JA._global.delete)
      await button(dialog(page), JA._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).at(-1)?.name)
        .toBe('deleteStudyObjective')
      assert.deepEqual((await o.writes()).at(-1).data, {
        studyUid: STUDY_UID,
        studyObjectiveUid: 'StudyObjective_3',
      })
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyObjectivesTable.delete_objective_success)

      // An objective's history: its title carries the uid as read; its columns follow the language.
      await chooseAction(page, 'HbA1c', JA, JA._global.history)
      const history = dialog(page)
      const historyTitle = (m) =>
        exactly(
          fill(m.StudyObjectivesTable.study_objective_history_title, {
            studyObjectiveUid: 'StudyObjective_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(
        historyTitle(JA)
      )
      const historyReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          historyTitle(m)
        )
        await expect(
          header(history, m.StudyObjectivesTable.endpoint_count)
        ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study endpoints: columns, named controls and row actions follow a language change; the version prompts carry both texts as read',
    async () => {
      const o = await open('endpoints')
      const { page } = o
      await expect(
        dataTable(page)
          .getByText('Change in HbA1c <a1c>')
          .filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      // The edit dialog is mounted with the table and reads what it offers.
      assert.deepEqual((await o.reads()).sort(), [
        'endpointLevels',
        'endpointSubLevels',
        'endpoints',
        'objectives',
        'parameterTypes',
        'timeframeTemplates',
        'units',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of [
          m.StudyEndpointsTable.order,
          m.StudyEndpointsTable.endpoint_level,
          m.StudyEndpointsTable.endpoint_sub_level,
          m.StudyEndpointsTable.endpoint_title,
          m.StudyEndpointsTable.units,
          m.StudyEndpointsTable.time_frame,
          m.StudyEndpointsTable.objective,
          m._global.modified,
          m._global.modified_by,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        const titles = await column(page, m.StudyEndpointsTable.endpoint_title)
        assert.deepEqual(titles.slice(0, 2), [
          'Change in HbA1c <a1c>',
          'Number of Event',
        ])
        assert.ok(titles[2].startsWith('Change from baseline in fasting'))
        // The units as read, joined with the separator as read.
        assert.deepEqual(await column(page, m.StudyEndpointsTable.units), [
          '% <u> or mmol/mol',
          '',
          '',
        ])
        assert.deepEqual(await column(page, m.StudyEndpointsTable.time_frame), [
          'Week 26 <tf>',
          m.StudyEndpointForm.select_later,
          m.StudyEndpointForm.select_later,
        ])
        assert.deepEqual(await column(page, m.StudyEndpointsTable.objective), [
          'To compare HbA1c <a1c> change',
          m.StudyEndpointForm.select_later,
          m.StudyEndpointForm.select_later,
        ])
        await expect(
          button(page, m.StudyEndpointsTable.add_endpoint)
        ).toBeVisible()
        // A title longer than registries take is marked by a named warning.
        await expect(
          dataTable(page).getByRole('img', {
            name: m.StudyEndpointForm.endpoint_title_warning,
            exact: true,
          })
        ).toHaveCount(1)
        await openActions(page, 'Change in HbA1c', m)
        await expect(menuItems(page)).toHaveText([
          m.StudyEndpointsTable.update_timeframe_version,
          m.StudyEndpointsTable.update_endpoint_version,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
        await openActions(page, 'fasting', m)
        await expect(menuItems(page)).toHaveText([
          m.StudyEndpointsTable.update_endpoint_version_retired,
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // A newer time frame and a newer title: one message each around both texts as read, escaped once.
      const both = (oldVersion, newVersion) => ({ oldVersion, newVersion })
      for (const [
        language,
        m,
        action,
        key,
        values,
        breaks,
        answer,
        written,
      ] of [
        [
          'ja',
          JA,
          JA.StudyEndpointsTable.update_timeframe_version,
          'update_timeframe_version_message',
          both('Week 26 <tf>', 'Week 26 <tf> after randomisation'),
          4,
          JA.StudyObjectivesTable.keep_old_version,
          'updateStudyEndpointAcceptVersion',
        ],
        [
          'en',
          EN,
          EN.StudyEndpointsTable.update_endpoint_version,
          'update_endpoint_version_message',
          both('Change in HbA1c <a1c>', 'Change in HbA1c <a1c> from baseline'),
          0,
          EN.StudyObjectivesTable.use_new_version,
          'updateStudyEndpointEndpointLatestVersion',
        ],
        [
          'ja',
          JA,
          JA.StudyEndpointsTable.update_endpoint_version,
          'update_endpoint_version_message',
          both('Change in HbA1c <a1c>', 'Change in HbA1c <a1c> from baseline'),
          0,
          JA.StudyObjectivesTable.keep_old_version,
          'updateStudyEndpointAcceptVersion',
        ],
      ]) {
        await o.setLanguage(language)
        await chooseAction(page, 'Change in HbA1c', m, action)
        const prompt = dialog(page)
        await expect(prompt.locator('.dialogText')).toHaveText(
          exactly(fill(m.StudyEndpointsTable[key], values).replace(/\n/g, ''))
        )
        await expect(prompt.locator('.dialogText br')).toHaveCount(breaks)
        await button(prompt, answer).click()
        await expect(prompt).toBeHidden()
        await expect
          .poll(async () => (await o.writes()).at(-1)?.name)
          .toBe(written)
        assert.deepEqual((await o.writes()).at(-1).data, {
          studyUid: STUDY_UID,
          studyEndpointUid: 'StudyEndpoint_1',
        })
      }
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyEndpointsTable.update_version_successful])

      // Removing: the title as read in the prompt; an endpoint without a title is unnamed.
      for (const [text, shown] of [
        ['Change in HbA1c', 'Change in HbA1c <a1c>'],
        ['Number of', null],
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
              fill(m.StudyEndpointsTable.confirm_delete, {
                endpoint: shown ?? m.StudyEndpointsTable.unnamed_endpoint,
              })
            )
          )
          await button(prompt, m._global.cancel).click()
          await expect(prompt).toBeHidden()
        }
      }

      // An endpoint's history: its title carries the uid as read; its columns follow the language.
      await o.setLanguage('ja')
      await chooseAction(page, 'Change in HbA1c', JA, JA._global.history)
      const history = dialog(page)
      const historyTitle = (m) =>
        exactly(
          fill(m.StudyEndpointsTable.study_endpoint_history_title, {
            studyEndpointUid: 'StudyEndpoint_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(
        historyTitle(JA)
      )
      const historyReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          historyTitle(m)
        )
        await expect(
          header(history, m.StudyEndpointsTable.time_frame)
        ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()
      assert.equal(
        (await o.writes()).filter((w) => w.name === 'deleteStudyEndpoint')
          .length,
        0
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add a study objective: the steps of each method follow a language change while the method, step and selections stay; requests carry codes as read',
    async () => {
      const o = await open('objectiveForm')
      const { page } = o
      const wizard = page.locator('.horizontal-stepper-form')
      await expect(wizard.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyObjectiveForm.add_title)
      )
      const method = (m) =>
        wizard.getByRole('radiogroup', {
          name: m.StudyObjectiveForm.creation_mode_label,
          exact: true,
        })
      const radio = (m, key) =>
        method(m).getByRole('radio', {
          name: m.StudyObjectiveForm[key],
          exact: true,
        })
      await expect(radio(JA, 'template_mode')).toBeChecked()
      const steps = {
        template: (m) => [
          m.StudyObjectiveForm.creation_mode_label,
          m.StudyObjectiveForm.select_tpl_title,
        ],
        select: (m) => [
          m.StudyObjectiveForm.creation_mode_label,
          m.StudyObjectiveForm.select_objective,
        ],
        scratch: (m) => [
          m.StudyObjectiveForm.creation_mode_label,
          m.StudyObjectiveForm.create_template_title,
          m.StudyObjectiveForm.step2_title,
          m.StudyObjectiveForm.step3_title,
        ],
      }
      await expect(stepTitles(wizard)).toHaveText(steps.template(JA))

      // From standards: the templates as read, a named way to remove a chosen one, and the batch request.
      await button(wizard, JA._global.continue).click()
      const templates = activeStep(wizard)
      await expect(
        templates
          .locator('[data-cy="data-table"]')
          .getByText('To compare [HbA1c <a1c>] in adults')
      ).toBeVisible()
      await button(templates, JA.StudyObjectiveForm.copy_template).click()
      const removeTemplate = (m) =>
        button(
          wizard,
          fill(m.StudySelectionTable.remove_selected_item, {
            name: 'To compare HbA1c <a1c> in adults',
          })
        )
      await expect(removeTemplate(JA)).toBeVisible()
      const chosen = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(wizard.locator('.dialog-title')).toHaveText(
          exactly(m.StudyObjectiveForm.add_title)
        )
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
          header(
            activeStep(wizard).locator('[data-cy="data-table"]'),
            m._global.template
          )
        ).toHaveCount(1)
        await expect(
          header(
            activeStep(wizard).locator('table').first(),
            m._global.template
          )
        ).toHaveCount(1)
        await expect(
          button(activeStep(wizard), m.StudyObjectiveForm.copy_template)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, chosen)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(wizard, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['batchCreateStudyObjectives'])
      assert.deepEqual((await o.writes())[0].data, [
        {
          objective_template_uid: 'ObjectiveTemplate_1',
          parameter_terms: PRE_INSTANCES[0].parameter_terms,
          library_name: 'Sponsor',
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyObjectiveForm.objective_added])
      await expect.poll(() => o.closed()).toBe(1)
      await expect(stepTitles(wizard)).toHaveText(steps.template(JA))

      // From studies: the study chooser's required message follows the language; the chosen objective is copied
      // with the level as read.
      await radio(JA, 'select_mode').check()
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
        await expect(radio(m, 'select_mode')).toBeChecked()
        await expect(study(m)).toHaveAccessibleDescription(m._errors.required)
      }
      assert.equal((await o.reads()).length, refused)
      await choose(page, study(EN), 'PS-PINE-101 (PINE <old>)')
      await button(wizard, EN._global.continue).click()
      const copyTable = activeStep(wizard).locator('[data-cy="data-table"]')
      await expect(
        copyTable.getByText('To evaluate [Weight <wt>]')
      ).toBeVisible()
      assert.ok(
        (await o.reads()).includes('otherObjectives:Study_PINE_101'),
        'the other study objectives are read'
      )
      await button(copyTable, EN.StudySelectionTable.copy_item).click()
      const removeObjective = (m) =>
        button(
          wizard,
          fill(m.StudySelectionTable.remove_selected_item, {
            name: 'To evaluate Weight <wt>',
          })
        )
      await expect(removeObjective(EN)).toBeVisible()
      const copied = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.select(m))
        await expect(removeObjective(m)).toBeVisible()
        await expect(
          wizard.getByText(m.StudyObjectiveForm.selected_objectives, {
            exact: true,
          })
        ).toBeVisible()
        for (const title of [
          m.Study.study_id,
          m.StudyObjectiveForm.study_objective,
          m.StudyObjectiveForm.objective_level,
        ])
          await expect(header(copyTable, title), title).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, copied)
      await button(wizard, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['batchCreateStudyObjectives', 'addStudyObjective'])
      assert.deepEqual((await o.writes())[1].data, {
        studyUid: STUDY_UID,
        objectiveUid: 'Objective_101',
        objectiveLevelUid: 'CTTerm_primary',
      })
      await expect.poll(() => o.closed()).toBe(2)

      // From scratch: the template editor is a named text box; its hint, toolbar, examples and required message
      // follow the language.
      await o.setLanguage('ja')
      await radio(JA, 'scratch_mode').check()
      await expect(stepTitles(wizard)).toHaveText(steps.scratch(JA))
      await button(wizard, JA._global.continue).click()
      const editor = (m) =>
        wizard.getByRole('textbox', {
          name: m.ObjectiveTemplateForm.name,
          exact: true,
        })
      await expect(editor(JA)).toBeVisible()
      await button(wizard, JA._global.continue).click()
      await expect(messages(activeStep(wizard))).toHaveText([
        JA._errors.required,
      ])
      const TOOLBAR = [
        'bold',
        'italic',
        'underline',
        'subscript',
        'superscript',
        'ordered_list',
        'bullet_list',
      ]
      const empty = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(editor(m)).toBeVisible()
        await expect(editor(m)).toHaveAttribute(
          'data-placeholder',
          m.ObjectiveTemplateForm.name
        )
        await expect(messages(activeStep(wizard))).toHaveText([
          m._errors.required,
        ])
        for (const name of TOOLBAR)
          await expect(
            button(wizard, m.NNTemplateInputField[`toolbar_${name}`]),
            name
          ).toBeVisible()
      }
      assert.equal((await o.reads()).length, empty)
      // Typed text: the parameter list offers each type with examples as read, worded around them.
      await editor(EN).click()
      await page.keyboard.type('To reduce [')
      const offered = wizard.locator('[data-cy="types-dropdown"] .v-list-item')
      await expect(offered).toHaveCount(2)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(offered.first()).toHaveText(
          exactly(
            `[Activity] ${fill(m.NNTemplateInputField.examples, {
              values: ['HbA1c <a1c>', 'Glucose', 'Lipids'].join(
                m.NNTemplateInputField.example_separator
              ),
            })}`
          )
        )
        await expect(offered.last()).toHaveText(exactly('[TextValue]'))
      }
      await offered.first().click()
      await expect(editor(EN)).toHaveText('To reduce [Activity]')
      await button(wizard, EN._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).slice(2))
        .toEqual([
          'createObjectiveTemplate',
          'approveObjectiveTemplate:ObjectiveTemplate_new',
        ])
      assert.match(
        (await o.writes())[2].data.name,
        /^<p>To reduce \[Activity\]\s*<\/p>$/
      )
      assert.equal((await o.writes())[2].data.library_name, 'User Defined')

      // The parameter chooser: the parameter as read names its field and its named show/hide button.
      const parameter = activeStep(wizard).getByRole('combobox', {
        name: 'Activity',
        exact: true,
      })
      await expect(parameter).toBeVisible()
      const toggle = (m) =>
        button(
          activeStep(wizard),
          fill(m.ParameterValueSelector.toggle_parameter, {
            parameter: 'Activity',
          })
        )
      await expect(toggle(EN)).toHaveAttribute('aria-pressed', 'true')
      await button(wizard, EN._global.continue).click()
      await expect(parameter).toHaveAccessibleDescription(EN._errors.required)
      const unset = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(parameter).toHaveAccessibleDescription(m._errors.required)
        await expect(toggle(m)).toHaveAttribute('aria-pressed', 'true')
        await expect(
          activeStep(wizard).getByText(m._global.plain_text_version, {
            exact: true,
          })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, unset)
      // Hidden from the sentence, the parameter needs no value.
      await toggle(EN).click()
      await expect(toggle(EN)).toHaveAttribute('aria-pressed', 'false')
      await button(wizard, EN._global.continue).click()
      const levelField = (m) =>
        wizard.getByRole('combobox', {
          name: m.StudyObjectiveForm.objective_level,
          exact: true,
        })
      await expect(levelField(EN)).toBeVisible()
      await choose(page, levelField(EN), 'Primary <lvl>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(levelField(m)).toBeVisible()
        await expect(
          activeStep(wizard).locator('.v-select__selection-text')
        ).toHaveText(exactly('Primary <lvl>'))
      }
      await button(wizard, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).at(-1))
        .toBe('addStudyObjectiveFromTemplate')
      const added = (await o.writes()).at(-1).data
      assert.equal(added.studyUid, STUDY_UID)
      assert.equal(added.form.objective_template.uid, 'ObjectiveTemplate_new')
      assert.equal(added.form.objective_level.term_uid, 'CTTerm_primary')
      assert.deepEqual(
        added.parameters.map((p) => [p.name, p.skip]),
        [['Activity', true]]
      )
      await expect.poll(() => o.closed()).toBe(3)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add a study endpoint: the steps, the objective, the time frame and the units follow a language change; requests carry codes as read',
    async () => {
      const o = await open('endpointForm')
      const { page } = o
      const wizard = page.locator('.horizontal-stepper-form')
      await expect(wizard.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyEndpointForm.add_title)
      )
      const radio = (m, key) =>
        wizard
          .getByRole('radiogroup', {
            name: m.StudyEndpointForm.creation_mode_title,
            exact: true,
          })
          .getByRole('radio', { name: m.StudyEndpointForm[key], exact: true })
      await expect(radio(JA, 'template_mode')).toBeChecked()
      const steps = {
        template: (m) => [
          m.StudyEndpointForm.creation_mode_title,
          m.StudyEndpointForm.step2_title,
        ],
        studies: (m) => [
          m.StudyEndpointForm.creation_mode_title,
          m.StudyEndpointForm.select_endpoint,
        ],
        scratch: (m) => [
          m.StudyEndpointForm.creation_mode_title,
          m.StudyEndpointForm.select_objective_title,
          m.StudyEndpointForm.create_tpl_title,
          m.StudyEndpointForm.select_timeframe_title,
          m.StudyEndpointForm.step3_title,
          m.StudyEndpointForm.endpoint_level_title,
        ],
      }
      await expect(stepTitles(wizard)).toHaveText(steps.template(JA))

      // From standards: the chosen template has a named way to remove it; the batch request carries its codes.
      await button(wizard, JA._global.continue).click()
      await expect(
        activeStep(wizard)
          .locator('[data-cy="data-table"]')
          .getByText('Change in [HbA1c <a1c>] from baseline')
      ).toBeVisible()
      await button(
        activeStep(wizard),
        JA.StudyObjectiveForm.copy_template
      ).click()
      const removeTemplate = (m) =>
        button(
          wizard,
          fill(m.StudySelectionTable.remove_selected_item, {
            name: 'Change in HbA1c <a1c> from baseline',
          })
        )
      const chosen = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.template(m))
        await expect(removeTemplate(m)).toBeVisible()
        for (const title of [
          m._global.sequence_number_short,
          m._global.template,
        ])
          await expect(
            header(activeStep(wizard).locator('[data-cy="data-table"]'), title),
            title
          ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, chosen)
      await button(wizard, EN._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['batchCreateStudyEndpoints'])
      assert.deepEqual((await o.writes())[0].data, [
        {
          endpoint_template_uid: 'EndpointTemplate_1',
          parameter_terms: ENDPOINT_PRE_INSTANCES[0].parameter_terms,
          library_name: 'Sponsor',
        },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyEndpointForm.endpoint_added])
      await expect.poll(() => o.closed()).toBe(1)

      // From studies: the steps and the study chooser follow the language.
      await o.setLanguage('ja')
      await radio(JA, 'select_mode').check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.studies(m))
        await expect(radio(m, 'select_mode')).toBeChecked()
        await expect(
          wizard.getByRole('combobox', {
            name: m.StudyQuickSelectForm.study_id_or_acronym,
            exact: true,
          })
        ).toBeVisible()
      }

      // From scratch: the objective step names its ways forward and says when one is missing.
      await o.setLanguage('ja')
      await radio(JA, 'scratch_mode').check()
      await expect(stepTitles(wizard)).toHaveText(steps.scratch(JA))
      await button(wizard, JA._global.continue).click()
      const objectives = activeStep(wizard).locator('[data-cy="data-table"]')
      await expect(
        objectives.getByText('To compare [HbA1c <a1c>] change')
      ).toBeVisible()
      await button(wizard, JA._global.continue).click()
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyEndpointForm.select_objective)
      const atObjective = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(
          wizard.getByRole('checkbox', {
            name: m.StudyEndpointForm.select_later,
            exact: true,
          })
        ).not.toBeChecked()
        for (const title of [
          m._global.name,
          m.StudyEndpointForm.objective_level,
        ])
          await expect(header(objectives, title), title).toHaveCount(1)
        // The objectives with a text, as read (one still a template without its values is not offered).
        await expect(
          button(objectives, m.StudyEndpointForm.copy_objective)
        ).toHaveCount(2)
      }
      assert.equal((await o.reads()).length, atObjective)
      await button(objectives, EN.StudyEndpointForm.copy_objective)
        .first()
        .click()
      await expect(
        activeStep(wizard)
          .locator('.bg-parameterBackground')
          .getByText('To compare [HbA1c <a1c>] change')
      ).toBeVisible()
      await button(wizard, EN._global.continue).click()

      // The title template: a named editor, created as the reader typed it.
      const editor = (m) =>
        wizard.getByRole('textbox', {
          name: m.EndpointTemplateForm.name,
          exact: true,
        })
      await expect(editor(EN)).toBeVisible()
      await o.setLanguage('ja')
      await expect(editor(JA)).toBeVisible()
      await expect(
        button(wizard, JA.NNTemplateInputField.toolbar_bold)
      ).toBeVisible()
      await editor(JA).click()
      await page.keyboard.type('HbA1c ')
      await expect(editor(JA)).toHaveText('HbA1c')
      await button(wizard, JA._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).slice(1))
        .toEqual([
          'createEndpointTemplate',
          'approveEndpointTemplate:EndpointTemplate_new',
        ])
      assert.equal((await o.writes())[1].data.library_name, 'User Defined')

      // The time frame: its template chooser and "select later" follow the language; its parameters load once.
      const timeframe = (m) =>
        wizard.getByRole('combobox', {
          name: m.StudyEndpointForm.timeframe_template,
          exact: true,
        })
      await expect(timeframe(JA)).toBeVisible()
      await choose(page, timeframe(JA), 'Week [TextValue]')
      await expect
        .poll(o.reads)
        .toContain('timeframeTemplateParameters:TimeframeTemplate_1')
      const atTimeframe = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(timeframe(m)).toBeVisible()
        await expect(
          activeStep(wizard).locator('.v-autocomplete__selection-text')
        ).toHaveText(exactly('Week [TextValue]'))
        await expect(
          activeStep(wizard).getByRole('checkbox', {
            name: m.StudyEndpointForm.select_later,
            exact: true,
          })
        ).not.toBeChecked()
      }
      assert.equal((await o.reads()).length, atTimeframe)
      await button(wizard, EN._global.continue).click()

      // The details: both previews, the parameters as read, the units with their named show/hide button, the units
      // as read joined in the reader's list style, and the separator as read.
      const details = activeStep(wizard)
      const units = (m) =>
        details.getByRole('combobox', {
          name: m.StudyEndpointForm.units,
          exact: true,
        })
      await expect(units(EN)).toBeVisible()
      await units(EN)
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .click()
      const unitChoices = page.locator('.v-overlay--active .v-list-item')
      await unitChoices.filter({ hasText: exactly('% <u>') }).click()
      await unitChoices.filter({ hasText: exactly('mmol/mol') }).click()
      await wizard.locator('.dialog-title').click()
      await expect(unitChoices).toHaveCount(0)
      const separator = (m) =>
        details.getByRole('combobox', {
          name: m.StudyEndpointForm.separator,
          exact: true,
        })
      await choose(page, separator(EN), 'or')
      const unitsToggle = (m) =>
        button(details, m.StudyEndpointForm.toggle_units)
      const textValue = details.getByRole('textbox', {
        name: 'TextValue',
        exact: true,
      })
      await textValue.fill('26 <wk>')
      await textValue.focus()
      const filled = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(wizard)).toHaveText(steps.scratch(m))
        await expect(
          details.getByText(m.StudyEndpointForm.endpoint_title, { exact: true })
        ).toBeVisible()
        await expect(
          details.getByText(m.StudyEndpointForm.timeframe, { exact: true })
        ).toBeVisible()
        await expect(
          details.locator('p').filter({
            hasText: exactly(m.StudyEndpointForm.selected_endpoint_units),
          })
        ).toBeVisible()
        await expect(
          details
            .locator('.bg-parameterBackground .template-readonly')
            .filter({ hasText: 'mmol/mol' })
        ).toHaveText(
          exactly(
            ['% <u>', 'mmol/mol'].join(m.StudyEndpointForm.unit_list_separator)
          )
        )
        // The fields keep their names (a field with a choice draws its choice over the input).
        await expect(units(m)).toHaveCount(1)
        await expect(unitsToggle(m)).toHaveAttribute('aria-pressed', 'true')
        await expect(separator(m)).toHaveCount(1)
        await expect(
          button(
            details,
            fill(m.ParameterValueSelector.toggle_parameter, {
              parameter: 'Activity',
            })
          )
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(
          button(
            details,
            fill(m.ParameterValueSelector.toggle_parameter, {
              parameter: 'TextValue',
            })
          )
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(textValue).toHaveValue('26 <wk>')
        await expect(textValue).toBeFocused()
      }
      assert.equal((await o.reads()).length, filled)
      assert.equal(
        (await o.writes()).length,
        3,
        'a language change sends nothing'
      )
      // The endpoint's own parameter is left out of its title.
      await button(
        details,
        fill(EN.ParameterValueSelector.toggle_parameter, {
          parameter: 'Activity',
        })
      ).click()
      await button(wizard, EN._global.continue).click()
      const levelField = (m) =>
        wizard.getByRole('combobox', {
          name: m.StudyEndpointForm.endpoint_level,
          exact: true,
        })
      await choose(page, levelField(EN), 'Primary endpoint <epl>')
      await o.setLanguage('ja')
      await expect(levelField(JA)).toBeVisible()
      await expect(
        wizard.getByRole('combobox', {
          name: JA.StudyEndpointForm.endpoint_sub_level,
          exact: true,
        })
      ).toBeVisible()
      await button(wizard, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name).at(-1))
        .toBe('addStudyEndpoint')
      const added = (await o.writes()).at(-1).data
      assert.equal(added.studyUid, STUDY_UID)
      assert.equal(
        added.data.study_objective.study_objective_uid,
        'StudyObjective_1'
      )
      assert.equal(added.data.endpoint_template.uid, 'EndpointTemplate_new')
      assert.equal(added.data.timeframe_template.uid, 'TimeframeTemplate_1')
      assert.equal(added.data.endpoint_level.term_uid, 'CTTerm_ep_primary')
      assert.deepEqual(
        added.data.endpoint_units.units.map((unit) => unit.uid),
        ['UnitDefinition_pct', 'UnitDefinition_mmol']
      )
      assert.equal(added.data.endpoint_units.separator, 'or')
      assert.deepEqual(
        added.endpointParameters.map((p) => [p.name, p.skip]),
        [['Activity', true]]
      )
      assert.equal(added.timeframeParameters[0].selectedValues, '26 <wk>')
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyEndpointForm.endpoint_added)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit a study objective: the template, its values, the syntax editor and the level follow a language change; a message already shown is reworded',
    async () => {
      const o = await open('objectiveEdit')
      const { page } = o
      const edit = dialog(page)
      await expect(edit.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyObjectiveEditForm.title)
      )
      const parameter = edit.getByRole('combobox', {
        name: 'Activity',
        exact: true,
      })
      // The value as read (the short preview leaves out angle brackets, as before).
      await expect(
        parameter.locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
      ).toContainText('HbA1c a1c')
      const toggle = (m) =>
        button(
          edit,
          fill(m.ParameterValueSelector.toggle_parameter, {
            parameter: 'Activity',
          })
        )
      const level = (m) =>
        edit.getByRole('combobox', {
          name: m.StudyObjectiveForm.objective_level,
          exact: true,
        })
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'object:/objectives:Objective_1',
        'objectParameters:/objectives:Objective_1',
        'objective:StudyObjective_1',
        'parameterTypes',
        'templateParameters:/objective-templates:ObjectiveTemplate_1',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(edit.locator('.dialog-title')).toHaveText(
          exactly(m.StudyObjectiveEditForm.title)
        )
        await expect(
          edit.getByText(m.StudyObjectiveEditForm.select_level, { exact: true })
        ).toBeVisible()
        await expect(
          edit
            .locator('.text-headline-small')
            .filter({ hasText: exactly(m._global.template) })
        ).toHaveCount(1)
        await expect(
          button(edit, m.StudySelectionEditForm.edit_syntax)
        ).toBeVisible()
        await expect(edit.getByText('To compare [Activity]')).toBeVisible()
        await expect(toggle(m)).toHaveAttribute('aria-pressed', 'true')
        await expect(
          edit.getByText(m.StudySelectionEditForm.unformatted_text, {
            exact: true,
          })
        ).toBeVisible()
        await expect(level(m)).toHaveCount(1)
        await expect(edit.locator('.v-select__selection-text')).toHaveText(
          exactly('Primary <lvl>')
        )
        await expect(button(edit, m._global.save)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, count)

      // Editing the syntax: the warning, the named editor and the named save and cancel buttons follow the language;
      // saving the dialog waits for the syntax.
      await o.setLanguage('ja')
      await button(edit, JA.StudySelectionEditForm.edit_syntax).click()
      const editor = (m) =>
        edit.getByRole('textbox', {
          name: m.ObjectiveTemplateForm.name,
          exact: true,
        })
      await expect(editor(JA)).toHaveText('To compare [Activity]')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          edit.getByText(m.StudySelectionEditForm.edit_user_tpl_warning, {
            exact: true,
          })
        ).toBeVisible()
        await expect(editor(m)).toHaveText('To compare [Activity]')
        await expect(
          button(edit, m.StudySelectionEditForm.save_syntax)
        ).toBeVisible()
        await expect(
          button(edit, m.StudySelectionEditForm.cancel_modifications)
        ).toBeVisible()
        await expect(
          button(edit, m.NNTemplateInputField.toolbar_italic)
        ).toBeVisible()
        await expect(
          edit.getByText(m.NNTemplateInputField.default_hint, { exact: true })
        ).toBeVisible()
        await expect(button(edit, m._global.save)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, count)
      await button(edit, EN.StudySelectionEditForm.cancel_modifications).click()
      await expect(editor(EN)).toHaveCount(0)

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
        await expect(edit.locator('.dialog-title')).toHaveText(
          exactly(m.StudyObjectiveEditForm.title)
        )
      }
      assert.equal((await o.reads()).length, refused)
      assert.deepEqual(await o.writes(), [])
      await choose(page, parameter, 'Glucose')
      await edit.locator('.dialog-title').click()
      await button(edit, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['updateStudyObjective'])
      const sent = (await o.writes())[0].data
      assert.equal(sent.studyUid, STUDY_UID)
      assert.equal(sent.studyObjectiveUid, 'StudyObjective_1')
      assert.equal(sent.template.uid, 'ObjectiveTemplate_1')
      assert.deepEqual(
        sent.form.parameters[0].selectedValues.map((value) => value.uid),
        ['Activity_glucose']
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyObjectiveEditForm.objective_updated])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit a study endpoint: its sections and fields follow a language change with the values as read; a message already shown is reworded',
    async () => {
      const o = await open('endpointEdit')
      const { page } = o
      const edit = dialog(page)
      await expect(edit.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyEndpointEditForm.title)
      )
      const textValue = edit.getByRole('textbox', {
        name: 'TextValue',
        exact: true,
      })
      await expect(textValue).toHaveValue('26 <tf>')
      const field = (name) => edit.getByRole('combobox', { name, exact: true })
      const fieldText = (name) =>
        field(name).locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(edit.locator('.dialog-title')).toHaveText(
          exactly(m.StudyEndpointEditForm.title)
        )
        for (const heading of [
          m.StudyEndpointEditForm.units_section,
          m.StudyEndpointEditForm.timeframe_section,
          m.StudyEndpointEditForm.level_section,
          m.StudyEndpointEditForm.objective_section,
        ])
          await expect(
            edit
              .locator('p.text-headline-small')
              .filter({ hasText: exactly(heading) }),
            heading
          ).toHaveCount(1)
        // The values as read.
        await expect(fieldText(m.StudyEndpointEditForm.unit)).toContainText(
          '% <u>'
        )
        await expect(fieldText(m.StudyEndpointEditForm.unit)).toContainText(
          'mmol/mol'
        )
        await expect(
          fieldText(m.ParameterValueSelector.separator)
        ).toContainText('or')
        await expect(
          fieldText(m.StudyEndpointEditForm.timeframe)
        ).toContainText('Week [TextValue]')
        await expect(
          fieldText(m.StudyEndpointForm.endpoint_level)
        ).toContainText('Primary endpoint <epl>')
        await expect(
          fieldText(m.StudyEndpointForm.endpoint_sub_level)
        ).toContainText('Efficacy <eff>')
        await expect(fieldText(m.StudyEndpointForm.objective)).toContainText(
          'To compare HbA1c <a1c> change'
        )
        await expect(textValue).toHaveValue('26 <tf>')
        await expect(
          button(
            edit,
            fill(m.ParameterValueSelector.toggle_parameter, {
              parameter: 'TextValue',
            })
          )
        ).toHaveAttribute('aria-pressed', 'true')
      }
      assert.equal((await o.reads()).length, count)

      // No unit left: the required message follows the language; nothing is read or sent.
      await fieldText(EN.StudyEndpointEditForm.unit)
        .locator('.v-field__clearable .v-icon')
        .click()
      await button(edit, EN._global.save).click()
      await expect(
        field(EN.StudyEndpointEditForm.unit)
      ).toHaveAccessibleDescription(EN._errors.required)
      const refused = await o.settled()
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await o.setLanguage(language)
        await expect(
          field(m.StudyEndpointEditForm.unit)
        ).toHaveAccessibleDescription(m._errors.required)
      }
      assert.equal((await o.reads()).length, refused)
      assert.deepEqual(await o.writes(), [])
      await choose(page, field(JA.StudyEndpointEditForm.unit), 'mmol/mol')
      await edit.locator('.dialog-title').click()
      await button(edit, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        // The time frame's text value is stored as a value before its title is compared, as before.
        .toEqual(['createConcept:text-values', 'updateStudyEndpoint'])
      assert.equal((await o.writes())[0].data.name, '26 <tf>')
      const sent = (await o.writes())[1].data
      assert.equal(sent.studyUid, STUDY_UID)
      assert.equal(sent.studyEndpointUid, 'StudyEndpoint_1')
      assert.deepEqual(
        sent.form.endpoint_units.units.map((unit) => unit.uid),
        ['UnitDefinition_mmol']
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyEndpointEditForm.endpoint_updated])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

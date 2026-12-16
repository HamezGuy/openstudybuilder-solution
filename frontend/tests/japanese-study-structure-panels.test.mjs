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

// PLAN-42: the rest of the study structure page, rendered as the page the router opens, from the shipped English and
// Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the study API: the study visits panel (time
// line preview, columns, edit in table, row actions, a visit's history and the visits history), the design matrix
// (edit mode, transition rules and their dialog, history) and the disease milestones (reorder mode, delete
// confirmation, histories). Values read from the server are drawn exactly as read and escaped once; a language change
// rewords the open page from what it already read: no new read, and typed text, choices, open panels, edit and
// reorder modes, open histories and focus stay.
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
const AUTHOR = 'pine.designer@example.org'
const MODIFIED = '2025-06-02T09:30:00Z'
const DAY = 'UnitDefinition_PINE_day'
const WEEK = 'UnitDefinition_PINE_week'
const UNITS = [
  { uid: DAY, name: 'day' },
  { uid: WEEK, name: 'week' },
]
const term = (uid, name) => ({ term_uid: uid, sponsor_preferred_name: name })
const EPOCHS = [
  {
    uid: 'StudyEpoch_PINE_1',
    order: 1,
    epoch_name: 'Screening',
    start_day: -14,
    end_day: -1,
    start_week: -2,
    end_week: 0,
    color_hash: '#80DEEA',
  },
  {
    uid: 'StudyEpoch_PINE_2',
    order: 2,
    epoch_name: 'Treatment <1>',
    start_day: 1,
    end_day: 28,
    start_week: 1,
    end_week: 4,
    color_hash: '#FFAB91',
  },
  {
    uid: 'StudyEpoch_PINE_BASIC',
    order: 3,
    epoch_name: 'Basic',
    start_day: null,
    end_day: null,
    color_hash: '#EEEEEE',
  },
]
const VISIT_NAME = 'Visit 1 <b>screen</b>'
const visit = (fields) => ({
  study_uid: STUDY_UID,
  study_epoch_uid: 'StudyEpoch_PINE_1',
  study_epoch: term('StudyEpoch_PINE_1', 'Screening <S>'),
  visit_type: term('C_PINE_VT_1', 'Screening & "check"'),
  visit_contact_mode: term('C_PINE_CM_1', 'On Site <Visit>'),
  time_reference: term('C_PINE_TR_1', 'Global anchor visit'),
  repeating_frequency: null,
  epoch_allocation: term('C_PINE_EA_1', 'Current <Visit>'),
  is_soa_milestone: false,
  is_global_anchor_visit: false,
  show_visit: true,
  consecutive_visit_group: null,
  time_unit_uid: DAY,
  visit_window_unit_uid: DAY,
  start_rule: '',
  end_rule: '',
  description: '',
  status: 'DRAFT',
  start_date: MODIFIED,
  author_username: AUTHOR,
  possible_actions: ['edit', 'delete'],
  ...fields,
})
const VISITS = [
  visit({
    uid: 'StudyVisit_PINE_1',
    order: 1,
    visit_class: 'SINGLE_VISIT',
    visit_subclass: 'SINGLE_VISIT',
    visit_name: VISIT_NAME,
    visit_short_name: 'V1',
    visit_subname: 'Visit 1',
    visit_number: 1,
    unique_visit_number: 100,
    visit_subnumber: 0,
    is_soa_milestone: true,
    time_value: -14,
    min_visit_window_value: -2,
    max_visit_window_value: 2,
    description: 'Screening & "consent" <checks>',
    start_rule: 'Informed <consent>',
    study_day_number: -14,
    study_day_label: 'Day -14',
    study_week_number: -2,
    study_week_label: 'Week -2',
    week_in_study_label: 'Week -2',
    study_duration_days_label: '0 days',
    study_duration_weeks_label: '0 weeks',
  }),
  visit({
    uid: 'StudyVisit_PINE_2',
    order: 2,
    study_epoch_uid: 'StudyEpoch_PINE_2',
    study_epoch: term('StudyEpoch_PINE_2', 'Treatment'),
    visit_type: term('C_PINE_VT_2', 'Treatment'),
    visit_class: 'SINGLE_VISIT',
    visit_subclass: 'ANCHOR_VISIT_IN_GROUP_OF_SUBV',
    visit_name: 'Visit 2',
    visit_short_name: 'V2',
    visit_subname: 'Visit 2',
    visit_number: 2,
    unique_visit_number: 200,
    visit_subnumber: 0,
    is_global_anchor_visit: true,
    show_visit: false,
    time_value: 0,
    min_visit_window_value: 0,
    max_visit_window_value: 0,
    study_day_number: 1,
    study_day_label: 'Day 1',
    study_week_number: 1,
    study_week_label: 'Week 1',
    week_in_study_label: 'Week 1',
    study_duration_days_label: '14 days',
    study_duration_weeks_label: '2 weeks',
  }),
  // A manual-date visit: its timing is worded in the interface language from the source rule as read.
  visit({
    uid: 'StudyVisit_PINE_3',
    order: 3,
    study_epoch_uid: 'StudyEpoch_PINE_2',
    study_epoch: term('StudyEpoch_PINE_2', 'Treatment'),
    visit_type: term('C_PINE_VT_3', 'Follow-up'),
    visit_contact_mode: null,
    time_reference: null,
    epoch_allocation: null,
    visit_class: 'SINGLE_VISIT',
    visit_subclass: 'SINGLE_VISIT',
    timing_mode: 'UNTIMED',
    untimed_timing: {
      kind: 'event_relative',
      anchor_visit_uid: 'StudyVisit_PINE_2',
      nominal_offset_days: 15,
    },
    visit_name: 'Follow-up D15',
    visit_short_name: 'F15',
    visit_subname: 'Follow-up D15',
    visit_number: 3,
    unique_visit_number: 300,
    visit_subnumber: 0,
    time_value: null,
    min_visit_window_value: null,
    max_visit_window_value: null,
  }),
  visit({
    uid: 'StudyVisit_PINE_4',
    order: 4,
    study_epoch_uid: 'StudyEpoch_PINE_BASIC',
    study_epoch: term('StudyEpoch_PINE_BASIC', 'Basic'),
    visit_type: term('C_PINE_VT_4', 'Unscheduled'),
    time_reference: null,
    visit_class: 'UNSCHEDULED_VISIT',
    visit_subclass: 'SINGLE_VISIT',
    visit_name: 'Unscheduled',
    visit_short_name: 'UNS',
    visit_subname: 'Unscheduled',
    visit_number: 29,
    unique_visit_number: 2900,
    visit_subnumber: 0,
    show_visit: false,
    time_value: null,
    min_visit_window_value: null,
    max_visit_window_value: null,
  }),
]
// The visits history: two versions of the first visit, the newest first.
const VISIT_VERSIONS = [
  { ...VISITS[0], change_type: 'Edit', end_date: null },
  {
    ...VISITS[0],
    show_visit: false,
    change_type: 'Create',
    start_date: '2025-05-30T08:00:00Z',
    end_date: MODIFIED,
  },
]
const TERMS = {
  contactModes: [term('C_PINE_CM_1', 'On Site <Visit>')],
  timepointReferences: [term('C_PINE_TR_1', 'Global anchor visit')],
  repeatingVisitFrequency: [term('C_PINE_RF_1', 'Weekly')],
  epochAllocations: [term('C_PINE_EA_1', 'Current <Visit>')],
}

const ARM_NAME = 'PINE <b>low</b> dose'
const BRANCH_NAME = 'Branch <i>A</i>'
const ARMS = [
  {
    arm_uid: 'StudyArm_PINE_1',
    order: 1,
    name: ARM_NAME,
    arm_colour: '#C5E1A5',
  },
  { arm_uid: 'StudyArm_PINE_2', order: 2, name: 'Placebo', arm_colour: null },
]
const BRANCHES = {
  StudyArm_PINE_1: [
    {
      branch_arm_uid: 'StudyBranchArm_PINE_1',
      name: BRANCH_NAME,
      colour_code: '#FFE082',
      arm_root: { arm_uid: 'StudyArm_PINE_1', arm_colour: '#C5E1A5' },
    },
  ],
  StudyArm_PINE_2: [],
}
const ELEMENT_NAME = 'Dose <b>A</b> & "run-in"'
const ELEMENTS = [
  { element_uid: 'StudyElement_PINE_1', name: ELEMENT_NAME, short_name: 'DA' },
  {
    element_uid: 'StudyElement_PINE_2',
    name: 'Placebo run-in',
    short_name: 'PR',
  },
]
const CELLS = [
  {
    design_cell_uid: 'StudyDesignCell_PINE_1',
    study_branch_arm_uid: 'StudyBranchArm_PINE_1',
    study_arm_uid: null,
    study_epoch_uid: 'StudyEpoch_PINE_1',
    study_element_uid: 'StudyElement_PINE_1',
    transition_rule: 'After <consent>',
  },
  {
    design_cell_uid: 'StudyDesignCell_PINE_2',
    study_arm_uid: 'StudyArm_PINE_2',
    study_epoch_uid: 'StudyEpoch_PINE_1',
    study_element_uid: 'StudyElement_PINE_2',
    transition_rule: null,
  },
  {
    design_cell_uid: 'StudyDesignCell_PINE_3',
    study_arm_uid: 'StudyArm_PINE_2',
    study_epoch_uid: 'StudyEpoch_PINE_2',
    study_element_uid: 'StudyElement_PINE_1',
    transition_rule: '',
  },
]
const CELLS_HISTORY = [
  {
    study_design_cell_uid: 'StudyDesignCell_PINE_1',
    order: 1,
    study_epoch_name: 'Screening',
    study_arm_name: null,
    study_branch_arm_name: BRANCH_NAME,
    study_element_name: ELEMENT_NAME,
    transition_rule: 'After <consent>',
    modified: MODIFIED,
    author_username: AUTHOR,
    change_type: 'Create',
  },
]

const MILESTONE_TYPE = 'Disease <onset>'
const MILESTONES = [
  {
    uid: 'StudyDiseaseMilestone_PINE_1',
    order: 1,
    study_uid: STUDY_UID,
    disease_milestone_type: 'C_PINE_DM_1',
    disease_milestone_type_name: MILESTONE_TYPE,
    disease_milestone_type_definition: 'First <b>symptom</b> & "sign"',
    repetition_indicator: true,
    status: 'DRAFT',
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
  {
    uid: 'StudyDiseaseMilestone_PINE_2',
    order: 2,
    study_uid: STUDY_UID,
    disease_milestone_type: 'C_PINE_DM_2',
    disease_milestone_type_name: 'Diagnosis',
    disease_milestone_type_definition: 'Confirmed diagnosis',
    repetition_indicator: false,
    status: 'DRAFT',
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
]

async function startServer(t) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const prelude = `
    import 'vuetify/styles'
    import { createApp, h, Suspense, watch } from 'vue'
    import { createPinia } from 'pinia'
    import { createRouter, createMemoryHistory } from 'vue-router'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import { ja as vuetifyJa } from 'vuetify/locale'
    import i18n from '@/plugins/i18n'
    import formRules from '@/plugins/formRules'
    import filters from '@/filters'
    window.fixture = { i18n, reads: [], sent: [], notices: [], crumbs: [], charts: { bar: 0, bubble: 0 },
      flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/studies/:study_id/study_structure/:tab?', name: 'StudyStructure', component: page },
      ...['StudyVisitOverview', 'StudyArmOverview', 'StudyBranchArmOverview', 'StudyElementOverview']
        .map((name) => ({ path: '/studies/:study_id/' + name + '/:id', component: page, name })),
    ] })
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, path) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component)) })
      app.use(createPinia()).use(router).use(i18n).use(vuetify).use(formRules)
      app.provide('notificationHub', {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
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
  const structure = (tab) => `/studies/${STUDY_UID}/study_structure/${tab}`
  // Page name: [route, flags]. readOnly: the account may read studies but not write them. version: a locked study
  // version is shown. empty: the study has no visits, epochs or milestones yet.
  const pages = {
    visits: [structure('visits'), {}],
    readOnlyVisits: [structure('visits'), { readOnly: true }],
    lockedVisits: [structure('visits'), { version: '1.0' }],
    emptyVisits: [structure('visits'), { empty: true }],
    matrix: [structure('design_matrix'), {}],
    readOnlyMatrix: [structure('design_matrix'), { readOnly: true }],
    milestones: [structure('disease_milestones'), {}],
    emptyMilestones: [structure('disease_milestones'), { empty: true }],
  }
  const read = `
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: JSON.parse(JSON.stringify(data)) })
    }
    const send = (name, data, response = data) => {
      window.fixture.sent.push(JSON.parse(JSON.stringify({ name, data })))
      return Promise.resolve({ data: response })
    }
    const flags = () => window.fixture.flags
    const page = (items) => ({ items: flags().empty ? [] : items, total: flags().empty ? 0 : items.length })`
  // A chart double: draws nothing, and shows the data and the axis name it was given.
  const chart = (kind) => `
    import { h } from 'vue'
    export default {
      props: ['chartData', 'options'],
      mounted() { window.fixture.charts.${kind} += 1 },
      render() {
        const x = this.options?.scales?.x || {}
        return h('div', { class: 'chart-double', 'data-chart': '${kind}',
          'data-title': typeof x.title === 'string' ? x.title : '',
          'data-label': x.scaleLabel?.labelString ?? '',
          'data-points': (this.chartData?.datasets || []).map((d) => d.label).join('|') })
      },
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
    '@/api/studyEpochs': `${read}
      const VISITS = ${JSON.stringify(VISITS)}
      export default {
        getStudyEpochs: () => read('epochs', page(${JSON.stringify(EPOCHS)})),
        getStudyVisitMode: () => read('visitMode', { manual_visit_mode: false }),
        getStudyVisits: (uid, params) => {
          // The time line reads the scheduled and manually defined visits; the table reads its page.
          const timeline = /visit_class/.test(params?.filters || '')
          const items = timeline
            ? VISITS.filter((v) => ['SINGLE_VISIT', 'MANUALLY_DEFINED_VISIT'].includes(v.visit_class))
            : VISITS
          return read(timeline ? 'visits:timeline' : 'visits:table', page(items))
        },
        getStudyVisitsVersions: () => read('visitsVersions', ${JSON.stringify(VISIT_VERSIONS)}),
        getStudyVisitVersions: () => read('visitVersions', [${JSON.stringify(VISIT_VERSIONS[0])}]),
        updateStudyVisit: (uid, visitUid, input) => send('updateStudyVisit:' + visitUid, input),
        deleteStudyVisit: (uid, visitUid) => send('deleteStudyVisit:' + visitUid, null),
      }`,
    '@/api/units': `${read}
      export default { getBySubset: (subset) => read('units:' + subset, { items: ${JSON.stringify(UNITS)} }) }`,
    '@/api/controlledTerminology/terms': `${read}
      const TERMS = ${JSON.stringify(TERMS)}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: TERMS[name] || [] }) }`,
    '@/api/arms': `${read}
      const BRANCHES = ${JSON.stringify(BRANCHES)}
      export default {
        getAllForStudy: () => read('arms', page(${JSON.stringify(ARMS)})),
        getAllBranchesForArm: (uid, armUid) => read('branches:' + armUid, BRANCHES[armUid] || []),
        getStudyElements: () => read('elements', page(${JSON.stringify(ELEMENTS)})),
        getAllStudyCells: () => read('cells', ${JSON.stringify(CELLS)}),
        getStudyCellsHistory: () => read('cellsHistory', ${JSON.stringify(CELLS_HISTORY)}),
        cellsBatchUpdate: (uid, data) => send('cellsBatchUpdate', data, data.map(() => ({ response_code: 200 }))),
      }`,
    '@/api/study': `${read}
      export default {
        getStudyDiseaseMilestones: () => read('milestones', page(${JSON.stringify(MILESTONES)})),
        getStudyDiseaseMilestonesAuditTrail: () => read('milestonesHistory',
          ${JSON.stringify(MILESTONES.map((m) => ({ ...m, change_type: 'Create', end_date: null })))}),
        getStudyDiseaseMilestoneAuditTrail: () => read('milestoneHistory',
          [${JSON.stringify({ ...MILESTONES[0], change_type: 'Create', end_date: null })}]),
        deleteStudyDiseaseMilestone: (uid, milestoneUid) => send('deleteMilestone:' + milestoneUid, null),
        updateStudyDiseaseMilestoneOrder: (uid, milestoneUid, order) => send('milestoneOrder', { milestoneUid, order }),
      }`,
    '@/api/columnData': `${read}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/components/tools/BarChart.vue': chart('bar'),
    '@/components/tools/BubbleChart.vue': chart('bubble'),
    // The shell's store: no side bar, so the page draws its own section picker; breadcrumbs are recorded.
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ rowsPerPage: 10, drawer: false, sidebarAutoMinimize: false, screenNavigation: null,
        addBreadcrumbsLevel: (title, to, index) => { window.fixture.crumbs[index] = title } })
      export const useAppStore = () => { window.fixture.store = store; return store }`,
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}' },
        selectedStudyUid: '${STUDY_UID}',
        studyId: '${STUDY_ID}',
        selectedStudyVersion: window.fixture.flags.version ?? null,
        studyPreferredTimeUnit: null,
        async readSchedulePreference(name) {
          window.fixture.reads.push('preference:' + name)
          store.studyPreferredTimeUnit = { time_unit_name: 'day' }
        },
        setStudyPreferredTimeUnit(value) { window.fixture.sent.push({ name: 'preferredTimeUnit', data: value }) },
        fetchUnits() {},
        async selectStudy() {},
      }))`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({
      checkPermission: (role) => !(window.fixture.flags.readOnly && role === 'Study.Write') })`,
  }
  // The forms these panels open are not part of this check.
  const STUBS = [
    'components/studies/visits/StudyVisitTimelineForm.vue',
    'components/studies/visits/StudyVisitsDuplicateForm.vue',
    'components/studies/DiseaseMilestoneForm.vue',
  ]
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-structure-panels-test-'))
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
        'lodash/isEmpty',
        '@formkit/drag-and-drop/vue',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'structure-panels-fixture',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          if (id.startsWith('\0')) return
          const resolved = await this.resolve(
            id.startsWith('@/') ? '/src/' + id.slice(2) : id,
            importer,
            { skipSelf: true }
          )
          const file = resolved?.id.replace(/\\/g, '/').split('/src/')[1]
          if (file && STUBS.includes(file)) return '\0stub:' + file
          return resolved
        },
        load(id) {
          if (id.startsWith('\0fixture:'))
            return doubles[id.slice('\0fixture:'.length)]
          if (id.startsWith('\0stub:'))
            return 'export default { name: "Stub", render: () => null }'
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
        name: 'structure-panels-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [path] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import View from '@/views/studies/StudyStructure.vue'
            await mount(View, ${JSON.stringify(path)})`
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
    const setLanguage = (language) =>
      page.evaluate((l) => {
        window.fixture.i18n.global.locale.value = l
      }, language)
    const reads = () =>
      page.evaluate(() => JSON.parse(JSON.stringify(window.fixture.reads)))
    const sent = () =>
      page.evaluate(() => JSON.parse(JSON.stringify(window.fixture.sent)))
    const notices = () =>
      page.evaluate(() => JSON.parse(JSON.stringify(window.fixture.notices)))
    const charts = () => page.evaluate(() => ({ ...window.fixture.charts }))
    const sections = () =>
      page.evaluate(() =>
        window.fixture.store.screenNavigation?.choices.map(
          (choice) => choice.title
        )
      )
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
      setLanguage,
      reads,
      sent,
      notices,
      charts,
      sections,
      settled,
    }
  }
}

const table = (page) => page.locator('[data-cy="data-table"]').first()
// The visits panel opens on its time line (2.12.0); its table is the other view, chosen in the panel's own toggle.
const showTable = async (page, m = JA) => {
  const toggle = page.locator('[data-cy="visit-view-type-toggle"]')
  await toggle.getByRole('button', { name: m.StudyVisitTable.table_view, exact: true }).click()
  await expect(page.locator('[data-cy="data-table"]').first()).toBeVisible()
}
// The table's own body (the reorder mode draws a second one).
const body = (page) => table(page).locator('tbody.v-data-table__tbody')
const rows = (page) => body(page).locator('tr')
// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
const picker = (page) => page.locator('.section-picker')
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
const history = (page) => page.locator('[data-cy="version-history-window"]')
// A field's messages, without one that is leaving after a language change.
const messages = (scope) =>
  scope.locator('.v-messages__message:not([class*="-leave-"])')
// Vuetify makes an opened menu the top overlay in a timer queued when it opens, and ignores Escape until that timer
// has run (composables/stack.js). Queue a timer after it and wait for it: timers of equal delay run in order.
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
// The whole text of each cell of a row.
const cellTexts = (row) =>
  row
    .locator('td')
    .evaluateAll((cells) => cells.map((cell) => cell.textContent.trim()))
// The text of the cell under a column of a history table, in its first row.
async function historyCell(dialog, title) {
  const titles = await dialog
    .locator('thead th')
    .evaluateAll((cells) => cells.map((cell) => cell.textContent.trim()))
  const index = titles.indexOf(title)
  assert.notEqual(index, -1, `history column ${title}`)
  return dialog
    .locator('tbody tr')
    .first()
    .locator('td')
    .nth(index)
    .textContent()
    .then((text) => text.trim())
}

// The structure tabs in the order the page lists them.
const structureTabs = (m) => [
  m._global.overview,
  m.Sidebar.study.study_arms,
  m.Sidebar.study.study_branches,
  m.Sidebar.study.study_cohorts,
  m.Sidebar.study.study_epochs,
  m.Sidebar.study.study_elements,
  m.Sidebar.study.study_visits,
  m.Sidebar.study.design_matrix,
  m.Sidebar.study.disease_milestones,
]
// The study structure frame around the open panel.
async function expectFrame(context, m, tabName) {
  const { page, sections } = context
  await expect(page.locator('.page-title')).toHaveText(
    exactly(fill(m.StudyStructure.title_with_study, { study: STUDY_ID }))
  )
  await expect(picker(page).locator('.v-select__selection-text')).toHaveText(
    tabName
  )
  await expect(page.getByRole('region', { name: tabName })).toBeVisible()
  assert.deepEqual(await sections(), structureTabs(m))
}
async function expectHeaders(page, titles) {
  for (const title of titles)
    await expect(header(table(page), title), title).toHaveCount(1)
}
// The row actions: the menu button is named, and the menu lists the actions in the interface language.
async function expectActions(page, m, labels, index = 0) {
  await page
    .getByRole('button', { name: m._global.actions, exact: true })
    .nth(index)
    .click()
  await expect(menuItems(page)).toHaveText(labels)
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}
async function chooseAction(page, m, label, index = 0) {
  await page
    .getByRole('button', { name: m._global.actions, exact: true })
    .nth(index)
    .click()
  await menuItems(page)
    .filter({ hasText: exactly(label) })
    .click()
}

// The visits table's columns, outside and inside edit mode (2.12.0).
const visitColumns = (m) => [
  m.StudyVisitForm.visit_short_name,
  m.StudyVisitForm.visit_name,
  m.StudyVisitForm.study_epoch,
  m.StudyVisitForm.visit_type,
  m.StudyVisitForm.soa_milestone,
  m.StudyVisitForm.visit_class,
  m.StudyVisitForm.visit_sub_class,
  m.StudyVisitForm.time_reference,
  m.StudyVisitForm.repeating_frequency,
  m.StudyVisitForm.anchor_visit_in_group,
  m.StudyVisitForm.visit_group,
  m.StudyVisitForm.global_anchor_visit,
  m.StudyVisitForm.contact_mode,
  m.StudyVisitForm.time_value,
  m.StudyVisitForm.unique_visit_number,
  m.StudyVisitForm.study_duration_days,
  m.StudyVisitForm.study_duration_weeks,
  m.StudyVisitForm.visit_window,
  m.StudyVisitForm.collapsible_visit,
  m.StudyVisitForm.show_visit,
  m.StudyVisitForm.visit_description,
  m.StudyVisitForm.epoch_allocation,
  m.StudyVisitForm.visit_start_rule,
  m.StudyVisitForm.visit_stop_rule,
  m.StudyVisitForm.study_day_label,
  m.StudyVisitForm.study_week_label,
  m.StudyVisitForm.week_in_study,
  m._global.modified,
  m.StudyVisitForm.modified_user,
]
const editColumns = (m) => [
  m.StudyVisitForm.visit_short_name,
  m.StudyVisitForm.visit_name,
  m.StudyVisitForm.visit_type,
  m.StudyVisitForm.soa_milestone,
  m.StudyVisitForm.visit_class,
  m.StudyVisitForm.contact_mode,
  m.StudyVisitForm.time_reference,
  m.StudyVisitForm.time_value,
  m.StudyVisitForm.time_unit,
  m.StudyVisitForm.study_day_label,
  m.StudyVisitForm.study_week_label,
  m.StudyVisitForm.visit_win_min,
  m.StudyVisitForm.visit_win_max,
  m.StudyVisitForm.visit_win_unit,
  m.StudyVisitForm.unique_visit_number,
  m.StudyVisitForm.visit_start_rule,
  m.StudyVisitForm.visit_stop_rule,
  m.StudyVisitForm.epoch_allocation,
  m.StudyVisitForm.study_epoch,
  m.StudyVisitForm.visit_description,
  m.StudyVisitForm.show_visit,
]
const untimedTiming = (m) =>
  fill(m.StudyVisitForm.untimed_relative_summary, {
    days: 15,
    anchor: 'Visit 2',
  })

test('the study visits, design matrix and disease milestones read in Japanese and English and keep server values as read', async (t) => {
  const open = await startServer(t)

  // The new row differs between the languages; the English the screens showed stays exactly as it was.
  assert.equal(EN.StudyVisitTable.visit_window_unit, 'Visit window, Unit')
  assert.notEqual(
    JA.StudyVisitTable.visit_window_unit,
    EN.StudyVisitTable.visit_window_unit
  )
  assert.equal(EN._global.yes, 'Yes')
  assert.equal(EN._global.no, 'No')

  await t.test(
    'study visits: time line, columns, values as read, row actions and no new read on a language change',
    async () => {
      const context = await open('visits')
      const { page, errors, setLanguage, reads, settled } = context
      // 2.12.0 opens the panel on its time line: the epochs, visit types and visits as read, one column a visit.
      const timeline = page.locator('#visjs .visit-timeline')
      await expect(timeline).toBeVisible()
      const timelineRow = (name) =>
        timeline.locator(`tr.${name}`).locator('th, td')
      const valueRows = timeline.locator('tr.value-row')
      const rowTexts = (row) =>
        row
          .locator('th, td')
          .evaluateAll((cells) => cells.map((cell) => cell.textContent.trim()))
      await expect(timeline.locator('.epoch-name')).toHaveText([
        'Screening <S>',
        'Treatment',
        'Basic',
      ])
      await expect(timeline.locator('.type-name')).toHaveText([
        'Screening & "check"',
        'Treatment',
        'Follow-up',
        'Unscheduled',
      ])
      await expect(timeline.getByRole('button')).toHaveText([
        'V1',
        'V2',
        'F15',
        'UNS',
      ])
      assert.equal(await timeline.locator('b, i').count(), 0)
      const before = await settled()

      const expectTimeline = async (m) => {
        await expectFrame(context, m, m.Sidebar.study.study_visits)
        const toggle = page.locator('[data-cy="visit-view-type-toggle"]')
        await expect(toggle.getByRole('button')).toHaveText([
          m.StudyVisitTable.timeline_view,
          m.StudyVisitTable.table_view,
        ])
        for (const name of [
          m.StudyVisitTable.add_visit,
          m.StudyVisitTable.settings,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toBeEnabled()
        // Duplicate and delete act on a chosen visit: none is chosen yet.
        for (const name of [m.StudyVisitTable.duplicate, m._global.delete])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toBeDisabled()
        await expect(timelineRow('type-row').first()).toHaveText(
          m.StudyVisitForm.visit_type
        )
        // The day, week and window rows: their names in the language; the manual-date visit's timing worded from
        // its source rule as read, and no numerical window for it.
        assert.deepEqual(await rowTexts(valueRows.nth(0)), [
          m.StudyVisitTable.study_day,
          '-14',
          '1',
          untimedTiming(m),
          '',
        ])
        assert.deepEqual(await rowTexts(valueRows.nth(1)), [
          m.StudyVisitTable.study_week,
          '-2',
          '1',
          '',
          '',
        ])
        assert.deepEqual(await rowTexts(valueRows.nth(2)), [
          m.StudyVisitForm.visit_window,
          '±2D',
          '±0D',
          m.StudyVisitForm.untimed_unknown_window,
          '',
        ])
      }
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectTimeline(m)
      }
      assert.equal((await reads()).length, before)

      // The table view: columns, values as read and the row actions.
      await setLanguage('ja')
      await showTable(page)
      const link = page.getByRole('link', { name: VISIT_NAME, exact: true })
      await expect(link).toBeVisible()
      await expect(rows(page)).toHaveCount(4)
      assert.equal(await link.locator('b').count(), 0)
      const tableBefore = await settled()

      const expectWords = async (m) => {
        await expectFrame(context, m, m.Sidebar.study.study_visits)
        await expectHeaders(page, visitColumns(m))
        for (const name of [
          m._global.edit_in_table,
          m.NNTableTooltips.history,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toBeEnabled()
        // Visit classes, Yes and No in the interface language; the values read from the server as read.
        const [first, second, untimed, unscheduled] = [0, 1, 2, 3].map((i) =>
          rows(page).nth(i)
        )
        const yes = (row) =>
          row.getByRole('cell', { name: m._global.yes, exact: true })
        const no = (row) =>
          row.getByRole('cell', { name: m._global.no, exact: true })
        await expect(yes(first)).toHaveCount(2)
        await expect(no(first)).toHaveCount(2)
        await expect(yes(second)).toHaveCount(2)
        await expect(no(second)).toHaveCount(2)
        await expect(
          first.getByRole('cell', {
            name: m.StudyVisitForm.scheduled_visit,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          first.getByRole('cell', {
            name: m.StudyVisitForm.single_visit,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          second.getByRole('cell', {
            name: m.StudyVisitForm.anchor_visit_in_group,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          unscheduled.getByRole('cell', {
            name: m.StudyVisitForm.unscheduled_visit,
            exact: true,
          })
        ).toHaveCount(1)
        // A visit without a repeating frequency: "not configured" in the interface language.
        await expect(
          first.getByRole('cell', {
            name: m.Workspace.not_configured,
            exact: true,
          })
        ).toHaveCount(1)
        // The manual-date visit: its timing worded from the source rule as read, and no numerical window.
        await expect(
          untimed.getByRole('cell', { name: untimedTiming(m), exact: true })
        ).toHaveCount(2)
        await expect(
          untimed.getByRole('cell', {
            name: m.StudyVisitForm.untimed_unknown_window,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          untimed.getByRole('cell', {
            name: m.StudyVisitForm.untimed_contact_unspecified,
            exact: true,
          })
        ).toHaveCount(1)
        const firstCells = await cellTexts(first)
        for (const value of [
          'Screening <S>',
          'Screening & "check"',
          'On Site <Visit>',
          'Global anchor visit',
          'Current <Visit>',
          'Screening & "consent" <checks>',
          'Informed <consent>',
          'Day -14',
          'Week -2',
          AUTHOR,
        ])
          assert.ok(firstCells.includes(value), value)
        assert.ok(firstCells.includes('-2 / 2 day'))
        assert.ok(firstCells.includes('-14 day'))
      }

      await expectWords(JA)
      // 2.12.0 edits a visit in the time line or in the table's edit mode, so the row actions have no edit.
      await expectActions(page, JA, [
        JA._global.delete,
        JA.StudyVisitTable.duplicate,
        JA._global.history,
      ])
      // The anchor visit of a group cannot be duplicated.
      await expectActions(
        page,
        JA,
        [JA._global.delete, JA._global.history],
        1
      )
      // The tab's breadcrumb, in the language the tab opened in (breadcrumbs follow at the next navigation).
      assert.equal(
        await page.evaluate(() => window.fixture.crumbs[3]),
        JA.Sidebar.study.study_visits
      )
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectWords(m)
      }
      await expectActions(page, EN, [
        EN._global.delete,
        EN.StudyVisitTable.duplicate,
        EN._global.history,
      ])
      assert.equal((await reads()).length, tableBefore)
      assert.deepEqual(await context.sent(), [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  )
  await t.test(
    'study visits: edit in table keeps typed text and focus through a language change, then saves',
    async () => {
      const context = await open('visits')
      await showTable(context.page)
      const { page, errors, setLanguage, reads, sent, notices, settled } =
        context
      await expect(rows(page)).toHaveCount(4)
      await settled()
      await setLanguage('en')
      await page
        .getByRole('button', { name: EN._global.edit_in_table, exact: true })
        .click()
      const close = page.getByRole('button', {
        name: EN.StudyVisitTable.close_edit_mode,
      })
      await expect(close).toBeVisible()
      await expectHeaders(page, editColumns(EN))
      // Columns outside the edit set are hidden.
      await expect(
        header(table(page), EN.StudyVisitForm.visit_sub_class)
      ).toHaveCount(0)

      // Every named field of a row in edit, by its column (2.12.0: timing fields on the two scheduled visits; the
      // manual-date and unscheduled visits keep their timing as text).
      const fields = (m) => [
        ['combobox', m.StudyVisitForm.study_epoch, 4],
        ['combobox', m.StudyVisitForm.visit_class, 3],
        ['combobox', m.StudyVisitForm.contact_mode, 4],
        ['combobox', m.StudyVisitForm.time_reference, 2],
        ['combobox', m.StudyVisitForm.epoch_allocation, 4],
        ['combobox', m.StudyVisitTable.visit_window_unit, 2],
        ['combobox', m.StudyVisitForm.time_unit, 2],
        ['textbox', m.StudyVisitForm.visit_window_min, 2],
        ['textbox', m.StudyVisitForm.visit_window_max, 2],
        ['textbox', m.StudyVisitForm.time_value, 2],
        ['textbox', m.StudyVisitForm.visit_description, 4],
        ['textbox', m.StudyVisitForm.visit_start_rule, 4],
        ['textbox', m.StudyVisitForm.visit_stop_rule, 4],
        ['checkbox', m.StudyVisitForm.soa_milestone, 3],
        ['checkbox', m.StudyVisitForm.show_visit, 4],
      ]
      const expectFields = async (m) => {
        for (const [role, name, count] of fields(m))
          await expect(
            table(page).getByRole(role, { name, exact: true }),
            `${role} ${name}`
          ).toHaveCount(count)
        // The manual-date visit's contact mode may be left unspecified.
        await expect(
          rows(page)
            .nth(2)
            .getByRole('combobox', { name: m.StudyVisitForm.contact_mode })
        ).toHaveAttribute(
          'placeholder',
          m.StudyVisitForm.untimed_contact_unspecified
        )
        // The manual-date visit's timing stays worded from its source rule as read.
        await expect(
          rows(page)
            .nth(2)
            .getByRole('cell', { name: untimedTiming(m), exact: true })
        ).toHaveCount(1)
      }
      await expectFields(EN)

      // Type a new description for the first visit: the bar that saves or discards the edits appears.
      const description = rows(page)
        .first()
        .getByRole('textbox', { name: EN.StudyVisitForm.visit_description })
      await description.fill('Revised <note> & "check"')
      await description.focus()
      const before = await settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectHeaders(page, editColumns(m))
        await expectFields(m)
        await expect(
          page.getByRole('button', { name: m.StudyVisitTable.close_edit_mode })
        ).toBeVisible()
        for (const name of [m._global.save_changes, m._global.discard_changes])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
        await expect(
          rows(page)
            .first()
            .getByRole('textbox', { name: m.StudyVisitForm.visit_description })
        ).toHaveValue('Revised <note> & "check"')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'Revised <note> & "check"'
        )
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(await sent(), [])

      // Save in Japanese: the visit is sent as edited and the notice is worded in Japanese.
      await setLanguage('ja')
      await page
        .getByRole('button', { name: JA._global.save_changes, exact: true })
        .click()
      await expect.poll(async () => (await sent()).length).toBe(1)
      const [update] = await sent()
      assert.equal(update.name, 'updateStudyVisit:StudyVisit_PINE_1')
      assert.equal(update.data.description, 'Revised <note> & "check"')
      assert.equal(update.data.visit_class, 'SINGLE_VISIT')
      assert.equal(update.data.visit_name, undefined)
      await expect
        .poll(async () => (await notices()).map((n) => n.msg))
        .toContain(JA.StudyVisitForm.update_success)

      // Close edit mode in Japanese: the columns chosen before edit mode come back in Japanese.
      await page
        .getByRole('button', { name: JA.StudyVisitTable.close_edit_mode })
        .click()
      await expectHeaders(page, visitColumns(JA))
      await setLanguage('en')
      await expectHeaders(page, visitColumns(EN))
      await expect(
        page.getByRole('button', { name: EN._global.edit_in_table })
      ).toBeVisible()
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    "study visits: a visit's history and the visits history follow a language change",
    async () => {
      const context = await open('visits')
      await showTable(context.page)
      const { page, errors, setLanguage, reads, settled } = context
      await expect(rows(page)).toHaveCount(4)
      await settled()

      // One visit's history, opened in English.
      await setLanguage('en')
      await chooseAction(page, EN, EN._global.history)
      const dialog = history(page)
      await expect(dialog).toBeVisible()
      assert.equal((await reads()).at(-1), 'visitVersions')
      const opened = await settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          fill(m.StudyVisitTable.study_visit_history_title, {
            visitUid: VISITS[0].uid,
          })
        )
        assert.equal(
          await historyCell(dialog, m.StudyVisitForm.global_anchor_visit),
          m._global.no
        )
        assert.equal(
          await historyCell(dialog, m.StudyVisitForm.show_visit),
          m._global.yes
        )
        assert.equal(
          await historyCell(dialog, m.StudyVisitForm.visit_description),
          'Screening & "consent" <checks>'
        )
        await expect(
          dialog.getByRole('button', { name: m._global.close })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, opened)
      await dialog.getByRole('button', { name: EN._global.close }).click()
      await expect(dialog).toHaveCount(0)

      // The visits history from the table's history button, opened in Japanese: two versions of the first visit.
      await setLanguage('ja')
      await page
        .getByRole('button', { name: JA.NNTableTooltips.history, exact: true })
        .click()
      const all = history(page)
      await expect(all).toBeVisible()
      await expect(all.locator('tbody tr')).toHaveCount(2)
      const shown = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(all.locator('.dialog-title')).toHaveText(
          m.StudyVisitTable.global_history_title
        )
        assert.equal(
          await historyCell(all, m.StudyVisitForm.show_visit),
          m._global.yes
        )
        await expect(
          all
            .locator('tbody tr')
            .nth(1)
            .getByRole('cell', { name: m._global.no, exact: true })
        ).toHaveCount(2)
      }
      assert.equal((await reads()).length, shown)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study visits: an account that cannot write, a locked version and a study without visits',
    async () => {
      // The time line's buttons that change visits; the table's own are checked in each case below.
      const timelineChanges = (m) => [
        m.StudyVisitTable.add_visit,
        m.StudyVisitTable.duplicate,
        m._global.delete,
      ]
      // Read only: the add, duplicate, delete and edit buttons are disabled; the writing row actions are listed but
      // disabled.
      {
        const context = await open('readOnlyVisits')
        const { page, errors, setLanguage } = context
        await expect(page.locator('#visjs .visit-timeline')).toBeVisible()
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          await expectFrame(context, m, m.Sidebar.study.study_visits)
          for (const name of timelineChanges(m))
            await expect(
              page.getByRole('button', { name, exact: true })
            ).toBeDisabled()
        }
        await showTable(page, EN)
        await expect(rows(page)).toHaveCount(4)
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          await expectFrame(context, m, m.Sidebar.study.study_visits)
          await expect(
            page.getByRole('button', { name: m._global.edit_in_table, exact: true })
          ).toBeDisabled()
          await page
            .getByRole('button', { name: m._global.actions, exact: true })
            .first()
            .click()
          const items = page.locator('.v-overlay--active .v-list-item')
          await expect(items).toHaveCount(3)
          for (const label of [m._global.delete, m.StudyVisitTable.duplicate])
            await expect(items.filter({ hasText: exactly(label) })).toHaveClass(
              /v-list-item--disabled/
            )
          await expect(
            items.filter({ hasText: exactly(m._global.history) })
          ).not.toHaveClass(/v-list-item--disabled/)
          await overlayTimers(page)
          await page.keyboard.press('Escape')
          await expect(items).toHaveCount(0)
        }
        assert.deepEqual(errors, [])
        await page.close()
      }
      // A locked study version: no row actions and no changes.
      {
        const context = await open('lockedVisits')
        const { page, errors, setLanguage } = context
        await expect(page.locator('#visjs .visit-timeline')).toBeVisible()
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          for (const name of timelineChanges(m))
            await expect(
              page.getByRole('button', { name, exact: true })
            ).toBeDisabled()
        }
        await showTable(page, EN)
        await expect(rows(page)).toHaveCount(4)
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          await expectHeaders(page, visitColumns(m))
          await expect(
            page.getByRole('button', { name: m._global.actions })
          ).toHaveCount(0)
          await expect(
            page.getByRole('button', { name: m._global.edit_in_table, exact: true })
          ).toBeDisabled()
        }
        assert.deepEqual(errors, [])
        await page.close()
      }
      // No visits and no epochs: the time line and the table say so, and adding a visit asks for the epochs first.
      {
        const context = await open('emptyVisits')
        const { page, errors, setLanguage, reads, settled } = context
        const empty = page.locator('#visjs .v-empty-state')
        await expect(empty).toBeVisible()
        const before = await settled()
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          await expect(empty).toContainText(m.StudyVisitForm.no_visits_title)
          await expect(empty).toContainText(m.StudyVisitForm.no_visits_text)
          await expect(
            empty.getByRole('button', {
              name: m.StudyVisitTable.add_visit,
              exact: true,
            })
          ).toBeEnabled()
        }
        assert.equal((await reads()).length, before)
        await setLanguage('ja')
        await showTable(page)
        await expect(body(page)).toHaveText(JA.NNTable.no_data)
        await page
          .getByRole('button', { name: JA._global.edit_in_table, exact: true })
          .click()
        const tableBefore = await settled()
        for (const [language, m] of LANGUAGES) {
          await setLanguage(language)
          await expect(body(page)).toHaveText(m.NNTable.no_data)
          await page
            .getByRole('button', {
              name: m.StudyVisitTable.add_visit,
              exact: true,
            })
            .click()
          const confirm = page.locator('.v-overlay--active .v-card')
          await expect(confirm).toContainText(m.StudyVisitForm.create_epoch)
          await expect(
            confirm.getByRole('button', { name: m.StudyVisitForm.add_epoch })
          ).toBeVisible()
          await confirm.getByRole('button', { name: m._global.cancel }).click()
          await expect(page.locator('.v-overlay--active .v-card')).toHaveCount(
            0
          )
        }
        assert.equal((await reads()).length, tableBefore)
        assert.deepEqual(errors, [])
        await page.close()
      }
    }
  )

  await t.test(
    'design matrix: columns, cells as read, transition rules switch and history',
    async () => {
      const context = await open('matrix')
      const { page, errors, setLanguage, reads, settled } = context
      const armLink = page.getByRole('link', { name: ARM_NAME, exact: true })
      await expect(armLink).toBeVisible()
      await expect(rows(page)).toHaveCount(2)
      assert.equal(await armLink.locator('b').count(), 0)
      const before = await settled()
      const expectWords = async (m) => {
        await expectFrame(context, m, m.Sidebar.study.design_matrix)
        await expect(
          page.getByText(m.DesignMatrix.matrix_guide, { exact: true })
        ).toBeVisible()
        // The arm and branch columns, then one column per epoch named as read ("Basic" is not drawn).
        await expectHeaders(page, [
          m.DesignMatrix.study_arm,
          m.DesignMatrix.branches,
          'Screening',
          'Treatment <1>',
        ])
        await expect(header(table(page), 'Basic')).toHaveCount(0)
        const rules = page.getByRole('checkbox', {
          name: m.DesignMatrix.transition_rules,
        })
        await expect(rules).toBeChecked()
        await expect(rules).toHaveAttribute(
          'title',
          m.DesignMatrix.transition_rules_help
        )
        await expect(
          page.getByRole('button', { name: m._global.edit, exact: true })
        ).toBeEnabled()
        await expect(
          page.getByRole('button', { name: m.NNTableTooltips.history })
        ).toBeEnabled()
        await expect(
          table(page).getByRole('link', { name: BRANCH_NAME, exact: true })
        ).toBeVisible()
        // Each cell names its element by the short name as read.
        for (const name of ['DA', 'PR', 'DA'])
          await expect(
            table(page).getByRole('link', { name, exact: true }).first()
          ).toBeVisible()
      }
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectWords(m)
      }
      assert.equal((await reads()).length, before)

      // The design matrix history, opened in English.
      await page
        .getByRole('button', { name: EN.NNTableTooltips.history, exact: true })
        .click()
      const dialog = history(page)
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('tbody tr')).toHaveCount(1)
      const opened = await settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          m.DesignMatrix.history_title
        )
        for (const title of [
          m._global.uid,
          m.DesignMatrix.epoch,
          m.DesignMatrix.study_arm,
          m.DesignMatrix.branch,
          m.DesignMatrix.element,
          m.DesignMatrix.transition_rule,
        ])
          await expect(header(dialog, title), title).toHaveCount(1)
        assert.equal(
          await historyCell(dialog, m.DesignMatrix.element),
          ELEMENT_NAME
        )
        assert.equal(
          await historyCell(dialog, m.DesignMatrix.transition_rule),
          'After <consent>'
        )
      }
      assert.equal((await reads()).length, opened)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    "design matrix: edit mode and a cell's transition rule dialog keep typed text through a language change",
    async () => {
      const context = await open('matrix')
      const { page, errors, setLanguage, reads, sent, notices, settled } =
        context
      await expect(rows(page)).toHaveCount(2)
      await settled()
      await setLanguage('en')
      await page
        .getByRole('button', { name: EN._global.edit, exact: true })
        .click()
      const elements = (m) =>
        table(page).getByRole('combobox', {
          name: m.ElementDropdownList.element,
        })
      await expect(elements(EN)).toHaveCount(4)
      const rules = (m) =>
        table(page).getByRole('textbox', {
          name: m.ElementDropdownList.transition_rule,
          exact: true,
        })
      // The values of the rule boxes, in table order.
      const ruleValues = (m) =>
        expect.poll(() => rules(m).evaluateAll((boxes) => boxes.map((b) => b.value)))
      const before = await settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(elements(m)).toHaveCount(4)
        // Each cell with an element has its transition rule box (2.12.0 edits the rule in the cell): one with
        // the rule as read, two empty.
        await ruleValues(m).toEqual(['After <consent>', '', ''])
        await expect(
          page.getByRole('button', { name: m._global.save, exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('button', { name: m._global.cancel, exact: true })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, before)

      // The first cell without a rule: the rule typed there, with the focus, stays through a language change.
      const rule = (m) => rules(m).nth(1)
      await rule(EN).fill('After <run-in> & "check"')
      await rule(EN).focus()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(rule(m)).toHaveValue('After <run-in> & "check"')
        await ruleValues(m).toEqual([
          'After <consent>',
          'After <run-in> & "check"',
          '',
        ])
        // A rule holds at most 200 characters, as the server allows.
        await expect(rule(m)).toHaveAttribute('maxlength', '200')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'After <run-in> & "check"'
        )
      }
      await setLanguage('ja')
      assert.equal((await reads()).length, before)
      assert.deepEqual(await sent(), [])

      // Save: the changed cell is sent with the rule as typed, and the notice is worded in Japanese.
      await page
        .getByRole('button', { name: JA._global.save, exact: true })
        .click()
      await expect.poll(async () => (await sent()).length).toBe(1)
      const [batch] = await sent()
      assert.equal(batch.name, 'cellsBatchUpdate')
      assert.deepEqual(batch.data, [
        {
          method: 'PATCH',
          content: {
            study_element_uid: 'StudyElement_PINE_2',
            study_design_cell_uid: 'StudyDesignCell_PINE_2',
            transition_rule: 'After <run-in> & "check"',
          },
          study_arm_uid: 'StudyArm_PINE_2',
        },
      ])
      await expect
        .poll(async () => (await notices()).map((n) => n.msg))
        .toContain(JA.DesignMatrix.matrix_updated)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'design matrix: an account that cannot write cannot edit',
    async () => {
      const context = await open('readOnlyMatrix')
      const { page, errors, setLanguage } = context
      await expect(rows(page)).toHaveCount(2)
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.design_matrix)
        await expect(
          page.getByRole('button', { name: m._global.edit, exact: true })
        ).toBeDisabled()
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'disease milestones: columns, values as read, reorder mode, delete confirmation and histories',
    async () => {
      const context = await open('milestones')
      const { page, errors, setLanguage, reads, sent, settled } = context
      await expect(rows(page)).toHaveCount(2)
      const before = await settled()
      const columns = (m) => [
        '#',
        m.DiseaseMilestone.disease_milestone_type,
        m._global.definition,
        m.DiseaseMilestone.repetition_indicator,
        m._global.modified,
        m._global.modified_by,
      ]
      const expectWords = async (m) => {
        await expectFrame(context, m, m.Sidebar.study.disease_milestones)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.DiseaseMilestoneForm.add_title,
            exact: true,
          })
        ).toBeEnabled()
        await expect(
          page.getByRole('checkbox', { name: m.NNTable.reorder_content })
        ).toBeEnabled()
        const cells = await cellTexts(rows(page).first())
        for (const value of [
          MILESTONE_TYPE,
          'First <b>symptom</b> & "sign"',
          m._global.yes,
          AUTHOR,
        ])
          assert.ok(cells.includes(value), value)
        assert.ok((await cellTexts(rows(page).nth(1))).includes(m._global.no))
      }
      await expectWords(JA)
      assert.equal(
        await rows(page).first().locator('b').count(),
        0,
        'the definition is escaped once'
      )
      await expectActions(page, JA, [
        JA._global.edit,
        JA._global.delete,
        JA._global.history,
      ])
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectWords(m)
      }
      assert.equal((await reads()).length, before)

      // Reorder mode: the rows are drawn for dragging from the same data, and reword.
      await page
        .getByRole('checkbox', { name: EN.NNTable.reorder_content })
        .check()
      const sortBody = table(page).locator('tbody:not(.v-data-table__tbody)')
      await expect(sortBody.locator('tr')).toHaveCount(2)
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(
          page.getByRole('checkbox', { name: m.NNTable.reorder_content })
        ).toBeChecked()
        await expect(
          sortBody
            .locator('tr')
            .first()
            .getByRole('cell', { name: m._global.yes, exact: true })
        ).toBeVisible()
        await expect(
          sortBody.getByRole('cell', { name: MILESTONE_TYPE, exact: true })
        ).toBeVisible()
      }
      await page
        .getByRole('checkbox', { name: EN.NNTable.reorder_content })
        .uncheck()
      assert.equal((await reads()).length, before)

      // Delete asks first, naming the milestone as read; cancelling sends nothing.
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        await chooseAction(page, m, m._global.delete)
        const confirm = page.locator('.v-overlay--active .v-card')
        await expect(confirm).toContainText(
          fill(m.DiseaseMilestoneTable.confirm_delete, { name: MILESTONE_TYPE })
        )
        await confirm.getByRole('button', { name: m._global.cancel }).click()
        await expect(page.locator('.v-overlay--active .v-card')).toHaveCount(0)
      }
      assert.deepEqual(await sent(), [])

      // One milestone's history, opened in Japanese.
      await setLanguage('ja')
      await chooseAction(page, JA, JA._global.history)
      const dialog = history(page)
      await expect(dialog).toBeVisible()
      const opened = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          fill(m.DiseaseMilestoneTable.item_history_title, {
            uid: MILESTONES[0].uid,
          })
        )
        assert.equal(
          await historyCell(dialog, m.DiseaseMilestone.repetition_indicator),
          m._global.yes
        )
        assert.equal(
          await historyCell(dialog, m.DiseaseMilestone.disease_milestone_type),
          MILESTONE_TYPE
        )
      }
      assert.equal((await reads()).length, opened)
      await dialog.getByRole('button', { name: EN._global.close }).click()
      await expect(dialog).toHaveCount(0)

      // The milestones history from the table's history button, opened in English.
      await page
        .getByRole('button', { name: EN.NNTableTooltips.history, exact: true })
        .click()
      const all = history(page)
      await expect(all.locator('tbody tr')).toHaveCount(2)
      const shown = await settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expect(all.locator('.dialog-title')).toHaveText(
          m.DiseaseMilestoneTable.global_history_title
        )
        assert.equal(
          await historyCell(all, m.DiseaseMilestone.repetition_indicator),
          m._global.yes
        )
        await expect(
          all
            .locator('tbody tr')
            .nth(1)
            .getByRole('cell', { name: m._global.no, exact: true })
        ).toHaveCount(1)
      }
      assert.equal((await reads()).length, shown)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('disease milestones: a study without milestones', async () => {
    const context = await open('emptyMilestones')
    const { page, errors, setLanguage, reads, settled } = context
    await expect(body(page)).toHaveText(JA.NNTable.no_data)
    const before = await settled()
    for (const [language, m] of LANGUAGES) {
      await setLanguage(language)
      await expectFrame(context, m, m.Sidebar.study.disease_milestones)
      await expect(body(page)).toHaveText(m.NNTable.no_data)
      await expect(
        page.getByRole('button', {
          name: m.DiseaseMilestoneForm.add_title,
          exact: true,
        })
      ).toBeEnabled()
    }
    assert.equal((await reads()).length, before)
    assert.deepEqual(errors, [])
    await page.close()
  })
})

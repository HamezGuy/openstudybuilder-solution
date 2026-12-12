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

// PLAN-42: the study pages whose labels were looked up once or joined from fragments: the study structure overview
// pages the structure tables and the study activities list link to (arm, branch arm, cohort, element, epoch, visit
// and study activity), the SDTM study design datasets page with its six dataset tables, and the data standard
// versions page (the sponsor CT package list with its dialog, delete prompt and histories, and the dictionary and
// data exchange panels). Rendered as the router opens them from the shipped English and Japanese catalogs, with a
// synthetic PS-PINE-204 study and typed doubles of the APIs and stores they use. Every value read from the server is
// drawn as read and escaped once (the fixtures carry markup-like text). A language change rewords what is on screen
// from what was already read: no new read, nothing sent, and typed text, choices, the open tab and open dialogs
// stay. The pages send what they sent before.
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
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
// Markup-like text in the fixtures: none of these may become an element.
const TAGS = ['pine', 'oak', 'fir']

// The study structure records as the server gives them.
const ARM_TYPE = {
  term_uid: 'CTTerm_INV',
  term_name: 'Investigational Arm <oak>',
}
const ARM = {
  arm_uid: 'StudyArm_1',
  order: 1,
  name: 'Pinetide 10 mg <pine>',
  short_name: 'PINE-10',
  arm_colour: '#2e7d32',
  arm_type: ARM_TYPE,
  randomization_group: 'RG-A',
  code: 'A1',
  number_of_subjects: 120,
  description: 'Pinetide once daily <fir>',
  data_origin_type_uid: 'CTTerm_ORIGIN_1',
  data_origin_description: null,
  arm_connected_branch_arms: [
    {
      branch_arm_uid: 'StudyBranchArm_1',
      order: 1,
      name: 'Low dose <oak>',
      short_name: 'LOW',
      randomization_group: 'RG-A1',
      code: 'B1',
      description: 'Branch of the pinetide arm <fir>',
    },
  ],
}
const BRANCH = {
  branch_arm_uid: 'StudyBranchArm_1',
  name: 'Low dose <oak>',
  short_name: 'LOW',
  colour_code: '#1565c0',
  arm_root: { arm_uid: 'StudyArm_1', name: 'Pinetide 10 mg <pine>' },
  randomization_group: 'RG-A1',
  code: 'B1',
  number_of_subjects: 60,
  description: 'Branch of the pinetide arm <fir>',
}
const COHORT = {
  cohort_uid: 'StudyCohort_1',
  name: 'Cohort A <pine>',
  short_name: 'COH-A',
  code: 'C1',
  colour_code: '#6a1b9a',
  number_of_subjects: 40,
  description: 'First cohort <oak>',
  arm_roots: [
    {
      arm_uid: 'StudyArm_1',
      order: 1,
      arm_type: ARM_TYPE,
      name: 'Pinetide 10 mg <pine>',
      short_name: 'PINE-10',
      randomization_group: 'RG-A',
      code: 'A1',
      description: 'Pinetide once daily <fir>',
    },
  ],
  branch_arm_roots: [
    {
      branch_arm_uid: 'StudyBranchArm_1',
      order: 1,
      arm_root: { arm_uid: 'StudyArm_1', name: 'Pinetide 10 mg <pine>' },
      name: 'Low dose <oak>',
      short_name: 'LOW',
      randomization_group: 'RG-A1',
      code: 'B1',
      description: 'Branch <fir>',
    },
  ],
}
const ELEMENT = {
  element_uid: 'StudyElement_1',
  name: 'Run-in <pine>',
  short_name: 'RUN',
  element_colour: '#ef6c00',
  element_type: {
    term_uid: 'CTTerm_ET1',
    sponsor_preferred_name: 'Treatment <oak>',
  },
  element_subtype: {
    term_uid: 'CTTerm_EST1',
    sponsor_preferred_name: 'Run-in',
  },
  planned_duration: {
    duration_value: 14,
    duration_unit_code: { name: 'days' },
  },
  start_rule: 'Day 1 <fir>',
  end_rule: 'Day 14',
  description: 'Single-blind run-in',
}
const EPOCH = {
  uid: 'StudyEpoch_1',
  epoch_name: 'Screening <pine>',
  color_hash: '#90a4ae',
  epoch_type_name: 'Pre Treatment <oak>',
  epoch_subtype_name: 'Screening',
  start_rule: 'Informed consent <fir>',
  end_rule: 'Randomisation',
  study_visit_count: 2,
  description: 'Screening epoch',
}
const VISIT_TIMED = {
  uid: 'StudyVisit_1',
  visit_name: 'Visit 1 <pine>',
  visit_class: 'SINGLE_VISIT',
  study_epoch_uid: 'StudyEpoch_1',
  visit_short_name: 'V1',
  visit_type_name: 'Screening <oak>',
  visit_contact_mode: { sponsor_preferred_name: 'On Site Visit' },
  visit_contact_mode_name: 'On Site Visit',
  is_global_anchor_visit: false,
  time_reference_name: 'Global anchor visit',
  visit_sublabel_reference: 'StudyVisit_0',
  time_value: -14,
  time_unit_name: 'days',
  study_day_label: 'Day -14',
  study_week_label: 'Week -2',
  min_visit_window_value: -3,
  max_visit_window_value: 3,
  visit_window_unit_name: 'days',
  description: 'Screening visit <fir>',
  epoch_allocation_name: 'Previous Visit',
  start_rule: 'Consent',
  end_rule: 'Eligibility',
  note: 'Fasting',
  show_visit: true,
  timing_mode: 'TIMED',
}
// A manually dated visit whose date is recorded when it happens.
const VISIT_MANUAL = {
  uid: 'StudyVisit_2',
  visit_name: 'Flare visit <oak>',
  visit_class: 'MANUALLY_DEFINED_VISIT',
  study_epoch_uid: 'StudyEpoch_1',
  visit_short_name: 'FL',
  visit_type_name: 'Unscheduled',
  visit_contact_mode: null,
  visit_contact_mode_name: null,
  is_global_anchor_visit: false,
  time_reference_name: null,
  visit_sublabel_reference: null,
  time_value: null,
  time_unit_name: null,
  study_day_label: null,
  study_week_label: null,
  min_visit_window_value: null,
  max_visit_window_value: null,
  visit_window_unit_name: null,
  description: null,
  epoch_allocation_name: null,
  start_rule: null,
  end_rule: null,
  note: null,
  show_visit: false,
  timing_mode: 'UNTIMED',
  untimed_timing: { kind: 'manual_date', repeating: false },
}
// An unscheduled visit: no epoch and no timing.
const VISIT_UNSCHEDULED = {
  ...VISIT_MANUAL,
  uid: 'StudyVisit_3',
  visit_name: 'Unscheduled <fir>',
  visit_class: 'UNSCHEDULED_VISIT',
  study_epoch_uid: null,
  visit_short_name: 'UNS',
  visit_contact_mode_name: 'On Site Visit',
  show_visit: true,
  timing_mode: 'TIMED',
  untimed_timing: null,
}
const ACTIVITY = {
  study_activity_uid: 'StudyActivity_1',
  activity: {
    uid: 'Activity_1',
    name: 'Glucose <pine>',
    is_data_collected: true,
    activity_groupings: [
      {
        activity_group_name: 'Laboratory <oak>',
        activity_subgroup_name: 'Chemistry',
        activity_subgroup_uid: 'ActivitySubGroup_1',
      },
      {
        activity_group_name: 'Vital signs',
        activity_subgroup_name: 'Metabolic <fir>',
        activity_subgroup_uid: 'ActivitySubGroup_2',
      },
    ],
  },
  study_soa_group: { soa_group_term_name: 'SAFETY <oak>' },
  study_activity_group: { activity_group_name: 'Laboratory <oak>' },
  study_activity_subgroup: { activity_subgroup_name: 'Chemistry' },
}

// The SDTM trial design datasets as the listings give them, keyed by the dataset code.
const SDTM = {
  TA: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TA',
      ARMCD: 'A1',
      ARM: 'Pinetide <pine>',
      TAETORD: 1,
      ETCD: 'SCRN',
      ELEMENT: 'Screening',
      TABRANCH: null,
      TATRANS: null,
      EPOCH: 'SCREENING',
    },
    // An element without an SDTM code: its source code as read and a link to review it.
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TA',
      ARMCD: 'A1',
      ARM: 'Pinetide <pine>',
      TAETORD: 2,
      ETCD: null,
      SOURCE_ELEMENT_CODE: 'TRT X <fir>',
      ELEMENT: 'Treatment <oak>',
      TABRANCH: 'Randomized to pinetide',
      TATRANS: null,
      EPOCH: 'TREATMENT',
    },
  ],
  TE: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TE',
      ETCD: 'SCRN',
      ELEMENT: 'Screening <oak>',
      TESTRL: 'Informed consent',
      TEENRL: '14 days after start',
      TEDUR: 'P14D',
    },
  ],
  TV: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TV',
      VISITNUM: 100,
      VISIT: 'Visit 1 <pine>',
      VISITDY: -14,
      ARMCD: null,
      ARM: null,
      TVSTRL: 'Day -14',
      TVENRL: null,
    },
  ],
  TI: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TI',
      IETESTCD: 'INCL01',
      IETEST: 'Adults aged 18 or over <oak>',
      IECAT: 'INCLUSION',
      IESCAT: null,
      TIRL: null,
      TIVERS: '1',
    },
  ],
  TDM: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TDM',
      MIDSTYPE: 'HYPOGLYCEMIA <fir>',
      TMDEF: 'Glucose below 3.0 mmol/L',
      TMRPT: 'Y',
    },
  ],
  TS: [
    {
      STUDYID: STUDY_ID,
      DOMAIN: 'TS',
      TSSEQ: 1,
      TSGRPID: null,
      TSPARMCD: 'ACTSUB',
      TSPARM: 'Actual Number of Subjects',
      TSVAL: '120 <pine>',
      TSVALNF: null,
      TSVALCD: null,
      TSVCDREF: null,
      TSVCDVER: null,
    },
  ],
}

// The study's sponsor CT package selections, the catalogues and the packages the dialog offers.
const VERSIONS = [
  {
    uid: 'StudyStandardVersion_1',
    ct_package: {
      uid: 'CTPackage_S1',
      catalogue_name: 'SDTM CT',
      extends_package: 'SDTM CT 2026-09-26',
      name: 'Sponsor SDTM CT 2026-10-01 <pine>',
    },
    description: 'Main package <oak>',
    automatically_created: false,
    start_date: '2026-12-01T10:00:00Z',
    author_username: 'pine.dm@example.com',
  },
  {
    uid: 'StudyStandardVersion_2',
    ct_package: {
      uid: 'CTPackage_S9',
      catalogue_name: 'ADaM CT <fir>',
      extends_package: 'ADaM CT 2026-06-27',
      name: 'Sponsor ADaM CT 2026-07-01',
    },
    description: null,
    automatically_created: true,
    start_date: '2026-11-03T12:00:00Z',
    author_username: 'pine.lead@example.com',
  },
]
const CATALOGUES = [{ name: 'SDTM CT' }, { name: 'ADaM CT <fir>' }]
const CDISC_PACKAGES = [
  { uid: 'CTPackage_C1', name: 'SDTM CT 2026-09-26' },
  { uid: 'CTPackage_C2', name: 'SDTM CT 2026-12-19 <oak>' },
]
const SPONSOR_PACKAGES = [
  { uid: 'CTPackage_S1', name: 'Sponsor SDTM CT 2026-10-01 <pine>' },
  { uid: 'CTPackage_S2', name: 'Sponsor SDTM CT 2026-11-01' },
]
const AUDIT = [
  {
    ...VERSIONS[0],
    change_type: 'Create <oak>',
    start_date: '2026-12-01T10:00:00Z',
  },
]
const POPULATION = {
  current_metadata: {
    study_population: {
      therapeutic_area_codes: [
        { term_uid: 'DictionaryTerm_TA1', name: 'Endocrinology <pine>' },
      ],
      disease_condition_or_indication_codes: [
        { term_uid: 'DictionaryTerm_D1', name: 'Type 2 diabetes <oak>' },
        { term_uid: 'DictionaryTerm_D2', name: 'Obesity' },
      ],
      diagnosis_group_codes: [],
    },
  },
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const study = (path, name) => ({ path: '/studies/:study_id/' + path, name, component: page })
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/library/activities/activities/:id/overview', name: 'ActivityOverview', component: page },
      { path: '/library/terms/:term_id', name: 'CodelistTermDetail', component: page },
      study('study_structure/:tab?', 'StudyStructure'),
      study('study_structure/arms/:id/overview', 'StudyArmOverview'),
      study('study_structure/branches/:id/overview', 'StudyBranchArmOverview'),
      study('study_structure/cohorts/:id/overview', 'StudyCohortOverview'),
      study('study_structure/epochs/:id/overview', 'StudyEpochOverview'),
      study('study_structure/elements/:id/overview', 'StudyElementOverview'),
      study('study_structure/visits/:id/overview', 'StudyVisitOverview'),
      study('activities/list/:id/overview', 'StudyActivityOverview'),
      study('activities/:tab?', 'StudyActivities'),
      study('sdtm_study_design_datasets/:tab?', 'SdtmStudyDesignDatasets'),
      study('data_standard_versions/:tab?', 'StudyDataStandardVersions'),
      study('analysis_study_metadata_new/:tab?', 'AnalysisStudyMetadataNew'),
      study('usdm', 'Usdm'),
    ] })
    window.fixture.router = router
    // The stores live before a page is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, path) {
      const app = createApp({ render: () => h(components.VApp, null,
        () => h(Suspense, null, () => h(component))) })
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
  const at = (path) => `/studies/${STUDY_UID}/${path}`
  const show = (file, path) => `
    import { mount } from '/prelude.js'
    import Page from '@/${file}.vue'
    await mount(Page, ${JSON.stringify(at(path))})`
  const overview = (name, path) =>
    show(`components/studies/overviews/${name}`, path)
  // Page name: [module, flags]. refuse: the server refuses the page's read. refuseVersions, refusePopulation,
  // refuseAdam, refuseSdtm: that read is refused; bare: the refusal carries no message. noTerms: the study has no
  // population dictionary terms.
  const pages = {}
  const overviews = {
    arm: ['StudyArmOverview', 'study_structure/arms/StudyArm_1/overview'],
    branch: [
      'StudyBranchArmOverview',
      'study_structure/branches/StudyBranchArm_1/overview',
    ],
    cohort: [
      'StudyCohortOverview',
      'study_structure/cohorts/StudyCohort_1/overview',
    ],
    element: [
      'StudyElementOverview',
      'study_structure/elements/StudyElement_1/overview',
    ],
    epoch: [
      'StudyEpochOverview',
      'study_structure/epochs/StudyEpoch_1/overview',
    ],
    visit: [
      'StudyVisitOverview',
      'study_structure/visits/StudyVisit_1/overview',
    ],
    visitManual: [
      'StudyVisitOverview',
      'study_structure/visits/StudyVisit_2/overview',
    ],
    visitUnscheduled: [
      'StudyVisitOverview',
      'study_structure/visits/StudyVisit_3/overview',
    ],
    activity: [
      'StudyActivityOverview',
      'activities/list/StudyActivity_1/overview',
    ],
  }
  for (const [name, [file, path]] of Object.entries(overviews)) {
    pages[name] = [overview(file, path), {}]
    pages[name + 'Refused'] = [overview(file, path), { refuse: true }]
  }
  const sdtm = (tab) =>
    show(
      'views/studies/SdtmStudyDesignDatasets',
      `sdtm_study_design_datasets/${tab}`
    )
  pages.sdtm = [sdtm('tab-0'), {}]
  pages.sdtmRefused = [sdtm('tab-2'), { refuseSdtm: true }]
  const standards = (tab) =>
    show(
      'views/studies/StudyDataStandardVersions',
      `data_standard_versions/${tab}`
    )
  pages.standards = [standards('controlled_terminology'), {}]
  pages.standardsRefused = [
    standards('controlled_terminology'),
    { refuseVersions: true },
  ]
  pages.dictionaries = [standards('dictionaries'), {}]
  pages.dictionariesEmpty = [standards('dictionaries'), { noTerms: true }]
  pages.dictionariesRefused = [
    standards('dictionaries'),
    { refusePopulation: true },
  ]
  pages.dictionariesBare = [
    standards('dictionaries'),
    { refusePopulation: true, bare: true },
  ]
  pages.exchange = [standards('data_exchange'), {}]
  pages.exchangeRefused = [standards('data_exchange'), { refuseAdam: true }]
  pages.exchangeBare = [
    standards('data_exchange'),
    { refuseAdam: true, bare: true },
  ]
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
      error.response = { status: 403,
        data: flags().bare ? {} : { message: 'Refused for PS-PINE-204 <oak>' } }
      return Promise.reject(error)
    }
    const write = (name, data, response = data) => {
      window.fixture.writes.push(copy({ name, data: data ?? null }))
      return Promise.resolve({ data: response === undefined ? null : copy(response) })
    }
    // A call this check did not expect is recorded, so the test sees it.
    const strict = (api) => new Proxy(api, { get: (target, name) => target[name] ??
      ((...args) => read('unexpected:' + String(name), {})) })`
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
    '@/api/arms': `${io}
      const get = (name, data) => flags().refuse ? refuse(name) : read(name, data)
      export default strict({
        getStudyArm: (uid, id) => get('arm:' + id, ${JSON.stringify(ARM)}),
        getStudyBranchArm: (uid, id) => get('branch:' + id, ${JSON.stringify(BRANCH)}),
        getStudyCohort: (uid, id) => get('cohort:' + id, ${JSON.stringify(COHORT)}),
        getStudyElement: (uid, id) => get('element:' + id, ${JSON.stringify(ELEMENT)}),
      })`,
    '@/api/studyEpochs': `${io}
      const visits = ${JSON.stringify([VISIT_TIMED, VISIT_MANUAL, VISIT_UNSCHEDULED])}
      const get = (name, data) => flags().refuse ? refuse(name) : read(name, data)
      export default strict({
        getStudyEpoch: (uid, id) => get('epoch:' + id, ${JSON.stringify(EPOCH)}),
        getStudyVisit: (uid, id) => get('visit:' + id, visits.find((v) => v.uid === id)),
      })`,
    '@/api/study': `${io}
      let versions = ${JSON.stringify(VERSIONS)}
      export default strict({
        getStudyActivity: (uid, id) => flags().refuse ? refuse('activity:' + id)
          : read('activity:' + id, ${JSON.stringify(ACTIVITY)}),
        getStudyStandardVersions: (uid) => flags().refuseVersions ? refuse('versions:' + uid)
          : read('versions:' + uid, versions),
        getStudyStandardVersionsAuditTrail: (uid) => read('versionsAudit:' + uid,
          ${JSON.stringify(AUDIT)}),
        getStudyStandardVersionAuditTrail: (uid, id) => read('versionAudit:' + id,
          ${JSON.stringify(AUDIT)}),
        deleteStudyStandardVersion: (uid, id) => {
          versions = versions.filter((v) => v.uid !== id)
          return write('deleteVersion:' + id, null, {})
        },
        createStudyStandardVersions: (uid, data) => write('createVersion:' + uid, data, {}),
        updateStudyStandardVersion: (uid, id, data) => write('updateVersion:' + id, data, {}),
        getStudyPopulationMetadata: (uid) => flags().refusePopulation ? refuse('population:' + uid)
          : read('population:' + uid, flags().noTerms
            ? { current_metadata: { study_population: {} } } : ${JSON.stringify(POPULATION)}),
        getDdfUsdmJson: (uid, version) => read('usdm:' + uid, { usdmVersion: '3.0.0 <pine>' }),
      })`,
    '@/api/listings': `${io}
      const sdtm = ${JSON.stringify(SDTM)}
      export default strict({
        getAllSdtm: (uid, params, type) => {
          // The data exchange panel counts the trial arm records with a one-row page.
          if (params.page_size === 1) return read('sdtmCount:' + type, { items: [], total: sdtm[type].length })
          return flags().refuseSdtm ? refuse('sdtm:' + type)
            : read('sdtm:' + type, { items: sdtm[type], total: sdtm[type].length })
        },
        getAllAdam: (uid, type) => flags().refuseAdam ? refuse('adam:' + type)
          : read('adam:' + type, { items: [], total: 7 }),
      })`,
    '@/api/controlledTerminology': `${io}
      export default strict({
        getCatalogues: () => read('catalogues', ${JSON.stringify(CATALOGUES)}),
        getPackages: (params) => read('packages:' + params.catalogue_name,
          ${JSON.stringify(CDISC_PACKAGES)}),
        getSponsorPackages: (name) => read('sponsorPackages:' + name,
          ${JSON.stringify(SPONSOR_PACKAGES)}),
        createSponsorPackage: (data) => write('createSponsorPackage', data,
          { uid: 'CTPackage_S3', name: 'Sponsor package' }),
      })`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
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
        selectedStudy: ${JSON.stringify(STUDY)},
        selectedStudyVersion: null,
        studyUid: '${STUDY_UID}',
        studyId: '${STUDY_ID}',
      }))`,
  }
  const cacheDir = await mkdtemp(
    join(tmpdir(), 'osb-study-overviews-standards-test-')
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
        name: 'study-overviews-standards-fixture',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          // The sponsor CT package list imports '@/api/study.js': the same double as '@/api/study'.
          const bare = id.replace(/\.js$/, '')
          if (id.startsWith('@/') && Object.hasOwn(doubles, bare))
            return '\0fixture:' + bare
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
                `<div id="app"></div><script>window.flags = ${JSON.stringify(flags)}</script>` +
                  `<script type="module" src="/${name}.js"></script>`
              )
            })
        },
      },
      {
        name: 'study-overviews-standards-pages',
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
      setFlag: (flag, value) =>
        page.evaluate(
          ([f, v]) => {
            window.fixture.flags[f] = v
          },
          [flag, value]
        ),
      reads,
      settled,
      writes: () => state('writes'),
      notices: () => state('notices'),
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
// The header titles of a table as the reader sees them.
const headers = (table) =>
  table.evaluate((root) =>
    [...root.querySelectorAll('thead th')].map((th) =>
      th.innerText.replace(/\s+/g, ' ').trim()
    )
  )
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
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
// Escape reaches a menu once its opening timers have run.
async function closeMenu(page) {
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}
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
      .map((element) => element.innerText.trim())
      .join(' | ')
  )
// The page title as the reader sees it (the colour chip and the close button carry no text).
const title = (page) =>
  page
    .locator('.page-title')
    .first()
    .evaluate((el) => el.innerText.replace(/\s+/g, ' ').trim())
// Each row of an overview card as [label, value]; a value that is a table reads '<table>'.
const pairs = (page) =>
  page
    .locator('.v-card-text')
    .first()
    .evaluate((root) =>
      [...root.children]
        .filter((row) => row.classList.contains('v-row'))
        .map((row) =>
          [...row.children].map((cell) =>
            cell.querySelector('table')
              ? '<table>'
              : cell.innerText.replace(/\s+/g, ' ').trim()
          )
        )
    )
const tables = (page) => page.locator('.v-card-text table')

// The overview pages: the title once read, the rows and the tables in the reader's language, values as read.
const OVERVIEWS = [
  {
    name: 'arm',
    read: ['arm:StudyArm_1'],
    close: '/study_structure/arms',
    bare: (m) => m.StudyArmsForm.study_arm,
    title: (m) => fill(m.StudyArmsForm.study_arm_named, { name: ARM.name }),
    pairs: (m) => [
      [m.StudyArmsForm.arm_short_name, 'PINE-10'],
      [m.StudyArmsForm.arm_type, ARM_TYPE.term_name],
      [m.StudyArmsForm.randomisation_group, 'RG-A'],
      [m.StudyArmsForm.arm_code, 'A1'],
      [m.StudyArmsForm.planned_number, '120'],
      [m.StudyArmsForm.description, ARM.description],
      [m.StudyArmsForm.data_origin_type, 'CTTerm_ORIGIN_1'],
      [m.StudyArmsForm.data_origin_description, m.StudyArmsForm.origin_unknown],
      [m.StudyArmsForm.connected_branches, '<table>'],
    ],
    tables: (m) => [
      [
        [
          '#',
          m.StudyBranchArms.name,
          m.StudyBranchArms.short_name,
          m.StudyBranchArms.randomisation_group,
          m.StudyBranchArms.code,
          m.StudyBranchArms.description,
        ],
        [
          [
            '1',
            'Low dose <oak>',
            'LOW',
            'RG-A1',
            'B1',
            'Branch of the pinetide arm <fir>',
          ],
        ],
      ],
    ],
  },
  {
    name: 'branch',
    read: ['branch:StudyBranchArm_1'],
    close: '/study_structure',
    bare: (m) => m.StudyBranchArms.study_branch_arm,
    title: (m) =>
      fill(m.StudyBranchArms.study_branch_arm_named, { name: BRANCH.name }),
    pairs: (m) => [
      [m.StudyBranchArms.short_name, 'LOW'],
      [m.StudyBranchArms.arm_name, 'Pinetide 10 mg <pine>'],
      [m.StudyBranchArms.randomisation_group, 'RG-A1'],
      [m.StudyBranchArms.code, 'B1'],
      [m.StudyBranchArms.number_of_subjects, '60'],
      [m.StudyBranchArms.description, BRANCH.description],
    ],
    tables: () => [],
  },
  {
    name: 'cohort',
    read: ['cohort:StudyCohort_1'],
    close: '/study_structure/cohorts',
    bare: (m) => m.StudyCohorts.study_cohort,
    title: (m) =>
      fill(m.StudyCohorts.study_cohort_named, { name: COHORT.name }),
    pairs: (m) => [
      [m.StudyCohorts.cohort_short_name, 'COH-A'],
      [m.StudyCohorts.cohort_code, 'C1'],
      [m.StudyCohorts.number_of_subjects, '40'],
      [m.StudyCohorts.description, COHORT.description],
      [m.StudyCohorts.connected_arms, '<table>'],
      [m.StudyCohorts.connected_branches, '<table>'],
    ],
    tables: (m) => [
      [
        [
          '#',
          m.StudyArmsTable.type,
          m.StudyArmsTable.name,
          m.StudyArmsTable.short_name,
          m.StudyArmsTable.randomisation_group,
          m.StudyArmsTable.code,
          m.StudyArmsTable.description,
        ],
        [
          [
            '1',
            ARM_TYPE.term_name,
            'Pinetide 10 mg <pine>',
            'PINE-10',
            'RG-A',
            'A1',
            'Pinetide once daily <fir>',
          ],
        ],
      ],
      [
        [
          '#',
          m.StudyBranchArms.arm_name,
          m.StudyBranchArms.name,
          m.StudyBranchArms.short_name,
          m.StudyBranchArms.randomisation_group,
          m.StudyBranchArms.code,
          m.StudyBranchArms.description,
        ],
        [
          [
            '1',
            'Pinetide 10 mg <pine>',
            'Low dose <oak>',
            'LOW',
            'RG-A1',
            'B1',
            'Branch <fir>',
          ],
        ],
      ],
    ],
  },
  {
    name: 'element',
    read: ['element:StudyElement_1'],
    close: '/study_structure/elements',
    bare: (m) => m.StudyElements.study_element,
    title: (m) =>
      fill(m.StudyElements.study_element_named, { name: ELEMENT.name }),
    pairs: (m) => [
      [m.StudyElements.el_short_name, 'RUN'],
      [m.StudyElements.el_type, 'Treatment <oak>'],
      [m.StudyElements.el_sub_type, 'Run-in'],
      [m.StudyElements.planned_duration, '14 days'],
      [m.StudyElements.el_start_rule, 'Day 1 <fir>'],
      [m.StudyElements.el_end_rule, 'Day 14'],
      [m.StudyElements.description, 'Single-blind run-in'],
    ],
    tables: () => [],
  },
  {
    name: 'epoch',
    read: ['epoch:StudyEpoch_1'],
    close: '/study_structure/epochs',
    bare: (m) => m.StudyEpochForm.epoch,
    title: (m) =>
      fill(m.StudyEpochForm.epoch_named, { name: EPOCH.epoch_name }),
    pairs: (m) => [
      [m.StudyEpochForm.epoch_type, 'Pre Treatment <oak>'],
      [m.StudyEpochForm.epoch_subtype, 'Screening'],
      [m.StudyEpochForm.start_rule, 'Informed consent <fir>'],
      [m.StudyEpochForm.stop_rule, 'Randomisation'],
      [m.StudyEpochForm.visit_count, '2'],
      [m.StudyEpochForm.description, 'Screening epoch'],
    ],
    tables: () => [],
  },
  {
    name: 'visit',
    read: ['visit:StudyVisit_1', 'epoch:StudyEpoch_1'],
    close: '/study_structure/visits',
    bare: (m) => m.StudyVisitForm.study_visit,
    title: (m) =>
      fill(m.StudyVisitForm.study_visit_named, {
        name: VISIT_TIMED.visit_name,
      }),
    pairs: (m) => [
      [m.StudyVisitForm.vtype_step_label, m.StudyVisitForm.scheduled_visit],
      [m.StudyVisitForm.period, EPOCH.epoch_name],
      [m.StudyVisitForm.visit_short_name, 'V1'],
      [m.StudyVisitForm.visit_type, 'Screening <oak>'],
      [m.StudyVisitForm.contact_mode, 'On Site Visit'],
      [m.StudyVisitForm.anchor_visit, m._global.no],
      [m.StudyVisitForm.time_reference, 'Global anchor visit'],
      [m.StudyVisitForm.time_reference, 'StudyVisit_0'],
      [m.StudyVisitForm.time_dist, '-14 days'],
      [m.StudyVisitForm.study_day_label, 'Day -14'],
      [m.StudyVisitForm.study_week_label, 'Week -2'],
      [m.StudyVisitForm.visit_window, '-3 / 3 days'],
      [m.StudyVisitForm.visit_description, 'Screening visit <fir>'],
      [m.StudyVisitForm.epoch_allocation, 'Previous Visit'],
      [m.StudyVisitForm.visit_start_rule, 'Consent'],
      [m.StudyVisitForm.visit_stop_rule, 'Eligibility'],
      [m.StudyVisitForm.visit_notes, 'Fasting'],
      [m.StudyVisitForm.show_visit, m._global.yes],
    ],
    tables: () => [],
  },
  {
    name: 'visitManual',
    read: ['visit:StudyVisit_2', 'epoch:StudyEpoch_1'],
    close: '/study_structure/visits',
    bare: (m) => m.StudyVisitForm.study_visit,
    title: (m) =>
      fill(m.StudyVisitForm.study_visit_named, {
        name: VISIT_MANUAL.visit_name,
      }),
    pairs: (m) => [
      // HEAD drew the raw class code (MANUALLY_DEFINED_VISIT) here.
      [
        m.StudyVisitForm.vtype_step_label,
        m.StudyVisitForm.manually_defined_visit,
      ],
      [m.StudyVisitForm.period, EPOCH.epoch_name],
      [m.StudyVisitForm.visit_short_name, 'FL'],
      [m.StudyVisitForm.visit_type, 'Unscheduled'],
      [
        m.StudyVisitForm.contact_mode,
        m.StudyVisitForm.untimed_contact_unspecified,
      ],
      [m.StudyVisitForm.anchor_visit, m._global.no],
      [m.StudyVisitForm.time_reference, ''],
      [m.StudyVisitForm.time_reference, ''],
      [m.StudyVisitForm.time_dist, m.StudyVisitForm.untimed_manual_once],
      [m.StudyVisitForm.study_day_label, ''],
      [m.StudyVisitForm.study_week_label, ''],
      [m.StudyVisitForm.visit_window, m.StudyVisitForm.untimed_unknown_window],
      [m.StudyVisitForm.visit_description, ''],
      [m.StudyVisitForm.epoch_allocation, ''],
      [m.StudyVisitForm.visit_start_rule, ''],
      [m.StudyVisitForm.visit_stop_rule, ''],
      [m.StudyVisitForm.visit_notes, ''],
      [m.StudyVisitForm.show_visit, m._global.no],
    ],
    tables: () => [],
  },
  {
    name: 'visitUnscheduled',
    read: ['visit:StudyVisit_3'],
    close: '/study_structure/visits',
    bare: (m) => m.StudyVisitForm.study_visit,
    title: (m) =>
      fill(m.StudyVisitForm.study_visit_named, {
        name: VISIT_UNSCHEDULED.visit_name,
      }),
    pairs: (m) => [
      [m.StudyVisitForm.vtype_step_label, m.StudyVisitForm.unscheduled_visit],
      [m.StudyVisitForm.period, '—'],
      [m.StudyVisitForm.visit_short_name, 'UNS'],
      [m.StudyVisitForm.visit_type, 'Unscheduled'],
      [m.StudyVisitForm.contact_mode, 'On Site Visit'],
      [m.StudyVisitForm.anchor_visit, m._global.no],
      [m.StudyVisitForm.time_reference, ''],
      [m.StudyVisitForm.time_reference, ''],
      // HEAD drew "null null" here.
      [m.StudyVisitForm.time_dist, '—'],
      [m.StudyVisitForm.study_day_label, ''],
      [m.StudyVisitForm.study_week_label, ''],
      [m.StudyVisitForm.visit_window, '/'],
      [m.StudyVisitForm.visit_description, ''],
      [m.StudyVisitForm.epoch_allocation, ''],
      [m.StudyVisitForm.visit_start_rule, ''],
      [m.StudyVisitForm.visit_stop_rule, ''],
      [m.StudyVisitForm.visit_notes, ''],
      [m.StudyVisitForm.show_visit, m._global.yes],
    ],
    tables: () => [],
  },
  {
    name: 'activity',
    read: ['activity:StudyActivity_1'],
    close: null,
    bare: (m) => m.StudyActivity.study_activity,
    title: (m) =>
      fill(m.StudyActivity.study_activity_named, {
        name: ACTIVITY.activity.name,
      }),
    pairs: (m) => [
      [m.StudyActivity.flowchart_group, 'SAFETY <oak>'],
      [m.StudyActivity.activity, 'Glucose <pine>'],
      [m.StudyActivity.activity_group, 'Laboratory <oak>'],
      [m.StudyActivity.activity_sub_group, 'Chemistry'],
      [m.StudyActivity.data_collection, m._global.yes],
      [m.StudyActivity.other_groupings, '<table>'],
    ],
    tables: (m) => [
      [
        [m.StudyActivity.activity_group, m.StudyActivity.activity_sub_group],
        [
          ['Laboratory <oak>', 'Chemistry'],
          ['Vital signs', 'Metabolic <fir>'],
        ],
      ],
    ],
  },
]

// The SDTM dataset tabs: [tab, dataset code, tab name key, column title keys].
const SDTM_TABS = [
  [
    'tab-0',
    'TA',
    'trial_arm',
    [
      'study_id',
      'domain_abbr',
      'planned_arm',
      'arm_desc',
      'planned_order_of_elem',
      'elem_code',
      'elem_desc',
      'branch',
      'transition_rule',
      'epoch',
    ],
  ],
  [
    'tab-1',
    'TE',
    'trial_elem',
    [
      'study_id',
      'domain_abbr',
      'elem_code',
      'elem_desc',
      'elem_start_rule',
      'elem_end_rule',
      'elem_planned_duration',
    ],
  ],
  [
    'tab-2',
    'TV',
    'trial_visits',
    [
      'study_id',
      'domain_abbr',
      'visit_number',
      'visit_name',
      'planned_study_day',
      'planned_arm_code',
      'planned_arm_desc',
      'visit_start_rule',
      'visit_end_rule',
    ],
  ],
  [
    'tab-3',
    'TI',
    'trial_incl_excl',
    [
      'study_id',
      'domain_abbr',
      'incl_excl_short_name',
      'incl_excl_criterion',
      'incl_excl_cat',
      'incl_excl_subcat',
      'incl_excl_criterion_rule',
      'protocol_criteria_versions',
    ],
  ],
  [
    'tab-4',
    'TDM',
    'trial_disease',
    [
      'study_id',
      'domain_abbr',
      'disease_milestone_type',
      'disease_milestone_definition',
      'disease_milestone_rep_ind',
    ],
  ],
  [
    'tab-5',
    'TS',
    'trial_summary',
    [
      'study_id',
      'domain_abbr',
      'sequence_number',
      'group_id',
      'trial_summary_short_name',
      'trial_summary_param',
      'param_value',
      'param_null',
      'param_value_code',
      'reference_term_name',
      'reference_term_version',
    ],
  ],
]
// A dataset's rows as the table draws them: each column's value as read, empty for none.
const sdtmRows = (code, keys) =>
  SDTM[code].map((row) =>
    keys.map((key) => (row[key] == null ? '' : String(row[key])))
  )
const SDTM_KEYS = {
  TA: [
    'STUDYID',
    'DOMAIN',
    'ARMCD',
    'ARM',
    'TAETORD',
    'ETCD',
    'ELEMENT',
    'TABRANCH',
    'TATRANS',
    'EPOCH',
  ],
  TE: ['STUDYID', 'DOMAIN', 'ETCD', 'ELEMENT', 'TESTRL', 'TEENRL', 'TEDUR'],
  TV: [
    'STUDYID',
    'DOMAIN',
    'VISITNUM',
    'VISIT',
    'VISITDY',
    'ARMCD',
    'ARM',
    'TVSTRL',
    'TVENRL',
  ],
  TI: [
    'STUDYID',
    'DOMAIN',
    'IETESTCD',
    'IETEST',
    'IECAT',
    'IESCAT',
    'TIRL',
    'TIVERS',
  ],
  TDM: ['STUDYID', 'DOMAIN', 'MIDSTYPE', 'TMDEF', 'TMRPT'],
  TS: [
    'STUDYID',
    'DOMAIN',
    'TSSEQ',
    'TSGRPID',
    'TSPARMCD',
    'TSPARM',
    'TSVAL',
    'TSVALNF',
    'TSVALCD',
    'TSVCDREF',
    'TSVCDVER',
  ],
}

test('the study structure overviews, the SDTM study design datasets and the data standard versions read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  const NEW_ROWS = [
    ['StudyArmsForm.study_arm_named', ['{name}']],
    ['StudyBranchArms.study_branch_arm_named', ['{name}']],
    ['StudyCohorts.study_cohort_named', ['{name}']],
    ['StudyElements.study_element_named', ['{name}']],
    ['StudyEpochForm.epoch_named', ['{name}']],
    ['StudyVisitForm.study_visit_named', ['{name}']],
    ['StudyActivity.study_activity_named', ['{name}']],
    ['CTStandardVersionsForm.mode_label', []],
  ]
  const get = (m, key) => key.split('.').reduce((o, k) => o?.[k], m)
  for (const [key, placeholders] of NEW_ROWS) {
    assert.ok(get(EN, key), `${key} has English`)
    assert.notEqual(get(JA, key), get(EN, key), key)
    for (const m of [EN, JA])
      assert.deepEqual(get(m, key).match(/\{\w+\}/g) ?? [], placeholders, key)
  }
  // The English titles read as the pages joined them before: the label, ': ' and the name as read.
  for (const [named, label] of [
    ['StudyArmsForm.study_arm_named', 'StudyArmsForm.study_arm'],
    [
      'StudyBranchArms.study_branch_arm_named',
      'StudyBranchArms.study_branch_arm',
    ],
    ['StudyCohorts.study_cohort_named', 'StudyCohorts.study_cohort'],
    ['StudyElements.study_element_named', 'StudyElements.study_element'],
    ['StudyEpochForm.epoch_named', 'StudyEpochForm.epoch'],
    ['StudyVisitForm.study_visit_named', 'StudyVisitForm.study_visit'],
    ['StudyActivity.study_activity_named', 'StudyActivity.study_activity'],
  ]) {
    assert.equal(
      fill(get(EN, named), { name: 'Pine' }),
      `${get(EN, label)}: Pine`,
      named
    )
    assert.equal(
      fill(get(JA, named), { name: 'Pine' }),
      `${get(JA, label)}：Pine`,
      named
    )
  }

  await t.test(
    'study structure overviews: the title, the rows and the tables follow the language; values as read; a refused read',
    async () => {
      for (const view of OVERVIEWS) {
        const o = await open(view.name)
        const { page } = o
        await expect.poll(() => title(page)).toBe(view.title(JA))
        const count = await o.settled()
        assert.deepEqual(await o.reads(), view.read, view.name)
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect.poll(() => title(page), view.name).toBe(view.title(m))
          await expect
            .poll(() => pairs(page), `${view.name} ${language}`)
            .toEqual(view.pairs(m))
          const expected = view.tables(m)
          await expect(tables(page)).toHaveCount(expected.length)
          for (const [index, [titles, cells]] of expected.entries()) {
            assert.deepEqual(await headers(tables(page).nth(index)), titles)
            assert.deepEqual(await rows(tables(page).nth(index)), cells)
          }
          await expect(button(page, m._global.close)).toBeVisible()
        }
        assert.equal((await o.reads()).length, count, view.name)
        assert.deepEqual(await o.writes(), [])
        assert.equal(await o.injected(), 0, view.name)
        assert.deepEqual(o.errors, [], view.name)
        // Close goes back to the study structure tab the overview belongs to.
        if (view.close) {
          await button(page, EN._global.close).click()
          await expect
            .poll(() => o.route())
            .toBe(`/studies/${STUDY_UID}${view.close}`)
        }
        await page.close()

        // A refused read: the label alone as title and a notice, in the reader's language, without a page error.
        const refused = await open(view.name + 'Refused')
        await refused.settled()
        for (const [language, m] of LANGUAGES) {
          await refused.setLanguage(language)
          await expect.poll(() => title(refused.page)).toBe(view.bare(m))
          await expect(refused.page.locator('.v-alert')).toHaveText(
            exactly(m.Workspace.detail_unavailable)
          )
          await expect(button(refused.page, m._global.close)).toBeVisible()
        }
        assert.deepEqual(refused.errors, [], view.name + 'Refused')
        await refused.page.close()
      }
    }
  )

  await t.test(
    'SDTM study design datasets: the dataset tabs and their columns follow the language; the open tab stays; values as read',
    async () => {
      const o = await open('sdtm')
      const { page } = o
      const table = page.locator('[data-cy="data-table"] table')
      const names = (m) => SDTM_TABS.map(([, , key]) => m.SdtmDesignTable[key])
      const columns = (m, keys) => keys.map((key) => m.SdtmDesignTable[key])
      await expect
        .poll(() => headers(table))
        .toEqual(columns(JA, SDTM_TABS[0][3]))
      await o.settled()
      assert.deepEqual(await o.reads(), ['sdtm:TA'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title').first()).toHaveText(
          exactly(m.Sidebar.study.sdtm_study)
        )
        await expect.poll(() => o.sections()).toEqual(names(m))
        await expect(combobox(page, m.Workspace.sections)).toBeAttached()
        assert.equal(
          await chosen(combobox(page, m.Workspace.sections)),
          m.SdtmDesignTable.trial_arm
        )
        await expect
          .poll(() => headers(table))
          .toEqual(columns(m, SDTM_TABS[0][3]))
        // The element without an SDTM code shows its source code as read and a link to review it.
        const expected = sdtmRows('TA', SDTM_KEYS.TA)
        expected[1][5] = `TRT X <fir> ${m.SdtmDesignTable.review_element_code}`
        assert.deepEqual(await rows(table), expected)
        await expect(
          page.getByRole('link', {
            name: m.SdtmDesignTable.review_element_code,
            exact: true,
          })
        ).toBeVisible()
      }
      assert.deepEqual(await o.reads(), ['sdtm:TA'])

      // Every other dataset: chosen in the reader's language, the columns follow a language change, the tab stays.
      for (const [tab, code, key, keys] of SDTM_TABS.slice(1)) {
        await o.setLanguage('ja')
        await choose(
          page,
          combobox(page, JA.Workspace.sections),
          JA.SdtmDesignTable[key]
        )
        await expect.poll(() => o.route()).toMatch(new RegExp(`/${tab}$`))
        await expect.poll(() => headers(table)).toEqual(columns(JA, keys))
        const count = await o.settled()
        assert.equal((await o.reads()).at(-1), 'sdtm:' + code)
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect.poll(() => headers(table)).toEqual(columns(m, keys))
          assert.equal(
            await chosen(combobox(page, m.Workspace.sections)),
            m.SdtmDesignTable[key]
          )
          assert.deepEqual(await rows(table), sdtmRows(code, SDTM_KEYS[code]))
        }
        assert.equal((await o.reads()).length, count, code)
        assert.match(await o.route(), new RegExp(`/${tab}$`))
      }
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // A refused listing: the notice, the server's reason as read and a retry, in the reader's language.
      const r = await open('sdtmRefused')
      await r.settled()
      const alert = r.page.locator('.v-alert')
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        await expect(alert).toContainText(m._global.listing_read_failed)
        await expect(alert).toContainText('Refused for PS-PINE-204 <oak>')
        await expect(button(alert, m._global.retry)).toBeVisible()
        await expect
          .poll(() => headers(r.page.locator('[data-cy="data-table"] table')))
          .toEqual(columns(m, SDTM_TABS[2][3]))
      }
      const before = (await r.reads()).length
      await r.setFlag('refuseSdtm', false)
      await button(alert, EN._global.retry).click()
      await expect(alert).toHaveCount(0)
      await expect
        .poll(() => rows(r.page.locator('[data-cy="data-table"] table')))
        .toEqual(sdtmRows('TV', SDTM_KEYS.TV))
      assert.deepEqual((await r.reads()).slice(before), ['sdtm:TV'])
      assert.equal(await r.injected(), 0)
      assert.deepEqual(r.errors, [])
      await r.page.close()
    }
  )

  await t.test(
    'data standard versions: the sponsor CT package list, its actions, prompt and histories follow the language',
    async () => {
      const o = await open('standards')
      const { page } = o
      const table = page.locator('[data-cy="data-table"] table')
      const columnTitles = (m) => [
        '',
        m.CTStandardVersionsTable.ct_catalogue,
        m.CTStandardVersionsTable.cdisc_ct_package,
        m.CTStandardVersionsTable.sponsor_ct_package,
        m._global.description,
        m.CTStandardVersionsTable.automatically_created,
        m._global.modified,
        m._global.modified_by,
      ]
      const tabNames = (m) => [
        m.StudyDataStandardVersionsView.tab1_title,
        m.StudyDataStandardVersionsView.tab2_title,
        m.StudyDataStandardVersionsView.tab3_title,
      ]
      await expect.poll(() => headers(table)).toEqual(columnTitles(JA))
      const count = await o.settled()
      // The list, and the catalogues the add and edit dialog reads once when the page opens.
      assert.deepEqual((await o.reads()).sort(), [
        'catalogues',
        'versions:' + STUDY_UID,
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title').first()).toHaveText(
          exactly(m.StudyDataStandardVersionsView.title)
        )
        await expect.poll(() => o.sections()).toEqual(tabNames(m))
        assert.equal(
          await chosen(combobox(page, m.Workspace.sections)),
          m.StudyDataStandardVersionsView.tab1_title
        )
        await expect.poll(() => headers(table)).toEqual(columnTitles(m))
        const cells = await rows(table)
        assert.deepEqual(
          cells.map((row) => row.slice(1, 6).concat(row[7])),
          [
            [
              'SDTM CT',
              'SDTM CT 2026-09-26',
              'Sponsor SDTM CT 2026-10-01 <pine>',
              'Main package <oak>',
              m._global.no,
              'pine.dm@example.com',
            ],
            [
              'ADaM CT <fir>',
              'ADaM CT 2026-06-27',
              'Sponsor ADaM CT 2026-07-01',
              '',
              m._global.yes,
              'pine.lead@example.com',
            ],
          ]
        )
        // The modification date follows the reader's language.
        assert.match(
          cells[0][6],
          language === 'ja' ? /^2026年12月1日/ : /^Dec 1, 2026/
        )
        await expect(
          button(page, m.CTStandardVersionsForm.add_title)
        ).toBeEnabled()
        await expect(button(page, m.NNTableTooltips.history)).toBeVisible()
        await expect(button(page, m._global.actions)).toHaveCount(2)
        // The row actions menu.
        await button(page, m._global.actions).first().click()
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // One selection's history and the study's history: titled in the reader's language, values as read.
      await o.setLanguage('ja')
      await button(page, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA._global.history) })
        .click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history.getByText('Create <oak>').first()).toBeVisible()
      let reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.CTStandardVersionsTable.item_history_title, {
            item: 'StudyStandardVersion_1',
          })
        )
      }
      assert.equal((await o.reads()).length, reads)
      await page.keyboard.press('Escape')
      await expect(history).toBeHidden()
      await button(page, EN.NNTableTooltips.history).click()
      await expect(history.getByText('Create <oak>').first()).toBeVisible()
      reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.CTStandardVersionsTable.history_title, { study: STUDY_UID })
        )
      }
      assert.equal((await o.reads()).length, reads)
      await page.keyboard.press('Escape')
      await expect(history).toBeHidden()
      // Choosing a selection for its history also hands it to the (closed) edit dialog, which reads packages
      // for it as it did before this batch (pre-existing: the catalogue it passes is the ref, not its value).
      assert.deepEqual(
        (await o.reads())
          .slice(count)
          .filter((name) => !name.startsWith('packages:')),
        ['versionAudit:StudyStandardVersion_1', 'versionsAudit:' + STUDY_UID]
      )

      // Delete: the prompt names the package as read in the reader's language; Continue sends the delete.
      await o.setLanguage('ja')
      await button(page, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA._global.delete) })
        .click()
      const ask = prompt(page)
      await expect(ask).toContainText(
        fill(JA.CTStandardVersionsTable.confirm_delete, {
          package: 'SDTM CT 2026-09-26',
        })
      )
      await button(ask, JA._global.continue).click()
      await expect(ask).toBeHidden()
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CTStandardVersionsTable.delete_success }])
      assert.deepEqual(await o.writes(), [
        { name: 'deleteVersion:StudyStandardVersion_1', data: null },
      ])
      await expect.poll(async () => (await rows(table)).length).toBe(1)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // A refused list: the notice, the server's reason as read and a retry, in the reader's language.
      const r = await open('standardsRefused')
      await r.settled()
      const alert = r.page.locator('.v-alert')
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        await expect(alert).toContainText(m._global.listing_read_failed)
        await expect(alert).toContainText('Refused for PS-PINE-204 <oak>')
        await expect(button(alert, m._global.retry)).toBeVisible()
      }
      await r.setFlag('refuseVersions', false)
      await button(alert, EN._global.retry).click()
      await expect(alert).toHaveCount(0)
      await expect
        .poll(
          async () =>
            (await rows(r.page.locator('[data-cy="data-table"] table'))).length
        )
        .toBe(2)
      assert.equal(await r.injected(), 0)
      assert.deepEqual(r.errors, [])
      await r.page.close()
    }
  )

  await t.test(
    'data standard versions: add and edit a sponsor CT package; named fields, messages and typed text follow the language',
    async () => {
      const o = await open('standards')
      const { page } = o
      await o.settled()

      // Add: the method, the fields and the action are named; required messages follow the language.
      await o.setLanguage('ja')
      await button(page, JA.CTStandardVersionsForm.add_title).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        JA.CTStandardVersionsForm.add_title
      )
      await button(form, JA.CTStandardVersionsForm.create_package).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          m.CTStandardVersionsForm.add_title
        )
        await expect(
          form.getByRole('radiogroup', {
            name: m.CTStandardVersionsForm.mode_label,
            exact: true,
          })
        ).toBeVisible()
        await expect(
          form.getByRole('radio', {
            name: m.CTStandardVersionsForm.mode_create,
            exact: true,
          })
        ).toBeChecked()
        await expect(
          form.getByRole('radio', {
            name: m.CTStandardVersionsForm.mode_select,
            exact: true,
          })
        ).toBeVisible()
        const catalogue = combobox(form, m.CTStandardVersionsTable.ct_catalogue)
        const cdisc = combobox(form, m.CTStandardVersionsTable.cdisc_ct_package)
        await expect(messages(fieldOf(catalogue))).toHaveText(
          m._errors.required
        )
        await expect(messages(fieldOf(cdisc))).toHaveText(m._errors.required)
        await expect(textbox(form, m._global.description)).toBeVisible()
        await expect(
          button(form, m.CTStandardVersionsForm.create_package)
        ).toBeVisible()
        await expect(button(form, m._global.cancel)).toBeVisible()
      }
      assert.deepEqual(await o.writes(), [])

      // Choose a catalogue and a CDISC package, type a description: all of it stays through a language change.
      await choose(
        page,
        combobox(form, EN.CTStandardVersionsTable.ct_catalogue),
        'SDTM CT'
      )
      await choose(
        page,
        combobox(form, EN.CTStandardVersionsTable.cdisc_ct_package),
        'SDTM CT 2026-12-19 <oak>'
      )
      await textbox(form, EN._global.description).fill('Pine <fir> package')
      await textbox(form, EN._global.description).focus()
      const reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.equal(
          await chosen(combobox(form, m.CTStandardVersionsTable.ct_catalogue)),
          'SDTM CT'
        )
        assert.equal(
          await chosen(
            combobox(form, m.CTStandardVersionsTable.cdisc_ct_package)
          ),
          'SDTM CT 2026-12-19 <oak>'
        )
        await expect(textbox(form, m._global.description)).toHaveValue(
          'Pine <fir> package'
        )
        await expect(textbox(form, m._global.description)).toBeFocused()
        await expect(messages(form)).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, reads)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(form, JA.CTStandardVersionsForm.create_package).click()
      await expect(form).toBeHidden()
      assert.deepEqual(await o.writes(), [
        {
          name: 'createSponsorPackage',
          data: {
            extends_package: 'SDTM CT 2026-12-19 <oak>',
            effective_date: (await o.writes())[0].data.effective_date,
            description: 'Pine <fir> package',
          },
        },
        {
          name: 'createVersion:' + STUDY_UID,
          data: {
            description: 'Pine <fir> package',
            ct_package_uid: 'CTPackage_S3',
          },
        },
      ])
      assert.match(
        (await o.writes())[0].data.effective_date,
        /^\d{4}-\d{2}-\d{2}$/
      )
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CTStandardVersionsForm.add_success }])

      // Select an existing sponsor package: the package field and the action are worded for that method.
      await button(page, JA.CTStandardVersionsForm.add_title).click()
      await expect(form).toBeVisible()
      await form
        .getByRole('radio', {
          name: JA.CTStandardVersionsForm.mode_select,
          exact: true,
        })
        .check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          combobox(form, m.CTStandardVersionsTable.sponsor_ct_package)
        ).toBeVisible()
        await expect(
          button(form, m.CTStandardVersionsForm.select_package)
        ).toBeVisible()
      }
      await button(form, EN._global.cancel).click()
      await expect(form).toBeHidden()

      // Edit: the selection as read; no method choice; an unchanged save sends nothing and says so.
      await o.setLanguage('ja')
      await button(page, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA._global.edit) })
        .click()
      await expect(form.locator('.dialog-title')).toHaveText(
        JA.CTStandardVersionsForm.edit_title
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          m.CTStandardVersionsForm.edit_title
        )
        await expect(form.getByRole('radiogroup')).toHaveCount(0)
        assert.equal(
          await chosen(combobox(form, m.CTStandardVersionsTable.ct_catalogue)),
          'SDTM CT'
        )
        assert.equal(
          await chosen(
            combobox(form, m.CTStandardVersionsTable.sponsor_ct_package)
          ),
          'Sponsor SDTM CT 2026-10-01 <pine>'
        )
        await expect(textbox(form, m._global.description)).toHaveValue(
          'Main package <oak>'
        )
      }
      const writes = (await o.writes()).length
      await button(form, EN.CTStandardVersionsForm.select_package).click()
      await expect(form).toBeHidden()
      assert.equal((await o.writes()).length, writes)
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ type: 'info', msg: EN._global.no_changes })
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'data standard versions: the dictionary and data exchange panels follow the language; values as read; refusals',
    async () => {
      // Dictionary terms: each study field in the reader's language, the terms and their identifiers as read.
      const o = await open('dictionaries')
      const { page } = o
      const table = page.locator('section table')
      await expect.poll(async () => (await rows(table)).length).toBe(3)
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['population:' + STUDY_UID])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const v = m.StudyDataStandardVersionsView
        await expect(page.locator('section h2')).toHaveText(
          v.dictionary_selections
        )
        await expect(page.locator('section p').first()).toHaveText(
          v.dictionary_note
        )
        assert.equal(
          await chosen(combobox(page, m.Workspace.sections)),
          v.tab2_title
        )
        assert.deepEqual(await headers(table), [
          v.study_field,
          v.selected_term,
          m._global.uid,
        ])
        assert.deepEqual(await rows(table), [
          [
            m.StudyPopulationForm.therapeuticarea,
            'Endocrinology <pine>',
            'DictionaryTerm_TA1',
          ],
          [
            m.StudyPopulationForm.disease_condition,
            'Type 2 diabetes <oak>',
            'DictionaryTerm_D1',
          ],
          [
            m.StudyPopulationForm.disease_condition,
            'Obesity',
            'DictionaryTerm_D2',
          ],
        ])
      }
      assert.equal((await o.reads()).length, count)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // No dictionary terms.
      const e = await open('dictionariesEmpty')
      await e.settled()
      for (const [language, m] of LANGUAGES) {
        await e.setLanguage(language)
        assert.deepEqual(await rows(e.page.locator('section table')), [
          [m.StudyDataStandardVersionsView.dictionary_empty],
        ])
      }
      assert.deepEqual(e.errors, [])
      await e.page.close()

      // A refused read: the server's reason as read; without one, the panel's own message in the reader's language.
      for (const [name, reason] of [
        ['dictionariesRefused', () => 'Refused for PS-PINE-204 <oak>'],
        ['dictionariesBare', (m) => m.StudyDataStandardVersionsView.load_error],
      ]) {
        const r = await open(name)
        await r.settled()
        const alert = r.page.locator('section .v-alert')
        for (const [language, m] of LANGUAGES) {
          await r.setLanguage(language)
          await expect(alert).toHaveText(exactly(reason(m)))
          await expect(
            button(r.page.locator('section'), m._global.retry)
          ).toBeVisible()
        }
        await r.setFlag('refusePopulation', false)
        await button(r.page.locator('section'), EN._global.retry).click()
        await expect
          .poll(
            async () => (await rows(r.page.locator('section table'))).length
          )
          .toBe(3)
        assert.equal(await r.injected(), 0)
        assert.deepEqual(r.errors, [], name)
        await r.page.close()
      }

      // Data exchange: each output in the reader's language with its count or version as read.
      const x = await open('exchange')
      const outputs = x.page.locator('section table')
      await expect.poll(async () => (await rows(outputs)).length).toBe(3)
      const xCount = await x.settled()
      assert.deepEqual((await x.reads()).sort(), [
        'adam:mdvisit',
        'sdtmCount:TA',
        'usdm:' + STUDY_UID,
      ])
      for (const [language, m] of LANGUAGES) {
        await x.setLanguage(language)
        const v = m.StudyDataStandardVersionsView
        await expect(x.page.locator('section h2')).toHaveText(
          v.exchange_outputs
        )
        await expect(x.page.locator('section p').first()).toHaveText(
          v.exchange_note
        )
        assert.deepEqual(await headers(outputs), [v.format, v.source_records])
        assert.deepEqual(await rows(outputs), [
          [v.trial_arm_rows, '2'],
          [v.analysis_visit_rows, '7'],
          [
            v.usdm_export,
            fill(v.document_available, { version: '3.0.0 <pine>' }),
          ],
        ])
        for (const name of [
          v.trial_arm_rows,
          v.analysis_visit_rows,
          v.usdm_export,
        ])
          await expect(
            x.page.getByRole('link', { name, exact: true })
          ).toBeVisible()
        await expect(
          button(x.page.locator('section'), m._global.retry)
        ).toHaveCount(0)
      }
      assert.equal((await x.reads()).length, xCount)
      assert.equal(await x.injected(), 0)
      assert.deepEqual(x.errors, [])
      await x.page.close()

      // One output refused: its reason as read (or the panel's message), the others as read, and a retry.
      for (const [name, reason] of [
        ['exchangeRefused', () => 'Refused for PS-PINE-204 <oak>'],
        ['exchangeBare', (m) => m.StudyDataStandardVersionsView.load_error],
      ]) {
        const r = await open(name)
        const panel = r.page.locator('section')
        await expect
          .poll(async () => (await rows(panel.locator('table'))).length)
          .toBe(3)
        await r.settled()
        for (const [language, m] of LANGUAGES) {
          await r.setLanguage(language)
          const v = m.StudyDataStandardVersionsView
          assert.deepEqual(await rows(panel.locator('table')), [
            [v.trial_arm_rows, '2'],
            [v.analysis_visit_rows, reason(m)],
            [
              v.usdm_export,
              fill(v.document_available, { version: '3.0.0 <pine>' }),
            ],
          ])
          await expect(button(panel, m._global.retry)).toBeVisible()
        }
        await r.setFlag('refuseAdam', false)
        await button(panel, EN._global.retry).click()
        await expect
          .poll(() => rows(panel.locator('table')))
          .toEqual([
            [EN.StudyDataStandardVersionsView.trial_arm_rows, '2'],
            [EN.StudyDataStandardVersionsView.analysis_visit_rows, '7'],
            [
              EN.StudyDataStandardVersionsView.usdm_export,
              fill(EN.StudyDataStandardVersionsView.document_available, {
                version: '3.0.0 <pine>',
              }),
            ],
          ])
        await expect(button(panel, EN._global.retry)).toHaveCount(0)
        assert.equal(await r.injected(), 0)
        assert.deepEqual(r.errors, [], name)
        await r.page.close()
      }
    }
  )
})

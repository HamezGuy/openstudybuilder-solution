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

// PLAN-42: the panels of the Study Properties page (study type, study attributes, other study attributes), the
// Study Population panel and the Registry Identifiers panel, with the forms they open: the study type and
// intervention type forms, the population form, the registry identifiers form, copying properties from another
// study, the field history and the other study attributes editor. Rendered from the shipped English and Japanese
// catalogs with a synthetic PS-PINE-204 study and typed doubles of the study and terminology APIs. Values read from
// the server are drawn exactly as read and escaped once; a language change rewords what is on screen from what was
// already read: no new read, nothing sent, and typed text, choices and focus stay. The Cypress hooks of the forms
// stay the English labels in every language.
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
const OTHER_UID = 'Study_PINE_101'
// A term as the study metadata carries it: the uid and its names as read.
const term = (uid, name) => ({
  term_uid: uid,
  name,
  sponsor_preferred_name: name,
})
const NA = term('C_PINE_NA', 'Not Applicable <NA>')
const WEEKS = { uid: 'UnitDefinition_PINE_week', name: 'weeks <wk>' }

const HIGH_LEVEL = {
  study_type_code: term('C_PINE_ST1', 'Interventional <study>'),
  observational_time_perspective_code: null,
  trial_type_codes: [
    term('C_PINE_TT1', 'Efficacy'),
    term('C_PINE_TT2', 'Safety & <tolerability>'),
  ],
  trial_phase_code: null,
  trial_phase_null_value_code: NA,
  development_stage_code: term('C_PINE_DS1', 'Phase 2 <dose finding>'),
  is_extension_trial: false,
  is_adaptive_design: true,
  study_stop_rules: 'Stop when the <b>DSMB</b> says so',
  confirmed_response_minimum_duration: {
    duration_value: 4,
    duration_unit_code: WEEKS,
  },
  post_auth_indicator: null,
}
const REFERENCE_HIGH_LEVEL = {
  ...HIGH_LEVEL,
  study_type_code: term('C_PINE_ST2', 'Observational <copy>'),
  is_adaptive_design: false,
}
const INTERVENTION = {
  intervention_type_code: term('C_PINE_IT1', 'Drug <pinetide>'),
  trial_intent_types_codes: [term('C_PINE_TI1', 'Treatment')],
  add_on_to_existing_treatments: true,
  control_type_codes: [],
  intervention_model_code: term('C_PINE_IM1', 'Parallel <arms>'),
  is_trial_randomised: true,
  stratification_factor: null,
  stratification_factor_null_value_code: NA,
  trial_blinding_schema_code: term('C_PINE_BS1', 'Double blind'),
  planned_study_length: { duration_value: 52, duration_unit_code: WEEKS },
}
const POPULATION = {
  therapeutic_area_codes: [
    term('SNOMED_PINE_1', 'Endocrinology'),
    term('SNOMED_PINE_2', 'Rare <metabolic> disease'),
  ],
  disease_condition_or_indication_codes: [
    term('SNOMED_PINE_3', 'Type 2 diabetes'),
  ],
  stable_disease_minimum_duration: null,
  healthy_subject_indicator: false,
  diagnosis_group_codes: [],
  relapse_criteria: null,
  relapse_criteria_null_value_code: NA,
  number_of_expected_subjects: 240,
  rare_disease_indicator: false,
  sex_of_participants_code: term('C_PINE_SEX', 'Both <sexes>'),
  planned_minimum_age_of_subjects: {
    duration_value: 18,
    duration_unit_code: { uid: 'UnitDefinition_PINE_year', name: 'years' },
  },
  planned_maximum_age_of_subjects: null,
  pediatric_study_indicator: false,
  pediatric_investigation_plan_indicator: null,
  pediatric_postmarket_study_indicator: null,
}
const REGISTRY = {
  ct_gov_id: 'NCT0<PINE>204',
  eudract_id: null,
  eudract_id_null_value_code: NA,
}
const AUDIT = [
  {
    author_username: 'pine.author@example.org',
    date: '2026-11-02T10:00:00Z',
    actions: [
      {
        field: 'study_type_code',
        action: 'Edit',
        before_value: { term_uid: 'C_PINE_ST0' },
        after_value: { term_uid: 'C_PINE_ST1' },
      },
    ],
  },
]
const STUDIES = [
  {
    uid: OTHER_UID,
    current_metadata: {
      identification_metadata: {
        study_id: 'PS-PINE-101',
        study_acronym: 'PINE <one>',
      },
    },
  },
  {
    uid: STUDY_UID,
    current_metadata: { identification_metadata: { study_id: STUDY_ID } },
  },
]
const OTHER_ATTRIBUTES = [
  {
    ts_parameter_term_uid: 'C_PINE_TS1',
    code: 'ADDON',
    parameter: 'Added on to existing <treatments>',
    reference: 'TS <ref>',
    required_level: 'Required',
    semantic_data_type: 'Boolean',
    response_codelist: null,
    parameter_value: true,
    notes: 'Required by <PINE>',
    null_flavor: null,
    start_date: '2026-11-02T10:00:00Z',
    author_username: 'pine.author@example.org',
  },
  {
    ts_parameter_term_uid: 'C_PINE_TS2',
    code: 'OBJPRIM',
    parameter: 'Trial primary objective',
    reference: 'TS',
    required_level: 'Optional',
    semantic_data_type: 'Text',
    response_codelist: null,
    parameter_value: 'Lower <HbA1c>',
    notes: '',
    null_flavor: null,
    start_date: '2026-11-03T10:00:00Z',
    author_username: 'pine.author@example.org',
  },
]
// The terms the forms offer, as the general store holds them once read.
const CHOICES = {
  studyTypes: [
    {
      term_uid: 'C_PINE_ST1',
      sponsor_preferred_name: 'Interventional <study>',
    },
  ],
  nullValues: [
    {
      term_uid: 'C_PINE_NA',
      submission_value: 'NA',
      sponsor_preferred_name: 'Not Applicable',
    },
    {
      term_uid: 'C_PINE_PINF',
      submission_value: 'PINF',
      sponsor_preferred_name: 'Positive Infinity',
    },
  ],
  units: [WEEKS, { uid: 'UnitDefinition_PINE_year', name: 'years' }],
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
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component)) })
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
  // Page name: [panel, flags]. failOnce: the first read of the population is refused. held: the study type read
  // answers only when the test releases it.
  const pages = {
    type: ['StudyTypeSummary', {}],
    typeLoading: ['StudyTypeSummary', { held: true }],
    attributes: ['InterventionTypeSummary', {}],
    population: ['StudyPopulationSummary', {}],
    populationFailing: ['StudyPopulationSummary', { failOnce: true }],
    registry: ['RegistryIdentifiersSummary', {}],
    other: ['OtherStudyAttributesTable', {}],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data) })
    }
    const write = (name, data, response = data) => {
      window.fixture.writes.push(copy({ name, data }))
      return Promise.resolve({ data: copy(response) })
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
    '@/plugins/notificationHub': `
      export const notificationHub = {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      }`,
    '@/api/study': `${io}
      let refused = false
      const meta = (key, data) => ({ current_metadata: { [key]: data } })
      export default {
        getHighLevelStudyDesignMetadata: (uid) => {
          const answer = () => read('highLevel:' + uid, meta('high_level_study_design',
            uid === '${STUDY_UID}' ? ${JSON.stringify(HIGH_LEVEL)} : ${JSON.stringify(REFERENCE_HIGH_LEVEL)}))
          if (!flags().held) return answer()
          flags().held = false
          return new Promise((resolve) => { window.fixture.release = () => answer().then(resolve) })
        },
        getStudyInterventionMetadata: (uid) => read('intervention:' + uid,
          meta('study_intervention', ${JSON.stringify(INTERVENTION)})),
        getStudyPopulationMetadata: (uid) => {
          if (flags().failOnce && !refused) {
            refused = true
            window.fixture.reads.push('population:' + uid + ':refused')
            return Promise.reject(new Error('refused'))
          }
          return read('population:' + uid, meta('study_population', ${JSON.stringify(POPULATION)}))
        },
        getStudy: (uid) => read('study:' + uid, { current_metadata: { identification_metadata:
          { registry_identifiers: ${JSON.stringify(REGISTRY)} } } }),
        getStudyFieldsAuditTrail: (uid, section) => read('audit:' + section, ${JSON.stringify(AUDIT)}),
        getAll: () => read('studies', { items: ${JSON.stringify(STUDIES)} }),
        getOtherAttributes: () => read('otherAttributes', { items: ${JSON.stringify(OTHER_ATTRIBUTES)}, total: 2 }),
        batchUpdateOtherAttributes: (uid, data) => write('batchOtherAttributes:' + uid, data, []),
        updateStudyType: (uid, data) => write('updateStudyType:' + uid, data),
        updateStudyIntervention: (uid, data) => write('updateStudyIntervention:' + uid, data),
        updateStudyPopulation: (uid, data) => write('updateStudyPopulation:' + uid, data),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name, { items: ${JSON.stringify(CHOICES.nullValues)} }),
        getTermsByCodelistUid: (params) => read('codelistTerms:' + params.codelist_uid, { items: [] }),
      }`,
    '@/api/controlledTerminology/codelists': `${io}
      export default {
        getCodelistTerms: (uid) => read('parameters:' + uid, { items: [] }),
      }`,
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
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      const choices = ${JSON.stringify(CHOICES)}
      let store
      const fetcher = (name) => () => { window.fixture.reads.push('fetch:' + name) }
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}', study_parent_part: null },
        studyUid: '${STUDY_UID}',
        studyId: '${STUDY_ID}',
        selectedStudyVersion: null,
        studyTypes: choices.studyTypes, trialTypes: [], trialPhases: [], developmentStageCodes: [],
        interventionTypes: [], trialIntentTypes: [], controlTypes: [], interventionModels: [],
        trialBlindingSchemas: [], snomedTerms: [], sexOfParticipants: [],
        nullValues: choices.nullValues, units: choices.units,
        ...Object.fromEntries(['fetchUnits', 'fetchStudyTypes', 'fetchTrialPhases', 'fetchTrialTypes',
          'fetchNullValues', 'fetchDevelopmentStageCodes', 'fetchTrialBlindingSchemas', 'fetchControlTypes',
          'fetchInterventionModels', 'fetchTrialIntentTypes', 'fetchInterventionTypes', 'fetchSnomedTerms',
          'fetchSexOfParticipants'].map((name) => [name, fetcher(name)])),
      }))`,
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
    // The study type reads a feature flag for its migration rows; none is switched on, as in a fresh install.
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => false })',
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-properties-test-'))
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
        name: 'study-properties-fixture',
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
        name: 'study-properties-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [panel] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import Panel from '@/components/studies/${panel}.vue'
            await mount(Panel)`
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
      focused: () => page.evaluate(() => document.activeElement?.value),
      // Every Cypress hook on the page and in its open dialogs.
      hooks: () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[data-cy]')].map((el) =>
            el.getAttribute('data-cy')
          )
        ),
      // No element was made from a value read from the server.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'study, tolerability, dose, na, wk, sexes, arms, pinetide, pine, treatments, ref, hba1c, metabolic, one, copy'
            ).length
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
// The summary table's rows as the reader sees them: label, value and reason for missing.
const summaryRows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#app .v-data-table tbody tr')].map((tr) =>
      [...tr.cells].map((td) => td.innerText.trim())
    )
  )
const summaryHeaders = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#app .v-data-table thead th')].map((th) =>
      th.innerText.trim()
    )
  )
const dialog = (page) =>
  page.locator('.v-overlay--active[role="dialog"]').last()
const hasJapanese = (text) => /[぀-ヿ一-鿿]/.test(text)

// The rows of each summary in the order the panel lists them, as label keys of the catalog.
const TYPE_ROWS = (m) => [
  m.StudyDefineForm.studytype,
  m.StudyTypeSummary.observational_time_perspective,
  m.StudyDefineForm.trialtype,
  m.StudyDefineForm.trialphase,
  m.StudyDefineForm.development_stage,
  m.StudyDefineForm.extensiontrial,
  m.StudyDefineForm.adaptivedesign,
  m.StudyDefineForm.studystoprule,
  m.StudyDefineForm.confirmed_resp_min_duration,
  m.StudyDefineForm.post_auth_safety_indicator,
]
const TYPE_VALUES = (m) => [
  ['Interventional <study>', ''],
  [m.StudyMetadataSummary.not_configured, ''],
  [
    `Efficacy${m.StudyMetadataSummary.value_separator}Safety & <tolerability>`,
    '',
  ],
  [m.StudyMetadataSummary.not_provided, 'Not Applicable <NA>'],
  ['Phase 2 <dose finding>', ''],
  [m._global.no, ''],
  [m._global.yes, ''],
  ['Stop when the <b>DSMB</b> says so', ''],
  ['4 weeks <wk>', ''],
  [m.StudyMetadataSummary.not_configured, ''],
]
const INTERVENTION_ROWS = (m) => [
  [m.StudyInterventionTypeForm.intervention_type, 'Drug <pinetide>', ''],
  [m.StudyDefineForm.studyintent, 'Treatment', ''],
  [m.StudyInterventionTypeForm.added_to_et, m._global.yes, ''],
  [
    m.StudyInterventionTypeForm.control_type,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
  [m.StudyInterventionTypeForm.intervention_model, 'Parallel <arms>', ''],
  [m.StudyInterventionTypeForm.randomised, m._global.yes, ''],
  [
    m.StudyInterventionTypeForm.strfactor,
    m.StudyMetadataSummary.not_provided,
    'Not Applicable <NA>',
  ],
  [m.StudyInterventionTypeForm.blinding_schema, 'Double blind', ''],
  [m.StudyInterventionTypeForm.planned_st_length, '52 weeks <wk>', ''],
]
const POPULATION_ROWS = (m) => [
  [
    m.StudyPopulationForm.therapeuticarea,
    `Endocrinology${m.StudyMetadataSummary.value_separator}Rare <metabolic> disease`,
    '',
  ],
  [m.StudyPopulationForm.disease_condition, 'Type 2 diabetes', ''],
  [
    m.StudyPopulationForm.stable_disease_min_duration,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
  [m.StudyPopulationForm.healthy_subjects, m._global.no, ''],
  [
    m.StudyPopulationForm.diagnosis_group,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
  [
    m.StudyPopulationForm.relapse_criteria,
    m.StudyMetadataSummary.not_provided,
    'Not Applicable <NA>',
  ],
  [m.StudyPopulationForm.number_of_expected_subjects, '240', ''],
  [m.StudyPopulationForm.rare_disease_indicator, m._global.no, ''],
  [m.StudyPopulationForm.sex_of_study_participants, 'Both <sexes>', ''],
  [m.StudyPopulationForm.planned_min_age, '18 years', ''],
  [
    m.StudyPopulationForm.planned_max_age,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
  [m.StudyPopulationForm.pediatric_study_indicator, m._global.no, ''],
  [
    m.StudyPopulationForm.pediatric_investigation_plan_indicator,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
  [
    m.StudyPopulationForm.pediatric_postmarket_study_indicator,
    m.StudyMetadataSummary.not_configured,
    '',
  ],
]
const REGISTRY_KEYS = [
  'ct_gov_id',
  'eudract_id',
  'universal_trial_number_utn',
  'japanese_trial_registry_id_japic',
  'investigational_new_drug_application_number_ind',
  'eu_trial_number',
  'civ_id_sin_number',
  'national_clinical_trial_number',
  'japanese_trial_registry_number_jrct',
  'national_medical_products_administration_nmpa_number',
  'eudamed_srn_number',
  'investigational_device_exemption_ide_number',
  'eu_pas_number',
]
const REGISTRY_ROWS = (m) =>
  REGISTRY_KEYS.map((key) => [
    m.RegistryIdentifiersForm[key],
    key === 'ct_gov_id'
      ? 'NCT0<PINE>204'
      : key === 'eudract_id'
        ? m.StudyMetadataSummary.not_provided
        : m.StudyMetadataSummary.not_configured,
    key === 'eudract_id' ? 'Not Applicable <NA>' : '',
  ])

// The summary frame of a panel in one language: the columns, the rows and the named buttons above them.
async function expectSummary(o, m, firstColumn, rows, { copy = true } = {}) {
  const { page } = o
  await expect.poll(() => summaryRows(page)).toEqual(rows)
  assert.deepEqual(await summaryHeaders(page), [
    firstColumn,
    m.StudyMetadataSummary.selected_values,
    m.StudyMetadataSummary.reason_for_missing,
  ])
  if (copy)
    await expect(button(page, m.NNTableTooltips.copy_from_study)).toBeVisible()
  await expect(button(page, m.NNTableTooltips.edit_content)).toBeVisible()
  await expect(button(page, m.NNTableTooltips.history)).toBeVisible()
}

test('the study properties, population and registry panels read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // The English the panels showed before stays exactly as it was.
  assert.equal(EN.StudyMetadataSummary.loading, 'Loading…')
  assert.equal(EN.StudyMetadataSummary.not_provided, 'Not provided')
  assert.equal(EN.StudyMetadataSummary.not_configured, 'Not configured')
  assert.equal(EN.StudyMetadataSummary.value_separator, ', ')
  assert.equal(
    fill(EN.StudyMetadataSummary.history_title, {
      component: 'high_level_study_design',
      study: STUDY_UID,
    }),
    `high_level_study_design ${EN.HistoryTable.fields} ${EN.HistoryTable.history} (${STUDY_UID})`
  )
  assert.equal(
    EN.StudyTypeSummary.observational_time_perspective,
    'Observational time perspective'
  )
  assert.equal(
    EN.OtherStudyAttributes.add_edit,
    'Add/edit Other Study Attributes'
  )

  await t.test(
    'study type: rows, values as read, history and the edit form follow the language with no new read',
    async () => {
      const o = await open('type')
      const { page } = o
      const rows = (m) =>
        TYPE_ROWS(m).map((label, i) => [label, ...TYPE_VALUES(m)[i]])
      await expectSummary(o, JA, JA.StudyTypeSummary.info_column, rows(JA))
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectSummary(o, m, m.StudyTypeSummary.info_column, rows(m))
      }
      assert.equal((await o.reads()).length, count)
      assert.equal(await o.injected(), 0)

      // The field history: one title message around the component code and the study UID, as read.
      await o.setLanguage('ja')
      await button(page, JA.NNTableTooltips.history).click()
      const history = dialog(page)
      const historyTitle = (m) =>
        fill(m.StudyMetadataSummary.history_title, {
          component: 'high_level_study_design',
          study: STUDY_UID,
        })
      await expect(history.locator('.dialog-title')).toHaveText(
        exactly(historyTitle(JA))
      )
      await expect(history.locator('thead th').first()).toHaveText(
        exactly(JA.HistoryTable.field)
      )
      await expect(
        history.getByText('C_PINE_ST1', { exact: true })
      ).toBeVisible()
      assert.ok((await o.reads()).includes('audit:high_level_study_design'))
      const afterHistory = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          exactly(historyTitle(m))
        )
        await expect(history.locator('thead th').first()).toHaveText(
          exactly(m.HistoryTable.field)
        )
      }
      assert.equal((await o.reads()).length, afterHistory)
      await page.keyboard.press('Escape')
      await expect(history).toBeHidden()

      // The edit form: named fields, Yes/No choices and the stop rule typed by the reader survive a language change.
      await o.setLanguage('ja')
      await button(page, JA.NNTableTooltips.edit_content).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyDefineForm.title)
      )
      const duration = (m) =>
        form.getByRole('spinbutton', {
          name: m.StudyDefineForm.confirmed_resp_min_duration,
          exact: true,
        })
      await expect(duration(JA)).toHaveValue('4')
      const stopRule = form.getByLabel(JA.StudyDefineForm.studystoprule, {
        exact: true,
      })
      await expect(stopRule).toHaveValue('Stop when the <b>DSMB</b> says so')
      await stopRule.fill('Stop at week <12>')
      await stopRule.focus()
      const extension = form.locator('[data-cy="extension-study"]')
      await expect(
        extension.getByRole('radio', { name: JA._global.no, exact: true })
      ).toBeChecked()
      const beforeSwitch = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          exactly(m.StudyDefineForm.title)
        )
        await expect(
          form.getByLabel(m.StudyDefineForm.studystoprule, { exact: true })
        ).toHaveValue('Stop at week <12>')
        assert.equal(await o.focused(), 'Stop at week <12>')
        await expect(duration(m)).toHaveValue('4')
        await expect(
          extension.getByRole('radio', { name: m._global.no, exact: true })
        ).toBeChecked()
        await expect(
          form.getByRole('checkbox', {
            name: m._global.not_applicable,
            exact: true,
          })
        ).toBeVisible()
        // The Cypress hooks of the Yes/No choices stay radio-Yes and radio-No.
        await expect(extension.locator('[data-cy="radio-Yes"]')).toHaveCount(1)
        await expect(extension.locator('[data-cy="radio-No"]')).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, beforeSwitch)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await form.locator('[data-cy="save-button"]').click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.name, `updateStudyType:${STUDY_UID}`)
      assert.equal(sent.data.study_stop_rules, 'Stop at week <12>')
      assert.deepEqual(sent.data.study_type_code, {
        term_uid: 'C_PINE_ST1',
        name: 'Interventional <study>',
      })
      assert.equal(sent.data.is_extension_trial, false)
      assert.equal(sent.data.is_adaptive_design, true)
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyDefineForm.update_success])
      assert.ok((await o.hooks()).every((hook) => !hasJapanese(hook)))
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study type: while the values are read each row says so in the language',
    async () => {
      const o = await open('typeLoading')
      const { page } = o
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect
          .poll(() => summaryRows(page))
          .toEqual(
            TYPE_ROWS(m).map((label) => [
              label,
              m.StudyMetadataSummary.loading,
              '',
            ])
          )
      }
      assert.deepEqual(await o.reads(), [])
      await o.setLanguage('ja')
      await page.evaluate(() => window.fixture.release())
      await expectSummary(
        o,
        JA,
        JA.StudyTypeSummary.info_column,
        TYPE_ROWS(JA).map((label, i) => [label, ...TYPE_VALUES(JA)[i]])
      )
      assert.deepEqual(await o.reads(), [`highLevel:${STUDY_UID}`])
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'copy from another study: named choices of each property follow the language, the selection stays',
    async () => {
      const o = await open('type')
      const { page } = o
      await expectSummary(
        o,
        JA,
        JA.StudyTypeSummary.info_column,
        TYPE_ROWS(JA).map((label, i) => [label, ...TYPE_VALUES(JA)[i]])
      )
      await button(page, JA.NNTableTooltips.copy_from_study).click()
      const copy = dialog(page)
      await expect(copy.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyCopyForm.title)
      )
      await copy
        .getByLabel(JA.StudyQuickSelectForm.study_id_or_acronym, {
          exact: true,
        })
        .click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: 'PS-PINE-101 (PINE <one>)' })
        .click()
      await expect.poll(o.reads).toContain(`highLevel:${OTHER_UID}`)
      const select = (m, label) =>
        copy.getByRole('checkbox', {
          name: fill(m.StudyCopyForm.select_property, { property: label }),
          exact: true,
        })
      await expect(select(JA, JA.StudyDefineForm.studytype)).toBeVisible()
      await expect(
        copy.getByRole('checkbox', {
          name: JA.StudyCopyForm.select_all_properties,
          exact: true,
        })
      ).toBeVisible()
      await expect(
        copy.getByText('Observational <copy>', { exact: true })
      ).toBeVisible()
      await select(JA, JA.StudyDefineForm.studytype).check()
      await select(JA, JA.StudyDefineForm.adaptivedesign).check()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          copy.getByText(m.StudyCopyForm.select_properties, { exact: true })
        ).toBeVisible()
        await expect(select(m, m.StudyDefineForm.studytype)).toBeChecked()
        await expect(select(m, m.StudyDefineForm.adaptivedesign)).toBeChecked()
        await expect(select(m, m.StudyDefineForm.trialtype)).not.toBeChecked()
        await expect(copy.locator('thead th').nth(1)).toHaveText(
          exactly(m.StudyCopyForm.property)
        )
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(copy, JA._global.apply).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.name, `updateStudyType:${STUDY_UID}`)
      assert.deepEqual(sent.data.study_type_code, {
        term_uid: 'C_PINE_ST2',
        name: 'Observational <copy>',
      })
      assert.equal(sent.data.is_adaptive_design, false)
      assert.equal(sent.data.study_stop_rules, HIGH_LEVEL.study_stop_rules)
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyCopyForm.copy_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study attributes: rows and the intervention type form, whose Cypress hooks stay English',
    async () => {
      const o = await open('attributes')
      const { page } = o
      const first = (m) => m.StudyInterventionTypeSummary.intervention_type_info
      await expectSummary(o, JA, first(JA), INTERVENTION_ROWS(JA))
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectSummary(o, m, first(m), INTERVENTION_ROWS(m))
      }
      assert.equal((await o.reads()).length, count)

      await o.setLanguage('ja')
      await button(page, JA.NNTableTooltips.edit_content).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyInterventionTypeForm.title)
      )
      const hooks = {
        'Intervention type': 'intervention_type',
        'Control type': 'control_type',
        'Intervention model': 'intervention_model',
        'Study is randomised': 'randomised',
        'Add-on to existing treatments': 'added_to_et',
        'Study blinding schema': 'blinding_schema',
        'Stratification factor': 'strfactor',
      }
      const factor = form.getByLabel(JA.StudyInterventionTypeForm.strfactor, {
        exact: true,
      })
      await expect(factor).toBeDisabled()
      const notApplicable = form.getByRole('checkbox', {
        name: JA._global.not_applicable,
        exact: true,
      })
      await expect(notApplicable).toHaveCount(2)
      await expect(notApplicable.nth(1)).toBeChecked()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const [hook, key] of Object.entries(hooks)) {
          assert.equal(EN.StudyInterventionTypeForm[key], hook)
          await expect(
            form.locator(`[data-cy="${hook}"]`).first()
          ).toBeVisible()
          await expect(
            form
              .getByLabel(m.StudyInterventionTypeForm[key], { exact: true })
              .first()
          ).toBeVisible()
        }
        await expect(
          form.locator(`[data-cy="${EN.StudyDefineForm.studyintent}"]`)
        ).toHaveCount(1)
        await expect(
          form
            .getByRole('checkbox', {
              name: m._global.not_applicable,
              exact: true,
            })
            .nth(1)
        ).toBeChecked()
        await expect(
          form
            .locator('[data-cy="Study is randomised"]')
            .getByRole('radio', { name: m._global.yes, exact: true })
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, before)
      assert.ok((await o.hooks()).every((hook) => !hasJapanese(hook)))
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study population: rows with names listed as the language lists them, and the population form',
    async () => {
      const o = await open('population')
      const { page } = o
      await expect(
        page.getByText(
          JA.StudyPopulationForm.number_of_expected_subjects_hint,
          { exact: true }
        )
      ).toBeVisible()
      await expectSummary(
        o,
        JA,
        JA.StudyPopulationSummary.info_column,
        POPULATION_ROWS(JA)
      )
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectSummary(
          o,
          m,
          m.StudyPopulationSummary.info_column,
          POPULATION_ROWS(m)
        )
      }
      assert.equal((await o.reads()).length, count)
      assert.notEqual(
        JA.StudyMetadataSummary.value_separator,
        EN.StudyMetadataSummary.value_separator
      )

      await o.setLanguage('ja')
      await button(page, JA.NNTableTooltips.edit_content).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyPopulationForm.title)
      )
      const expected = form.getByLabel(
        JA.StudyPopulationForm.number_of_expected_subjects,
        { exact: true }
      )
      await expect(expected).toHaveValue('240')
      await expected.fill('260')
      await expected.focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          form.getByLabel(m.StudyPopulationForm.number_of_expected_subjects, {
            exact: true,
          })
        ).toHaveValue('260')
        assert.equal(await o.focused(), '260')
        await expect(
          form.getByRole('spinbutton', {
            name: m.StudyPopulationForm.planned_min_age,
            exact: true,
          })
        ).toHaveValue('18')
        for (const key of ['planned_max_age', 'stable_disease_min_duration'])
          await expect(
            form.getByRole('spinbutton', {
              name: m.StudyPopulationForm[key],
              exact: true,
            })
          ).toHaveValue('')
        // The positive infinity choice keeps its code; the other choices read "Not applicable" in the language.
        await expect(
          form.getByRole('checkbox', {
            name: m.StudyPopulationForm.pinf,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          form.getByRole('checkbox', {
            name: m._global.not_applicable,
            exact: true,
          })
        ).toHaveCount(3)
        for (const key of [
          'therapeuticarea',
          'disease_condition',
          'diagnosis_group',
          'relapse_criteria',
          'number_of_expected_subjects',
          'healthy_subjects',
          'rare_disease_indicator',
          'sex_of_study_participants',
          'pediatric_study_indicator',
          'pediatric_investigation_plan_indicator',
          'pediatric_postmarket_study_indicator',
        ])
          await expect(
            form.locator(`[data-cy="${EN.StudyPopulationForm[key]}"]`).first()
          ).toBeAttached()
      }
      assert.equal((await o.reads()).length, before)
      assert.ok((await o.hooks()).every((hook) => !hasJapanese(hook)))
      await o.setLanguage('ja')
      await form.locator('[data-cy="save-button"]').click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.name, `updateStudyPopulation:${STUDY_UID}`)
      assert.equal(sent.data.number_of_expected_subjects, '260')
      assert.deepEqual(sent.data.therapeutic_area_codes, [
        { term_uid: 'SNOMED_PINE_1', name: 'Endocrinology' },
        { term_uid: 'SNOMED_PINE_2', name: 'Rare <metabolic> disease' },
      ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyPopulationForm.update_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study population: a refused read says so in the language and reads again on retry',
    async () => {
      const o = await open('populationFailing')
      const { page } = o
      await expect(
        page
          .locator('.v-alert')
          .filter({ hasText: JA.StudyPopulationSummary.read_failed })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.v-alert').nth(1)).toHaveText(
          new RegExp(
            `^\\s*${escapeRegExp(m.StudyPopulationSummary.read_failed)}\\s*${escapeRegExp(m.StudyPopulationSummary.retry)}\\s*$`
          )
        )
        await expect(button(page, m.StudyPopulationSummary.retry)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      await o.setLanguage('ja')
      await button(page, JA.StudyPopulationSummary.retry).click()
      await expectSummary(
        o,
        JA,
        JA.StudyPopulationSummary.info_column,
        POPULATION_ROWS(JA)
      )
      assert.deepEqual(await o.reads(), [
        `population:${STUDY_UID}:refused`,
        `population:${STUDY_UID}`,
      ])
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'registry identifiers: rows, identifiers as read and the form whose hooks are the English labels',
    async () => {
      const o = await open('registry')
      const { page } = o
      await expectSummary(
        o,
        JA,
        JA.StudyRegistryIdentifiersSummary.registry_identifiers,
        REGISTRY_ROWS(JA),
        { copy: false }
      )
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectSummary(
          o,
          m,
          m.StudyRegistryIdentifiersSummary.registry_identifiers,
          REGISTRY_ROWS(m),
          { copy: false }
        )
      }
      assert.equal((await o.reads()).length, count)

      await o.setLanguage('ja')
      await button(page, JA.NNTableTooltips.edit_content).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(JA.RegistryIdentifiersForm.title)
      )
      const ctGov = form.getByLabel(JA.RegistryIdentifiersForm.ct_gov_id, {
        exact: true,
      })
      await expect(ctGov).toHaveValue('NCT0<PINE>204')
      await ctGov.fill('NCT0<PINE>205')
      await ctGov.focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          form.getByLabel(m.RegistryIdentifiersForm.ct_gov_id, { exact: true })
        ).toHaveValue('NCT0<PINE>205')
        assert.equal(await o.focused(), 'NCT0<PINE>205')
        for (const key of REGISTRY_KEYS) {
          const field = form.locator(
            `[data-cy="${EN.RegistryIdentifiersForm[key]}"]`
          )
          await expect(field).toHaveCount(1)
          await expect(
            form.getByLabel(m.RegistryIdentifiersForm[key], { exact: true })
          ).toHaveCount(1)
        }
        await expect(
          form.getByRole('checkbox', {
            name: m._global.not_applicable,
            exact: true,
          })
        ).toHaveCount(REGISTRY_KEYS.length)
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      assert.ok((await o.hooks()).every((hook) => !hasJapanese(hook)))
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'other study attributes: the table, the named add button and the editor with named fields',
    async () => {
      const o = await open('other')
      const { page } = o
      const headerTitles = (m) => [
        m.OtherStudyAttributes.code,
        m.OtherStudyAttributes.parameter,
        m.OtherStudyAttributes.reference,
        m.OtherStudyAttributes.required_level,
        m.OtherStudyAttributes.semantic_data_type,
        m.OtherStudyAttributes.code_list,
        m.OtherStudyAttributes.parameter_value,
        m.OtherStudyAttributes.notes,
        m.OtherStudyAttributes.null_flavor,
        m._global.modified,
        m._global.modified_by,
      ]
      const table = page.locator('[data-cy="data-table"]').first()
      await expect(
        table.getByText('Added on to existing <treatments>', { exact: true })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of headerTitles(m))
          await expect(
            table.locator('thead th').filter({ hasText: exactly(title) })
          ).toHaveCount(1)
        await expect(
          button(page, m.OtherStudyAttributes.add_edit)
        ).toBeVisible()
        await expect(
          table.getByText('Required by <PINE>', { exact: true })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      await o.setLanguage('ja')
      await button(page, JA.OtherStudyAttributes.add_edit).click()
      const editor = page.locator('.horizontal-stepper-form')
      await expect(editor.locator('.dialog-title')).toHaveText(
        exactly(JA.TrialSummaryParameterForm.edit_title)
      )
      const value = (m) =>
        editor.getByRole('textbox', {
          name: m.OtherStudyAttributes.parameter_value,
          exact: true,
        })
      await expect(value(JA)).toHaveValue('Lower <HbA1c>')
      await value(JA).fill('Lower <HbA1c> by 1%')
      await value(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(value(m)).toHaveValue('Lower <HbA1c> by 1%')
        assert.equal(await o.focused(), 'Lower <HbA1c> by 1%')
        await expect(
          editor.getByRole('combobox', {
            name: m.OtherStudyAttributes.parameter,
            exact: true,
          })
        ).toHaveCount(2)
        await expect(
          editor.getByRole('combobox', {
            name: m.OtherStudyAttributes.null_flavor,
            exact: true,
          })
        ).toHaveCount(2)
        await expect(
          editor.getByRole('radiogroup', {
            name: m.OtherStudyAttributes.parameter_value,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(
          editor.getByRole('radio', { name: m._global.yes, exact: true })
        ).toBeChecked()
        await expect(
          editor.getByText(m.OtherStudyAttributes.required_attributes, {
            exact: true,
          })
        ).toBeVisible()
      }
      // A radio that has focus keeps it: the Yes/No radios are keyed by their value, not by their text.
      await o.setLanguage('ja')
      await editor
        .getByRole('radio', { name: JA._global.yes, exact: true })
        .focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          editor.getByRole('radio', { name: m._global.yes, exact: true })
        ).toBeFocused()
        await expect(
          editor.getByRole('radio', { name: m._global.yes, exact: true })
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await editor.locator('[data-cy="save-button"]').click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.name, `batchOtherAttributes:${STUDY_UID}`)
      assert.deepEqual(
        sent.data.map((row) => [
          row.method,
          row.content.ts_parameter_term_uid,
          row.content.parameter_value,
        ]),
        [
          ['PATCH', 'C_PINE_TS1', true],
          ['PATCH', 'C_PINE_TS2', 'Lower <HbA1c> by 1%'],
        ]
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.OtherStudyAttributes.edit_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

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

// PLAN-42: the panels of the Study Interventions page (the interventions overview, the study compounds and the
// study compound dosings), the add and edit dialogs they open (study compound, study compound dosing) and the study
// compound overview the compounds list links to. Rendered from the shipped English and Japanese catalogs with a
// synthetic PS-PINE-204 study, the real study compounds store and typed doubles of the APIs it and the dialogs read.
// Every value read from the server is drawn as read and escaped once (the fixtures carry markup-like text). A
// language change rewords what is on screen from what was already read: no new read, nothing sent, and choices,
// typed text, focus, the current step and open panels stay. The dialogs send what they sent before.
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
const AUTHOR = 'pine.author@example.org'
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
const INVESTIGATIONAL = {
  term_uid: 'CTTerm_ip',
  term_name: 'Investigational Product',
}
const PLACEBO = { term_uid: 'CTTerm_placebo', term_name: 'Placebo <pl>' }
const COMPARATIVE = { term_uid: 'CTTerm_cmp', term_name: 'Comparative <cm>' }
const NOT_APPLICABLE = { term_uid: 'C48660', term_name: 'Not Applicable <na>' }
const PINETIDE = {
  uid: 'Compound_pinetide',
  name: 'pinetide <pin>',
  definition: 'A synthetic <def> peptide',
}
const LONELY = { uid: 'Compound_lonely', name: 'lonely <ln>', definition: null }
const PREFERRED_ALIAS = {
  uid: 'CompoundAlias_1',
  name: 'PT-204 <al>',
  is_preferred_synonym: true,
}
const ALIASES = {
  Compound_pinetide: [
    PREFERRED_ALIAS,
    {
      uid: 'CompoundAlias_2',
      name: 'Pinetidum <lat>',
      is_preferred_synonym: false,
    },
    { uid: 'CompoundAlias_3', name: 'PT <ab>', is_preferred_synonym: false },
  ],
}
const DOSE_10 = { uid: 'NumericValue_10', value: 10, unit_label: 'mg' }
const PRODUCT = {
  uid: 'MedicinalProduct_1',
  name: 'Pinetide <mp> 10 mg tablet',
  compound: { uid: 'Compound_pinetide', name: 'pinetide <pin>' },
  dispenser: { term_uid: 'CTTerm_bottle', name: 'Bottle <bt>' },
  delivery_device: { term_uid: 'CTTerm_blister', name: 'Blister <bl>' },
  dose_values: [
    DOSE_10,
    { uid: 'NumericValue_20', value: 20, unit_label: 'mg' },
  ],
  dose_frequencies: [
    { term_uid: 'CTTerm_qd', name: 'Once daily <qd>' },
    { term_uid: 'CTTerm_bid', name: 'Twice daily' },
  ],
  pharmaceutical_products: [{ uid: 'PharmaceuticalProduct_1' }],
}
// The pharmaceutical product of the medicinal product, with one ingredient.
const PHARMA_PRODUCT = {
  uid: 'PharmaceuticalProduct_1',
  derived_name: 'Pinetide <pp> tablet',
  dosage_forms: [
    { term_name: 'Tablet <tb>' },
    { term_name: 'Film-coated tablet' },
  ],
  routes_of_administration: [{ term_name: 'Oral <or>' }],
  formulations: [
    {
      ingredients: [
        {
          uid: 'Ingredient_1',
          formulation_name: 'base',
          active_substance: {
            uid: 'ActiveSubstance_1',
            inn: 'pinetide <inn>',
            long_number: 'PT-0204-L',
            short_number: 'PT204',
            analyte_number: 'A-204',
            unii: {
              substance_unii: 'UNII204XYZ',
              pclass_name: 'Peptide <pc>',
              pclass_id: 'N0000175',
            },
          },
          strength: { value: 10, unit_label: 'mg' },
          half_life: { value: 12, unit_label: 'h' },
          lag_times: [
            { value: 1, unit_label: 'h', sdtm_domain_label: 'PC <pcd>' },
            { value: 2, unit_label: 'h', sdtm_domain_label: 'PP' },
          ],
        },
      ],
    },
  ],
}
const INGREDIENT_NAME = 'pinetide <inn> base (10 mg)'
const LAG_TIMES = ['1 h (PC <pcd>)', '2 h (PP)']

// The study compounds: pinetide with its product, a placebo without a compound (not applicable) and a comparator
// whose product is not yet chosen.
const SC1 = {
  study_compound_uid: 'StudyCompound_1',
  order: 1,
  type_of_treatment: INVESTIGATIONAL,
  reason_for_missing_null_value: null,
  compound: PINETIDE,
  compound_alias: PREFERRED_ALIAS,
  medicinal_product: PRODUCT,
  other_info: null,
  study_compound_dosing_count: 3,
}
const SC2 = {
  study_compound_uid: 'StudyCompound_2',
  order: 2,
  type_of_treatment: PLACEBO,
  reason_for_missing_null_value: NOT_APPLICABLE,
  compound: null,
  compound_alias: null,
  medicinal_product: null,
  other_info: 'Matching <mt> placebo',
  study_compound_dosing_count: 0,
}
const SC3 = {
  study_compound_uid: 'StudyCompound_3',
  order: 3,
  type_of_treatment: COMPARATIVE,
  reason_for_missing_null_value: null,
  compound: LONELY,
  compound_alias: {
    uid: 'CompoundAlias_9',
    name: 'LN-1 <lna>',
    is_preferred_synonym: false,
  },
  medicinal_product: null,
  other_info: null,
  // The count as the server sends it.
  study_compound_dosing_count: 0,
}
const COMPOUNDS = [SC1, SC2, SC3]
const element = (letter, order) => ({
  element_uid: `StudyElement_${letter}`,
  order,
  name: `Treatment ${letter} <e${letter.toLowerCase()}>`,
  short_name: `T${letter} <t${letter.toLowerCase()}>`,
  description: `Pinetide arm ${letter} <d${letter.toLowerCase()}>`,
  element_type: { term_uid: 'CTTerm_trt', term_name: 'Treatment <trt>' },
  element_subtype: { term_uid: 'CTTerm_act', term_name: 'Active <ac>' },
})
const ELEMENTS = [element('A', 1), element('B', 2), element('C', 3)]
const dosingOf = (compound) => ({
  study_compound_uid: compound.study_compound_uid,
  order: compound.order,
  type_of_treatment: compound.type_of_treatment,
  compound: compound.compound,
  compound_alias: compound.compound_alias,
  medicinal_product: compound.medicinal_product,
})
const dosing = (number, compound, elementIndex, fields) => ({
  study_compound_dosing_uid: `StudyCompoundDosing_${number}`,
  order: number,
  study_element: ELEMENTS[elementIndex],
  study_compound: dosingOf(compound),
  dose_value: null,
  free_text_dose_value: null,
  dose_value_label: null,
  dose_frequency: null,
  free_text_dose_frequency: null,
  dose_frequency_label: null,
  study_activity_instance: null,
  composition: null,
  ...fields,
})
const ACTIVITY_INSTANCE = {
  study_activity_instance_uid: 'StudyActivityInstance_1',
  activity_instance: { name: 'Pinetide dosing <ai>' },
  activity: { name: 'Dosing' },
}
// One dosing for each way the overview words a line: dose and frequency, dose only, frequency only, neither.
const DOSINGS = [
  dosing(1, SC1, 0, {
    dose_value: DOSE_10,
    dose_value_label: '10 mg',
    dose_frequency: { term_uid: 'CTTerm_qd', term_name: 'Once daily <qd>' },
    dose_frequency_label: 'Once daily <qd>',
    study_activity_instance: ACTIVITY_INSTANCE,
    composition: 'pinetide <inn> 100 mg',
  }),
  dosing(2, SC1, 1, {
    free_text_dose_value: '2 tablets <ft>',
    dose_value_label: '2 tablets <ft>',
  }),
  dosing(3, SC3, 0, {
    free_text_dose_frequency: 'As needed <prn>',
    dose_frequency_label: 'As needed <prn>',
  }),
  dosing(4, SC1, 2, {}),
]
const TERMS = {
  typeOfTreatment: [
    {
      term_uid: 'CTTerm_ip',
      sponsor_preferred_name: 'Investigational Product',
    },
    { term_uid: 'CTTerm_placebo', sponsor_preferred_name: 'Placebo <pl>' },
  ],
  elementTypes: [],
  frequency: [
    { term_uid: 'CTTerm_qd', sponsor_preferred_name: 'Once daily <qd>' },
    { term_uid: 'CTTerm_bid', sponsor_preferred_name: 'Twice daily' },
    { term_uid: 'CTTerm_qw', sponsor_preferred_name: 'Once weekly <qw>' },
  ],
}
const DOSE_UNITS = [
  { uid: 'UnitDefinition_PINE_mg', name: 'mg' },
  { uid: 'UnitDefinition_PINE_ug', name: 'ug <micro>' },
]
const audit = (row) => [
  {
    ...row,
    change_type: 'Create',
    start_date: '2026-11-02T10:00:00Z',
    end_date: null,
    author_username: AUTHOR,
  },
]
// Elements made from a value read from the server, if one were drawn as markup.
const TAGS = [
  'pl',
  'cm',
  'na',
  'pin',
  'def',
  'ln',
  'al',
  'lat',
  'ab',
  'lna',
  'mp',
  'bt',
  'bl',
  'qd',
  'pp',
  'tb',
  'or',
  'inn',
  'pc',
  'pcd',
  'mt',
  'ea',
  'eb',
  'ec',
  'ta',
  'tc',
  'da',
  'db',
  'dc',
  'trt',
  'ac',
  'ft',
  'prn',
  'ai',
  'qw',
  'de',
  'tw',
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], pending: {},
      flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/studies/:study_id/study_compounds/:id', name: 'StudyCompoundOverview', component: page },
    ] })
    // The stores live before a panel is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}, path = '/') {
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
      await router.replace(path)
      app.mount('#app')
    }
  `
  const panel = (file, props = '{}', path = '/') => `
    import { mount, on } from '/prelude.js'
    import Panel from '@/components/studies/${file}.vue'
    await mount(Panel, ${props}, '${path}')`
  const filledStore = `
    import { useStudiesCompoundsStore } from '@/stores/studies-compounds'
    useStudiesCompoundsStore().studyCompoundDosings = ${JSON.stringify(DOSINGS)}`
  // Page name: [module, flags].
  // holdCompounds / holdProducts: the read waits until the test answers it. refuseProductsOnce: the first product
  // read is refused. empty: the study has no compounds and no dosings. noNA: the study compounds offered to a
  // dosing are those with a compound. refuseCompound: the study compound overview's read is refused.
  const pages = {
    overview: [panel('InterventionOverview'), { holdProducts: true }],
    overviewLoading: [panel('InterventionOverview'), { holdCompounds: true }],
    overviewEmpty: [panel('InterventionOverview'), { empty: true }],
    overviewRefused: [
      panel('InterventionOverview'),
      { refuseProductsOnce: true },
    ],
    compounds: [panel('CompoundTable'), {}],
    dosings: [panel('CompoundDosingTable'), {}],
    compoundAdd: [
      panel('CompoundForm', `{ onClose: on('close'), onAdded: on('added') }`),
      {},
    ],
    compoundEdit: [
      panel(
        'CompoundForm',
        `{ studyCompound: ${JSON.stringify(SC2)}, onClose: on('close'), onAdded: on('added') }`
      ),
      {},
    ],
    dosingAdd: [
      panel('CompoundDosingForm', `{ onClose: on('close') }`),
      { noNA: true },
    ],
    dosingEdit: [
      filledStore +
        panel(
          'CompoundDosingForm',
          `{ studyCompoundDosingUid: 'StudyCompoundDosing_2', onClose: on('close') }`
        ),
      { noNA: true },
    ],
    studyCompound: [
      `import { mount } from '/prelude.js'
       import Overview from '@/components/studies/overviews/StudyCompoundOverview.vue'
       await mount(Overview, {}, '/studies/${STUDY_UID}/study_compounds/StudyCompound_1')`,
      {},
    ],
    studyCompoundRefused: [
      `import { mount } from '/prelude.js'
       import Overview from '@/components/studies/overviews/StudyCompoundOverview.vue'
       await mount(Overview, {}, '/studies/${STUDY_UID}/study_compounds/StudyCompound_1')`,
      { refuseCompound: true },
    ],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data), headers: {} })
    }
    // A read held until the test lets it answer (or refuses it).
    const held = (name, data) => {
      window.fixture.reads.push(name)
      return new Promise((resolve, reject) => {
        window.fixture.pending[name] = (refusal) =>
          refusal ? reject(new Error(refusal)) : resolve({ data: copy(data), headers: {} })
      })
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
      const compounds = () => flags().empty ? [] : ${JSON.stringify(COMPOUNDS)}
        .filter((item) => !flags().noNA || item.compound_alias)
      const dosings = () => flags().empty ? [] : ${JSON.stringify(DOSINGS)}
      const api = {
        getStudyCompounds: (uid, params) => (flags().holdCompounds ? held : read)('compounds',
          { items: compounds(), total: compounds().length }),
        getStudyCompoundDosings: (uid, params) => read('dosings', { items: dosings(), total: dosings().length }),
        getStudyCompound: (uid, id) => flags().refuseCompound ? refuse('compound:' + id)
          : read('compound:' + id, ${JSON.stringify(COMPOUNDS)}.find((item) => item.study_compound_uid === id)),
        getStudyCompoundsAuditTrail: () => read('compoundsAudit', []),
        getStudyCompoundAuditTrail: (uid, id) => read('compoundAudit:' + id, ${JSON.stringify(audit(SC1))}),
        getStudyCompoundDosingsAuditTrail: () => read('dosingsAudit', []),
        getStudyCompoundDosingAuditTrail: (uid, id) => read('dosingAudit:' + id, ${JSON.stringify(audit(DOSINGS[0]))}),
        deleteStudyCompound: (uid, id) => write('deleteStudyCompound', { uid, id }),
        deleteStudyCompoundDosing: (uid, id) => write('deleteStudyCompoundDosing', { uid, id }),
        selectStudyCompound: (uid, data) => write('selectStudyCompound', data,
          { ...data, study_compound_uid: 'StudyCompound_new' }),
        updateStudyCompound: (uid, id, data) => write('updateStudyCompound:' + id, data),
        addStudyCompoundDosing: (uid, data) => write('addStudyCompoundDosing', data),
        updateStudyCompoundDosing: (uid, id, data) => write('updateStudyCompoundDosing:' + id, data),
        getStudyActivityInstances: (uid, params) => read('activityInstances', { items: [${JSON.stringify(ACTIVITY_INSTANCE)}] }),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/arms': `${io}
      export default { getStudyElements: () => read('elements', { items: ${JSON.stringify(ELEMENTS)} }) }`,
    '@/api/concepts/compoundAliases': `${io}
      const aliases = ${JSON.stringify(ALIASES)}
      export default {
        getFiltered: (params) => read('aliases:' + params.filters.compound_uid.v[0],
          { items: aliases[params.filters.compound_uid.v[0]] ?? [] }),
        getObject: (uid) => read('alias:' + uid, Object.values(aliases).flat().find((a) => a.uid === uid) ?? {}),
      }`,
    '@/api/concepts/compounds': `${io}
      const compounds = ${JSON.stringify([PINETIDE, LONELY])}
      export default { getObject: (uid) => read('compound:' + uid, compounds.find((c) => c.uid === uid)) }`,
    '@/api/concepts/compoundsSimple': `${io}
      export default { getFiltered: () => read('compoundsSimple', { items: ${JSON.stringify(
        [
          { uid: PINETIDE.uid, name: PINETIDE.name },
          { uid: LONELY.uid, name: LONELY.name },
        ]
      )} }) }`,
    '@/api/concepts/medicinalProducts': `${io}
      const products = { ${JSON.stringify(PINETIDE.uid)}: [${JSON.stringify(PRODUCT)}] }
      export default {
        getFiltered: (params) => read('products:' + params.filters['compound.uid'].v[0],
          { items: products[params.filters['compound.uid'].v[0]] ?? [] }),
        getObject: (uid) => read('product:' + uid, ${JSON.stringify(PRODUCT)}),
      }`,
    '@/api/concepts/pharmaceuticalProducts': `${io}
      let refused = false
      export default {
        getObject: (uid) => {
          if (flags().refuseProductsOnce && !refused) {
            refused = true
            return refuse('pharmaProduct:' + uid)
          }
          return (flags().holdProducts ? held : read)('pharmaProduct:' + uid, ${JSON.stringify(PHARMA_PRODUCT)})
        },
      }`,
    '@/api/controlledTerminology/terms': `${io}
      const terms = ${JSON.stringify(TERMS)}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: terms[name] ?? [] }) }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    // The dosing form offers the units of the Dose Unit subset for a study specific dose.
    '@/api/units': `${io}
      export default { getBySubset: (subset) => read('units:' + subset, { items: ${JSON.stringify(DOSE_UNITS)} }) }`,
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
      }))`,
  }
  const cacheDir = await mkdtemp(
    join(tmpdir(), 'osb-study-interventions-test-')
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
        name: 'study-interventions-fixture',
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
        name: 'study-interventions-pages',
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
      if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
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
    const field = (text, scope = page) =>
      scope.getByLabel(text, { exact: true })
    // A select's input lies under its field: open the menu from the field and pick a choice by its text as read.
    const choose = async (input, text) => {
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
      focused: () => page.evaluate(() => document.activeElement?.value),
      field,
      choose,
      body: page.locator('[data-cy="form-body"]').first(),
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
      // No element was made from a value read from the server.
      injected: () =>
        page.evaluate(
          (tags) => document.querySelectorAll(tags.join(', ')).length,
          TAGS
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const radio = (scope, name) => scope.getByRole('radio', { name, exact: true })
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
// What a select shows as chosen (its input holds only what the reader types).
const selected = (input) =>
  input
    .locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
    )
    .locator('.v-autocomplete__selection-text')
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
const stepTitles = (body) => body.locator('.v-stepper-item__title')
const activeStep = (body) => body.locator('.v-window-item--active')
// The rows of the interventions overview: each cell's text, or the lines of the small tables inside it.
const overviewRows = (page) =>
  page.evaluate(() => {
    const table = document.querySelector('table.mt-4')
    const text = (node) => node.innerText.replace(/\s+/g, ' ').trim()
    return [
      ...table.querySelectorAll(':scope > thead > tr, :scope > tbody > tr'),
    ].map((tr) =>
      [...tr.children].map((cell) => {
        const inner = [...cell.querySelectorAll('td.no-border')]
        if (!inner.length) return text(cell)
        return inner.map((td) =>
          td.innerText
            .split('\n')
            .map((line) => line.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .join(' | ')
        )
      })
    )
  })

test('the Study Interventions page panels and dialogs read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders; the English the screens
  // showed stays exactly as it was (each row is what the code used to build).
  for (const [section, key, placeholders] of [
    [
      'InterventionOverview',
      'alias_with_preferred',
      ['{alias}', '{preferred}'],
    ],
    [
      'InterventionOverview',
      'dosing_dose_frequency',
      ['{element}', '{dose}', '{frequency}'],
    ],
    ['InterventionOverview', 'dosing_dose', ['{element}', '{dose}']],
    ['InterventionOverview', 'dosing_frequency', ['{element}', '{frequency}']],
    ['InterventionOverview', 'dosing_element', ['{element}']],
    ['InterventionOverview', 'product_terms', ['{product}', '{terms}']],
    ['InterventionOverview', 'labelled_value', ['{label}', '{value}']],
    ['StudyCompoundDosingForm', 'active_substance', []],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      JA[section][key].match(/\{\w+\}/g) ?? [],
      placeholders,
      `${section}.${key}`
    )
    assert.deepEqual(
      EN[section][key].match(/\{\w+\}/g) ?? [],
      placeholders,
      `${section}.${key}`
    )
  }
  const values = {
    alias: 'A',
    preferred: 'Yes',
    element: 'E1',
    dose: '10 mg',
    frequency: 'Daily',
    product: 'P',
    terms: 'T1, T2',
    label: 'Half-life',
    value: '12 h',
  }
  for (const [key, before] of [
    ['alias_with_preferred', 'A (Yes)'],
    ['dosing_dose_frequency', 'E1: 10 mg, Daily'],
    ['dosing_dose', 'E1: 10 mg,'],
    ['dosing_frequency', 'E1: Daily'],
    ['dosing_element', 'E1:'],
    ['product_terms', 'P · T1, T2'],
    ['labelled_value', 'Half-life: 12 h'],
  ])
    assert.equal(fill(EN.InterventionOverview[key], values), before, key)
  // Lists of values as read use the catalog's existing separator row (the one the study metadata lists use).
  assert.equal(EN.StudyMetadataSummary.value_separator, ', ')
  assert.equal(JA.StudyMetadataSummary.value_separator, '、')
  assert.equal(EN.StudyCompoundDosingForm.active_substance, 'Active Substance')

  await t.test(
    'interventions overview: row labels, aliases, dosing lines and the product details follow a language change; values as read',
    async () => {
      const o = await open('overview')
      const { page } = o
      const table = page.getByRole('table', {
        name: JA.InterventionOverview.table_caption,
      })
      await expect(table).toBeVisible()
      await expect(
        page.getByText('PT-204 <al>', { exact: false })
      ).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'aliases:Compound_lonely',
        'aliases:Compound_pinetide',
        'compounds',
        'dosings',
      ])
      const details = (m) => button(page, m.Workspace.product_details)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByRole('table', {
            name: m.InterventionOverview.table_caption,
          })
        ).toBeVisible()
        const yes = m._global.yes
        const no = m._global.no
        const o_ = m.InterventionOverview
        assert.deepEqual(await overviewRows(page), [
          ['', o_.study_compounds],
          [o_.first_col_title, 'pinetide <pin>', '', 'lonely <ln>'],
          [
            o_.compound_aliases,
            [
              fill(o_.alias_with_preferred, {
                alias: 'PT-204 <al>',
                preferred: yes,
              }),
              fill(o_.alias_with_preferred, {
                alias: 'Pinetidum <lat>',
                preferred: no,
              }),
              fill(o_.alias_with_preferred, {
                alias: 'PT <ab>',
                preferred: no,
              }),
            ],
            '',
            '',
          ],
          [o_.compound_def, 'A synthetic <def> peptide', '', ''],
          [o_.medicinal_product, 'Pinetide <mp> 10 mg tablet', '-', '-'],
          [
            o_.type_of_treatment,
            'Investigational Product',
            'Placebo <pl>',
            'Comparative <cm>',
          ],
          [o_.reason_for_missing, '', 'Not Applicable <na>', ''],
          [
            o_.compound_dosing,
            [
              fill(o_.dosing_dose_frequency, {
                element: 'TA <ta>',
                dose: '10 mg',
                frequency: 'Once daily <qd>',
              }),
              fill(o_.dosing_dose, {
                element: 'TB <tb>',
                dose: '2 tablets <ft>',
              }),
              fill(o_.dosing_element, { element: 'TC <tc>' }),
            ],
            '',
            [
              fill(o_.dosing_frequency, {
                element: 'TA <ta>',
                frequency: 'As needed <prn>',
              }),
            ],
          ],
          [o_.dispensed_in, 'Bottle <bt>', '', ''],
          [o_.delivery_device, 'Blister <bl>', '', ''],
          [m.Workspace.product_details],
        ])
        await expect(details(m)).toHaveAttribute('aria-expanded', 'false')
      }
      assert.equal((await o.reads()).length, count)

      // The product details: while they are read, a status says so in the reader's language.
      await o.setLanguage('ja')
      await details(JA).click()
      await expect(details(JA)).toHaveAttribute('aria-expanded', 'true')
      const status = page.getByRole('status')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(status.locator('.d-sr-only')).toHaveText(m._global.loading)
        await expect(status.locator('[aria-hidden="true"]')).toHaveText('…')
      }
      await o.answer('pharmaProduct:PharmaceuticalProduct_1')
      await expect(status).toHaveCount(0)
      const detailsRead = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const o_ = m.InterventionOverview
        const rows = (await overviewRows(page)).slice(-3)
        assert.deepEqual(rows, [
          [
            o_.pharmaceutical_dosage_form,
            fill(o_.product_terms, {
              product: 'Pinetide <pp> tablet',
              terms: list(m, ['Tablet <tb>', 'Film-coated tablet']),
            }),
            '',
            '',
          ],
          [
            o_.route_of_admin,
            fill(o_.product_terms, {
              product: 'Pinetide <pp> tablet',
              terms: 'Oral <or>',
            }),
            '',
            '',
          ],
          [
            o_.active_substances,
            [
              [
                INGREDIENT_NAME,
                fill(o_.labelled_value, { label: o_.half_life, value: '12 h' }),
                fill(o_.labelled_value, {
                  label: o_.lag_time,
                  value: list(m, LAG_TIMES),
                }),
                fill(o_.labelled_value, {
                  label: o_.analyte_number,
                  value: 'A-204',
                }),
                fill(o_.labelled_value, {
                  label: o_.compound_number_long,
                  value: 'PT-0204-L',
                }),
                fill(o_.labelled_value, {
                  label: o_.compound_number_short,
                  value: 'PT204',
                }),
                fill(o_.labelled_value, {
                  label: o_.inn,
                  value: 'pinetide <inn>',
                }),
              ].join(' | '),
            ],
            '',
            '',
          ],
        ])
        // Each label is drawn in bold, apart from its value.
        await expect(
          page
            .locator('tbody.ingredient span')
            .filter({ hasText: exactly(o_.half_life) })
        ).toHaveCount(1)
        await expect(details(m)).toHaveAttribute('aria-expanded', 'true')
      }
      assert.equal((await o.reads()).length, detailsRead)
      // Closing and opening again reads nothing more.
      await details(EN).click()
      await expect(details(EN)).toHaveAttribute('aria-expanded', 'false')
      await details(EN).click()
      assert.equal((await o.reads()).length, detailsRead)
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    "interventions overview: waiting, empty and a refused product read are said in the reader's language",
    async () => {
      // While the study compounds are read: Vuetify's own loading text follows the language.
      const loading = await open('overviewLoading')
      for (const [language, m] of LANGUAGES) {
        await loading.setLanguage(language)
        await expect(
          loading.page.getByRole('alert', {
            name: language === 'ja' ? 'ロード中...' : 'Loading...',
          })
        ).toBeVisible()
        await expect(
          loading.page.getByText(
            m.InterventionOverview.no_intervention_selected
          )
        ).toHaveCount(0)
      }
      await loading.answer('compounds')
      await expect(loading.page.getByRole('alert')).toHaveCount(0)
      await expect(
        loading.page.getByText('pinetide <pin>').first()
      ).toBeVisible()
      assert.deepEqual(loading.errors, [])

      // No study compound yet.
      const empty = await open('overviewEmpty')
      for (const [language, m] of LANGUAGES) {
        await empty.setLanguage(language)
        await expect(
          empty.page.getByText(
            m.InterventionOverview.no_intervention_selected,
            {
              exact: true,
            }
          )
        ).toBeVisible()
        await expect(empty.page.getByRole('table')).toHaveCount(0)
      }
      assert.deepEqual(empty.errors, [])

      // A product read is refused: the alert and its retry follow the language; retrying reads it again.
      const o = await open('overviewRefused')
      const { page } = o
      await button(page, JA.Workspace.product_details).click()
      const alert = page.getByRole('alert')
      await expect(alert).toBeVisible()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(alert).toContainText(m.Workspace.detail_unavailable)
        await expect(button(alert, m._global.retry)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      await o.setLanguage('ja')
      await button(alert, JA._global.retry).click()
      await expect(alert).toHaveCount(0)
      await expect
        .poll(async () =>
          (await o.reads()).filter(
            (r) => r === 'pharmaProduct:PharmaceuticalProduct_1'
          )
        )
        .toHaveLength(2)
      await expect(
        page.getByText(
          fill(JA.InterventionOverview.product_terms, {
            product: 'Pinetide <pp> tablet',
            terms: 'Oral <or>',
          }),
          { exact: true }
        )
      ).toBeVisible()
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study compounds: columns, the named add button, row actions, the delete prompts and the history follow a language change',
    async () => {
      const o = await open('compounds')
      const { page } = o
      await expect(
        dataTable(page).getByText('pinetide <pin>').filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = m.StudyCompoundTable
        for (const title of [
          s.type_of_treatment,
          s.reason_for_missing,
          s.compound,
          s.compound_alias,
          s.medicinal_product,
          s.dose_frequency,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        assert.deepEqual(await column(page, s.compound), [
          'pinetide <pin>',
          '',
          'lonely <ln>',
        ])
        assert.deepEqual(await column(page, s.type_of_treatment), [
          'Investigational Product',
          'Placebo <pl>',
          'Comparative <cm>',
        ])
        assert.deepEqual(await column(page, s.reason_for_missing), [
          '',
          'Not Applicable <na>',
          '',
        ])
        // The product's frequencies as read, listed for the reader's language.
        assert.deepEqual(await column(page, s.dose_frequency), [
          list(m, ['Once daily <qd>', 'Twice daily']),
          '',
          '',
        ])
        await expect(button(page, m.StudyCompoundForm.add_title)).toBeEnabled()
        await openActions(page, 'pinetide', m)
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // Removing: the compound's name as read, with the number of its dosings; a study compound without a compound
      // has a prompt of its own.
      for (const [text, message] of [
        [
          'pinetide',
          (m) =>
            fill(m.StudyCompoundTable.confirm_delete_cascade, {
              compound: 'pinetide <pin>',
              compoundDosings: 3,
            }),
        ],
        [
          'lonely',
          (m) =>
            fill(m.StudyCompoundTable.confirm_delete, {
              compound: 'lonely <ln>',
            }),
        ],
        ['Placebo', (m) => m.StudyCompoundTable.confirm_delete_na],
      ]) {
        for (const [language, m] of [
          ['ja', JA],
          ['en', EN],
        ]) {
          await o.setLanguage(language)
          await chooseAction(page, text, m, m._global.delete)
          const prompt = dialog(page)
          await expect(prompt.locator('.dialogText')).toHaveText(
            exactly(message(m))
          )
          await button(prompt, m._global.cancel).click()
          await expect(prompt).toBeHidden()
        }
      }
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await chooseAction(page, 'lonely', JA, JA._global.delete)
      await button(dialog(page), JA._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).at(-1)?.name)
        .toBe('deleteStudyCompound')
      assert.deepEqual((await o.writes()).at(-1).data, {
        uid: STUDY_UID,
        id: 'StudyCompound_3',
      })
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyCompoundTable.delete_compound_success)

      // A study compound's history: the title carries its uid as read; the columns follow the language.
      await chooseAction(page, 'pinetide', JA, JA._global.history)
      const history = dialog(page)
      const title = (m) =>
        exactly(
          fill(m.StudyCompoundTable.study_compound_history_title, {
            studyCompoundUid: 'StudyCompound_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(title(JA))
      const historyReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(title(m))
        for (const name of [
          m.StudyCompoundTable.compound,
          m.StudyCompoundTable.medicinal_product,
          m.HistoryTable.change_type,
        ])
          await expect(header(history, name), name).toHaveCount(1)
        assert.deepEqual(await column(history, m.StudyCompoundTable.compound), [
          'pinetide <pin>',
        ])
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study compound dosings: columns, Yes/No of the preferred alias (also in an open history), actions and the delete prompt follow a language change',
    async () => {
      const o = await open('dosings')
      const { page } = o
      await expect(
        dataTable(page).getByText('Treatment A <ea>').first()
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = m.StudyCompoundDosingTable
        for (const title of [
          s.element,
          s.compound,
          s.medicinal_product,
          s.compound_alias,
          s.preferred_alias,
          s.dose_value,
          s.dose_frequency,
          s.dose_collection_activity_instance,
          s.composition,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        assert.deepEqual(await column(page, s.element), [
          'Treatment A <ea>',
          'Treatment B <eb>',
          'Treatment A <ea>',
          'Treatment C <ec>',
        ])
        assert.deepEqual(await column(page, s.preferred_alias), [
          m._global.yes,
          m._global.yes,
          m._global.no,
          m._global.yes,
        ])
        assert.deepEqual(await column(page, s.dose_value), [
          '10 mg',
          '2 tablets <ft>',
          '',
          '',
        ])
        assert.deepEqual(await column(page, s.dose_frequency), [
          'Once daily <qd>',
          '',
          'As needed <prn>',
          '',
        ])
        assert.deepEqual(
          await column(page, s.dose_collection_activity_instance),
          ['Pinetide dosing <ai>', '', '', '']
        )
        await expect(
          button(page, m.StudyCompoundDosingForm.add_title)
        ).toBeEnabled()
        await openActions(page, 'Treatment B', m)
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m._global.delete,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // Removing: the element and the compound alias as read.
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await o.setLanguage(language)
        await chooseAction(page, 'Treatment B', m, m._global.delete)
        const prompt = dialog(page)
        await expect(prompt.locator('.dialogText')).toHaveText(
          exactly(
            fill(m.StudyCompoundDosingTable.confirm_delete, {
              element: 'Treatment B <eb>',
              compound: 'PT-204 <al>',
            })
          )
        )
        await button(prompt, m._global.cancel).click()
        await expect(prompt).toBeHidden()
      }
      assert.deepEqual(await o.writes(), [])

      // A dosing's history: the title carries its uid as read; the columns and the Yes/No of the preferred alias
      // follow a language change while it is open, with no new read.
      await o.setLanguage('ja')
      await chooseAction(page, 'Pinetide dosing', JA, JA._global.history)
      const history = dialog(page)
      const title = (m) =>
        exactly(
          fill(m.StudyCompoundDosingTable.study_compound_dosing_history_title, {
            studyCompoundDosingUid: 'StudyCompoundDosing_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(title(JA))
      const historyReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(title(m))
        assert.deepEqual(
          await column(history, m.StudyCompoundDosingTable.preferred_alias),
          [m._global.yes]
        )
        assert.deepEqual(
          await column(history, m.StudyCompoundDosingTable.dose_value),
          ['10 mg']
        )
        await expect(header(history, m.HistoryTable.change_type)).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyReads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      await o.setLanguage('ja')
      await chooseAction(page, 'Treatment C', JA, JA._global.delete)
      await button(dialog(page), JA._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).at(-1)?.name)
        .toBe('deleteStudyCompoundDosing')
      assert.deepEqual((await o.writes()).at(-1).data, {
        uid: STUDY_UID,
        id: 'StudyCompoundDosing_4',
      })
      await expect
        .poll(async () => (await o.notices()).at(-1)?.msg)
        .toBe(JA.StudyCompoundDosingTable.delete_success)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add a study compound: steps, messages, the compound and product details and the warnings follow a language change; the request is as before',
    async () => {
      const o = await open('compoundAdd')
      const { page, body, field, choose } = o
      const steps = (m) => [
        m.StudyCompoundForm.step1_title,
        m.StudyCompoundForm.step2_title,
        m.StudyCompoundForm.step3_title,
      ]
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyCompoundForm.add_title
      )
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyCompoundForm.add_title
        )
        await expect(stepTitles(body)).toHaveText(steps(m))
        await expect(
          field(m.StudyCompoundForm.type_of_treatment, body)
        ).toBeVisible()
        await expect(
          body.getByRole('checkbox', {
            name: m._global.not_applicable,
            exact: true,
          })
        ).toBeVisible()
        await expect(button(body, m._global.online_help).first()).toBeVisible()
        for (const name of [m._global.cancel, m._global.continue])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // No type of treatment: the message follows the language.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      const treatment = (m) =>
        field(m.StudyCompoundForm.type_of_treatment, body)
      await expect(treatment(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(treatment(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(stepTitles(body)).toHaveText(steps(m))
      }
      await choose(treatment(EN), 'Investigational Product')
      await button(body, EN._global.continue).click()

      // The compound step: a compound without aliases or products is warned about in the reader's language.
      const step = activeStep(body)
      const compound = (m) => field(m.StudyCompoundForm.compound, step)
      await expect(compound(EN)).toBeVisible()
      await choose(compound(EN), 'lonely <ln>')
      const alerts = step.locator('.v-alert')
      await expect(alerts).toHaveCount(2)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(alerts).toHaveText([
          m.StudyCompoundForm.compound_no_preferred_synonym,
          m.StudyCompoundForm.compound_no_medicinal_product,
        ])
        await expect(
          field(m.StudyCompoundForm.preferred_alias, step)
        ).toHaveValue('-')
      }

      // pinetide: its aliases and its product's details as read; the other aliases are listed for the language.
      await o.setLanguage('ja')
      await choose(compound(JA), 'pinetide <pin>')
      await expect(alerts).toHaveCount(0)
      await expect(
        selected(field(JA.StudyCompoundForm.compound_alias, step))
      ).toHaveText('PT-204 <al>')
      // The product's name with its frequencies is built from the values as read; it is also part of the request,
      // so it reads the same in both languages.
      const productName =
        'Pinetide <mp> 10 mg tablet (Once daily <qd>, Twice daily)'
      await choose(
        field(JA.StudyCompoundForm.medicinal_product, step),
        productName
      )
      await expect(field(JA.StudyCompoundForm.dispensed_in, step)).toHaveValue(
        'Bottle <bt>'
      )
      const substance = step.locator('.v-card').filter({
        has: page.locator('.v-card-subtitle'),
      })
      await expect(substance).toHaveCount(1)
      const detailsReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText(steps(m))
        for (const [label, value] of [
          [m.StudyCompoundForm.compound, 'pinetide <pin>'],
          [m.StudyCompoundForm.compound_alias, 'PT-204 <al>'],
          [m.StudyCompoundForm.medicinal_product, productName],
        ])
          await expect(selected(field(label, step)), label).toHaveText(value)
        for (const [label, value] of [
          [m.StudyCompoundForm.preferred_alias, 'PT-204 <al>'],
          [
            m.StudyCompoundForm.other_aliases,
            list(m, ['Pinetidum <lat>', 'PT <ab>']),
          ],
          [
            m.StudyCompoundForm.compound_definition,
            'A synthetic <def> peptide',
          ],
          [m.StudyCompoundForm.dispensed_in, 'Bottle <bt>'],
          [m.StudyCompoundForm.device, 'Blister <bl>'],
        ])
          await expect(field(label, step), label).toHaveValue(value)
        await expect(substance.locator('.v-card-subtitle')).toHaveText(
          m.StudyCompoundForm.active_substance
        )
        for (const [label, value] of [
          [m.ActiveSubstance.inn, 'pinetide <inn>'],
          [m.ActiveSubstance.analyte_number, 'A-204'],
          [m.ActiveSubstance.long_number, 'PT-0204-L'],
          [m.ActiveSubstance.short_number, 'PT204'],
          [m.CompoundAliasForm.substance, 'UNII204XYZ'],
          [
            m.CompoundAliasForm.pharmacological_class,
            'Peptide <pc> (N0000175)',
          ],
        ])
          await expect(field(label, substance), label).toHaveValue(value)
      }
      assert.equal((await o.reads()).length, detailsReads)
      await button(body, EN._global.continue).click()

      // Other information: typed text and focus stay through a language change.
      const other = (m) => field(m.StudyCompoundForm.other, activeStep(body))
      await other(EN).fill('Dose escalation <de>')
      await other(EN).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText(steps(m))
        await expect(other(m)).toHaveValue('Dose escalation <de>')
        assert.equal(await o.focused(), 'Dose escalation <de>')
        for (const name of [m._global.previous, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [added] = await o.writes()
      assert.equal(added.name, 'selectStudyCompound')
      assert.equal(added.data.type_of_treatment_uid, 'CTTerm_ip')
      assert.equal(added.data.medicinal_product_uid, 'MedicinalProduct_1')
      assert.equal(added.data.compound_alias_uid, 'CompoundAlias_1')
      assert.equal(added.data.other_info, 'Dose escalation <de>')
      assert.equal(added.data.medicinalProduct.name, productName)
      assert.equal(added.data.reason_for_missing_null_value_uid, undefined)
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyCompoundForm.add_success])
      await expect.poll(() => o.events()).toEqual(['added', 'close'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit a study compound without a compound: one step, the not-applicable choice and the request as before',
    async () => {
      const o = await open('compoundEdit')
      const { body, field } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyCompoundForm.edit_title
      )
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyCompoundForm.edit_title
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyCompoundForm.step1_title,
        ])
        await expect(
          selected(field(m.StudyCompoundForm.type_of_treatment, body))
        ).toHaveText('Placebo <pl>')
        await expect(
          body.getByRole('checkbox', {
            name: m._global.not_applicable,
            exact: true,
          })
        ).toBeChecked()
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [updated] = await o.writes()
      assert.equal(updated.name, 'updateStudyCompound:StudyCompound_2')
      assert.equal(updated.data.type_of_treatment_uid, 'CTTerm_placebo')
      assert.equal(updated.data.reason_for_missing_null_value_uid, 'C48660')
      assert.equal(updated.data.other_info, 'Matching <mt> placebo')
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyCompoundForm.update_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add a study compound dosing: steps, messages, the element and compound details and the dose choices follow a language change; the request is as before',
    async () => {
      const o = await open('dosingAdd')
      const { page, body, field, choose } = o
      const steps = (m) => [
        m.StudyCompoundDosingForm.step1_title,
        m.StudyCompoundDosingForm.step2_title,
        m.StudyCompoundDosingForm.step3_title,
      ]
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyCompoundDosingForm.add_title
      )
      const element = (m) => field(m.StudyCompoundDosingForm.element, body)
      await expect(element(JA)).toBeVisible()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyCompoundDosingForm.add_title
        )
        await expect(stepTitles(body)).toHaveText(steps(m))
        await expect(element(m)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // No element: the message follows the language.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      await expect(element(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(element(m)).toHaveAccessibleDescription(m._errors.required)
      }
      await choose(element(EN), 'Treatment A <ea>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyCompoundDosingForm
        for (const [label, value] of [
          [f.element_order, '1'],
          [f.element_type, 'Treatment <trt>'],
          [f.element_subtype, 'Active <ac>'],
          [f.element_name, 'Treatment A <ea>'],
          [f.element_short_name, 'TA <ta>'],
          [f.element_description, 'Pinetide arm A <da>'],
        ])
          await expect(field(label, body), label).toHaveValue(value)
      }
      await button(body, EN._global.continue).click()

      // The compound step: the study compounds as read; one without a product says so in the reader's language.
      const step = () => activeStep(body)
      const compound = (m) => field(m.StudyCompoundDosingForm.compound, step())
      await expect(compound(EN)).toBeVisible()
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await o.setLanguage(language)
        await compound(m)
          .locator(
            'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
          )
          .click()
        const options = page.locator('.v-overlay--active .v-list-item')
        await expect(options).toHaveCount(2)
        await expect(options.locator('.v-list-item-title')).toHaveText([
          '#1 PT-204 <al>',
          '#3 LN-1 <lna>',
        ])
        await expect(options.locator('.v-list-item-subtitle')).toHaveText([
          'Pinetide <mp> 10 mg tablet',
          m.StudyCompoundDosingForm.no_product_name,
        ])
        await options.first().click()
      }
      const substance = step()
        .locator('.v-card')
        .filter({
          has: page.locator('.v-card-subtitle'),
        })
      await expect(substance).toHaveCount(1)
      const compoundReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyCompoundDosingForm
        for (const [label, value] of [
          [f.compound_order, '1'],
          [f.type_of_treatment, 'Investigational Product'],
          [f.compound_name, 'pinetide <pin>'],
          [f.compound_alias_name, 'PT-204 <al>'],
        ])
          await expect(field(label, step()), label).toHaveValue(value)
        const preferred = step().getByRole('radiogroup', {
          name: m.StudyCompoundForm.is_preferred_synonym,
          exact: true,
        })
        await expect(radio(preferred, m._global.yes)).toBeChecked()
        await expect(substance.locator('.v-card-subtitle')).toHaveText(
          f.active_substance
        )
        for (const [label, value] of [
          [m.ActiveSubstance.inn, 'pinetide <inn>'],
          [m.ActiveSubstance.analyte_number, 'A-204'],
          [m.CompoundAliasForm.substance, 'UNII204XYZ'],
          [m.CompoundAliasForm.pharmacological_class, 'Peptide <pc>'],
        ])
          await expect(field(label, substance), label).toHaveValue(value)
      }
      assert.equal((await o.reads()).length, compoundReads)
      await button(body, EN._global.continue).click()

      // The dosing step: the dose value sources, the dose value, the frequencies grouped under headers in the
      // reader's language, the default composition (as the form builds it, sent as data) and typed text that stays.
      // Since OpenStudyBuilder 2.12.0 the dose value has three sources under a "Dose value" heading (its radio group
      // carries no name of its own) and the frequency is chosen from the library only.
      const valueSources = () =>
        step().locator('[data-cy="dose-value-source"]').getByRole('radiogroup')
      await choose(
        field(EN.StudyCompoundDosingForm.dose_value, step()),
        '10 mg'
      )
      await expect(
        field(EN.StudyCompoundDosingForm.composition, step())
      ).toHaveValue('pinetide <inn> 100 mg')
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await o.setLanguage(language)
        await field(m.StudyCompoundDosingForm.dose_frequency, step())
          .locator(
            'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
          )
          .click()
        await expect(
          page.locator('.v-overlay--active .v-list-subheader')
        ).toHaveText([
          m.StudyCompoundDosingForm.medicinal_product_frequencies_header,
          m.StudyCompoundDosingForm.other_frequencies_header,
        ])
        await expect(
          page.locator('.v-overlay--active .v-list-item-title')
        ).toHaveText(['Once daily <qd>', 'Twice daily', 'Once weekly <qw>'])
        await page
          .locator('.v-overlay--active .v-list-item')
          .filter({ hasText: exactly('Twice daily') })
          .click()
      }
      // The composition typed again as the form built it: the typed text and the focus stay.
      const composition = (m) =>
        field(m.StudyCompoundDosingForm.composition, step())
      await composition(EN).fill('pinetide <inn> 100 mg')
      await composition(EN).focus()
      const dosingReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyCompoundDosingForm
        await expect(stepTitles(body)).toHaveText(steps(m))
        await expect(
          radio(valueSources(), f.dose_value_from_library)
        ).toBeChecked()
        await expect(
          radio(valueSources(), f.dose_value_study_specific_library_unit)
        ).not.toBeChecked()
        await expect(
          radio(valueSources(), f.dose_value_study_specific_free_text)
        ).not.toBeChecked()
        await expect(selected(field(f.dose_value, step()))).toHaveText('10 mg')
        await expect(selected(field(f.dose_frequency, step()))).toHaveText(
          'Twice daily'
        )
        await expect(composition(m)).toHaveValue('pinetide <inn> 100 mg')
        assert.equal(await o.focused(), 'pinetide <inn> 100 mg')
        await expect(
          field(f.dose_collection_activity_instance, step())
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, dosingReads)
      await choose(
        field(
          EN.StudyCompoundDosingForm.dose_collection_activity_instance,
          step()
        ),
        'Pinetide dosing <ai>'
      )
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [added] = await o.writes()
      assert.equal(added.name, 'addStudyCompoundDosing')
      assert.equal(added.data.study_element_uid, 'StudyElement_A')
      assert.equal(added.data.study_compound_uid, 'StudyCompound_1')
      assert.equal(added.data.dose_value_uid, 'NumericValue_10')
      assert.equal(added.data.free_text_dose_value, null)
      assert.equal(added.data.dose_frequency_uid, 'CTTerm_bid')
      assert.equal(added.data.free_text_dose_frequency, null)
      assert.equal(added.data.composition, 'pinetide <inn> 100 mg')
      assert.equal(
        added.data.study_activity_instance_uid,
        'StudyActivityInstance_1'
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyCompoundDosingForm.add_success])
      await expect.poll(() => o.events()).toEqual(['close'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit a study compound dosing: the title, steps and the free text dose follow a language change; the request is as before',
    async () => {
      const o = await open('dosingEdit')
      const { body, field } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyCompoundDosingForm.edit_title
      )
      await expect(
        selected(field(JA.StudyCompoundDosingForm.element, body))
      ).toHaveText('Treatment B <eb>')
      // The edit dialog lets the reader open any step.
      await stepTitles(body).nth(2).click()
      const step = activeStep(body)
      const free = (m) =>
        field(m.StudyCompoundDosingForm.free_text_dose_value, step)
      await expect(free(JA)).toHaveValue('2 tablets <ft>')
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyCompoundDosingForm
        await expect(body.locator('.dialog-title')).toHaveText(f.edit_title)
        await expect(stepTitles(body)).toHaveText([
          f.step1_title,
          f.step2_title,
          f.step3_title,
        ])
        const valueSource = step
          .locator('[data-cy="dose-value-source"]')
          .getByRole('radiogroup')
        await expect(
          radio(valueSource, f.dose_value_study_specific_free_text)
        ).toBeChecked()
        await expect(free(m)).toHaveValue('2 tablets <ft>')
      }
      assert.equal((await o.reads()).length, before)
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [updated] = await o.writes()
      assert.equal(
        updated.name,
        'updateStudyCompoundDosing:StudyCompoundDosing_2'
      )
      assert.equal(updated.data.study_element_uid, 'StudyElement_B')
      assert.equal(updated.data.study_compound_uid, 'StudyCompound_1')
      assert.equal(updated.data.dose_value_uid, null)
      assert.equal(updated.data.free_text_dose_value, '2 tablets <ft>')
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyCompoundDosingForm.update_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study compound overview: labels follow a language change, lists of values as read are listed for the language; a refused read is said',
    async () => {
      const o = await open('studyCompound')
      const { page } = o
      await expect(page.getByText('Pinetide <mp> 10 mg tablet')).toBeVisible()
      await expect(page.getByText(INGREDIENT_NAME)).toBeVisible()
      const before = await o.settled()
      // Each label with the value drawn under it.
      const valueOf = (label) =>
        page
          .locator('.text-body-3')
          .filter({ hasText: exactly(label) })
          .first()
          .locator('xpath=following-sibling::div[1]')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(m.StudyCompoundTable.study_compound)
        )
        await expect(button(page, m._global.close)).toBeVisible()
        for (const [label, value] of [
          [m.StudyCompoundTable.compound, 'pinetide <pin>'],
          [m.StudyCompoundTable.type_of_treatment, 'Investigational Product'],
          [m.MedicinalProduct.medicinal_product, 'Pinetide <mp> 10 mg tablet'],
          [m.MedicinalProduct.dose, list(m, ['10 mg', '20 mg'])],
          [
            m.MedicinalProduct.frequency,
            list(m, ['Once daily <qd>', 'Twice daily']),
          ],
          [m.MedicinalProduct.delivery_device, 'Blister <bl>'],
          [m.MedicinalProduct.dispenser, 'Bottle <bt>'],
          [m.PharmaceuticalProduct.title, 'PharmaceuticalProduct_1'],
          [
            m.PharmaceuticalProduct.dosage_form,
            list(m, ['Tablet <tb>', 'Film-coated tablet']),
          ],
          [m.PharmaceuticalProduct.route_of_administration, 'Oral <or>'],
          [m.Formulation.active_substance, INGREDIENT_NAME],
          [m.Formulation.strength, '10 mg'],
          [m.Formulation['half-life'], '12 h'],
          [m.Formulation.lag_times, list(m, LAG_TIMES)],
        ])
          await expect(valueOf(label), label).toHaveText(exactly(value))
      }
      assert.equal((await o.reads()).length, before)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      const refused = await open('studyCompoundRefused')
      for (const [language, m] of LANGUAGES) {
        await refused.setLanguage(language)
        await expect(refused.page.getByRole('alert')).toHaveText(
          exactly(m.Workspace.detail_unavailable)
        )
        await expect(refused.page.locator('.page-title')).toHaveText(
          exactly(m.StudyCompoundTable.study_compound)
        )
      }
      assert.deepEqual(await refused.reads(), ['compound:StudyCompound_1'])
      assert.deepEqual(refused.errors, [])
    }
  )
})

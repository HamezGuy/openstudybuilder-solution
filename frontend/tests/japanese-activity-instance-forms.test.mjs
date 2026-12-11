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

// PLAN-42: the activity instance wizard (add an instance, edit an instance, edit its groupings, edit its
// attributes), the fields and the term chooser it draws with, its stepper frame (HorizontalStepperForm), the
// dialog shown when the wizard is switched off, the instance linking dialog and its instance picker, rendered
// from the shipped English and Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the
// library API. Values read from the server are drawn exactly as read and escaped once; what the dialogs send is
// what they sent before (the default change descriptions stay English); a language change rewords the open
// dialog, including a validation message already shown, from what it already read: no new read, nothing sent,
// and typed text, choices, the current step and focus stay.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const fill = (message, values) =>
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))

const GROUP = { uid: 'ActivityGroup_PINE_1', name: 'Laboratory 検査' }
const SUBGROUP = {
  uid: 'ActivitySubGroup_PINE_1',
  name: 'Haematology <i>panel</i>',
}
const GROUP_2 = { uid: 'ActivityGroup_PINE_2', name: 'Vital signs & "PINE"' }
const SUBGROUP_2 = {
  uid: 'ActivitySubGroup_PINE_2',
  name: 'Anthropometry <b>x</b>',
}
const GROUP_3 = { uid: 'ActivityGroup_PINE_3', name: 'Retired group' }
const SUBGROUP_3 = { uid: 'ActivitySubGroup_PINE_3', name: 'Retired <panel>' }
const grouping = (group, subgroup) => ({
  activity_group_uid: group.uid,
  activity_group_name: group.name,
  activity_subgroup_uid: subgroup.uid,
  activity_subgroup_name: subgroup.name,
})
const ACTIVITY = {
  uid: 'Activity_PINE_101',
  name: 'Haemoglobin <b>A1c</b> & "PINE"',
  library_name: 'Sponsor',
  status: 'Final',
  version: '3.0',
  is_data_collected: true,
  activity_groupings: [grouping(GROUP, SUBGROUP)],
  activity_instances: [
    { uid: 'ActivityInstance_PINE_1', name: 'HbA1c <PINE> blood' },
  ],
}
const OTHER_ACTIVITY = {
  uid: 'Activity_PINE_102',
  name: 'Body weight <kg>',
  library_name: 'Sponsor',
  status: 'Final',
  version: '1.0',
  is_data_collected: true,
  activity_groupings: [grouping(GROUP_2, SUBGROUP_2)],
  activity_instances: [],
}
const NUMERIC = {
  uid: 'ActivityInstanceClass_PINE_NF',
  name: 'NumericFindings',
}
const EVENTS = { uid: 'ActivityInstanceClass_PINE_EV', name: 'Events' }
const DATASETS = [
  { uid: NUMERIC.uid, name: NUMERIC.name, datasets: ['LB', 'VS'] },
  { uid: EVENTS.uid, name: EVENTS.name, datasets: ['AE'] },
]
const DOMAIN_TERMS = [
  {
    term_uid: 'C_DOMAIN_LB',
    submission_value: 'LB',
    sponsor_preferred_name: 'Laboratory Test Results',
  },
  {
    term_uid: 'C_DOMAIN_VS',
    submission_value: 'VS',
    sponsor_preferred_name: 'Vital Signs <PINE>',
  },
  {
    term_uid: 'C_DOMAIN_AE',
    submission_value: 'AE',
    sponsor_preferred_name: 'Adverse Events',
  },
]
const AIC = {
  domain: { uid: 'AIC_PINE_DOMAIN', name: 'domain', display_name: 'Domain' },
  testName: {
    uid: 'AIC_PINE_TESTNAME',
    name: 'test_name',
    display_name: 'Test <name>',
  },
  testCode: {
    uid: 'AIC_PINE_TESTCODE',
    name: 'test_code',
    display_name: 'Test code',
  },
  unitDimension: {
    uid: 'AIC_PINE_UNITDIM',
    name: 'unit_dimension',
    display_name: 'Unit <dimension>',
    is_adam_param_specific_enabled: true,
  },
  standardUnit: {
    uid: 'AIC_PINE_STDUNIT',
    name: 'standard_unit',
    display_name: 'Standard unit',
    is_adam_param_specific_enabled: true,
  },
  category: {
    uid: 'AIC_PINE_CAT',
    name: 'finding_category',
    display_name: 'Category',
  },
  specimen: {
    uid: 'AIC_PINE_SPEC',
    name: 'specimen',
    display_name: 'Specimen <type>',
    is_adam_param_specific_enabled: true,
  },
  method: {
    uid: 'AIC_PINE_METHOD',
    name: 'method',
    display_name: 'Method & "PINE"',
    is_additional_optional: true,
  },
  linked: {
    uid: 'AIC_PINE_LINKED',
    name: 'result_scale',
    display_name: 'Result scale',
    is_default_linked: true,
  },
}
const MANDATORY = [
  'domain',
  'testName',
  'testCode',
  'unitDimension',
  'standardUnit',
]
const ITEM_CLASSES = Object.entries(AIC).map(([key, value]) => ({
  data_type_name: key === 'standardUnit' ? 'Unit' : 'CTTerm',
  mandatory: MANDATORY.includes(key),
  is_adam_param_specific_enabled: false,
  is_additional_optional: false,
  is_default_linked: false,
  ...value,
}))
const CODELIST_TERMS = {
  C66734: DOMAIN_TERMS,
  CTCodelist_PINE_UNITDIM: [
    {
      term_uid: 'C_DIM_CONC',
      sponsor_preferred_name: 'Concentration',
      submission_value: 'CONC',
    },
    {
      term_uid: 'C_DIM_RATIO',
      sponsor_preferred_name: 'Ratio <PINE>',
      submission_value: 'RATIO',
    },
  ],
  CTCodelist_PINE_LBTEST: [
    {
      term_uid: 'C_TEST_HBA1C',
      sponsor_preferred_name: 'Hemoglobin A1C',
      submission_value: 'Hemoglobin A1C <PINE>',
    },
  ],
  CTCodelist_PINE_LBTESTCD: [
    {
      term_uid: 'C_TEST_HBA1C',
      sponsor_preferred_name: 'Hemoglobin A1C',
      submission_value: 'HBA1C',
    },
  ],
  CTCodelist_PINE_SPEC: [
    {
      term_uid: 'C_SPEC_BLOOD',
      sponsor_preferred_name: 'Blood <whole>',
      submission_value: 'BLOOD',
    },
  ],
  CTCodelist_PINE_METHOD: [
    {
      term_uid: 'C_METHOD_HPLC',
      sponsor_preferred_name: 'HPLC & "PINE"',
      submission_value: 'HPLC',
    },
  ],
  CTCodelist_PINE_METHOD2: [],
}
const DATASET_CODELISTS = {
  [AIC.testName.uid]: [
    {
      codelist_uid: 'CTCodelist_PINE_LBTEST',
      name: { name: 'Laboratory Test Name' },
      paired_codes_codelist_uid: 'CTCodelist_PINE_LBTESTCD',
    },
  ],
  [AIC.testCode.uid]: [
    {
      codelist_uid: 'CTCodelist_PINE_LBTESTCD',
      name: { name: 'Laboratory Test Code' },
      paired_names_codelist_uid: 'CTCodelist_PINE_LBTEST',
    },
  ],
  [AIC.specimen.uid]: [
    { codelist_uid: 'CTCodelist_PINE_SPEC', name: { name: 'Specimen Type' } },
  ],
  [AIC.method.uid]: [
    { codelist_uid: 'CTCodelist_PINE_METHOD', name: { name: 'Method <A>' } },
    { codelist_uid: 'CTCodelist_PINE_METHOD2', name: { name: 'Method <B>' } },
  ],
}
const UNITS = [
  { uid: 'Unit_PINE_MMOL', name: 'mmol/mol' },
  { uid: 'Unit_PINE_PCT', name: '% <PINE>' },
]
const PREVIEW = {
  name: 'HbA1c <PINE> concentration',
  name_sentence_case: 'hba1c <pine> concentration',
  topic_code: 'HBA1C_PINE',
  adam_param_code: 'HBA1CP',
}
const INSTANCE = {
  uid: 'ActivityInstance_PINE_1',
  name: 'HbA1c <PINE> blood',
  name_sentence_case: 'hba1c <pine> blood',
  topic_code: 'HBA1C_B',
  adam_param_code: 'HBA1CB',
  nci_concept_id: 'C64849',
  nci_concept_name: 'Hemoglobin A1C Measurement',
  is_research_lab: false,
  is_required_for_activity: true,
  is_data_sharing: false,
  is_default_selected_for_activity: true,
  activity_instance_class: { uid: NUMERIC.uid, name: NUMERIC.name },
  activity_groupings: [
    {
      activity: { uid: ACTIVITY.uid, name: ACTIVITY.name },
      activity_group: { uid: GROUP.uid, name: GROUP.name },
      activity_subgroup: { uid: SUBGROUP.uid, name: SUBGROUP.name },
    },
  ],
  activity_items: [
    {
      activity_item_class: { uid: AIC.domain.uid, name: 'domain' },
      ct_terms: [{ uid: 'C_DOMAIN_LB', codelist_uid: 'C66734' }],
    },
    {
      activity_item_class: { uid: AIC.testName.uid, name: 'test_name' },
      ct_terms: [
        { uid: 'C_TEST_HBA1C', codelist_uid: 'CTCodelist_PINE_LBTEST' },
      ],
    },
    {
      activity_item_class: { uid: AIC.testCode.uid, name: 'test_code' },
      ct_terms: [
        { uid: 'C_TEST_HBA1C', codelist_uid: 'CTCodelist_PINE_LBTESTCD' },
      ],
    },
    {
      activity_item_class: {
        uid: AIC.unitDimension.uid,
        name: 'unit_dimension',
      },
      ct_terms: [
        {
          uid: 'C_DIM_CONC',
          name: 'Concentration',
          codelist_uid: 'CTCodelist_PINE_UNITDIM',
        },
      ],
      is_adam_param_specific: true,
    },
    {
      activity_item_class: { uid: AIC.standardUnit.uid, name: 'standard_unit' },
      unit_definitions: [{ uid: 'Unit_PINE_MMOL', name: 'mmol/mol' }],
      is_adam_param_specific: true,
    },
    {
      activity_item_class: { uid: AIC.specimen.uid, name: 'specimen' },
      ct_terms: [{ uid: 'C_SPEC_BLOOD', codelist_uid: 'CTCodelist_PINE_SPEC' }],
      is_activity_instance_id_specific: true,
    },
    {
      activity_item_class: { uid: AIC.method.uid, name: 'method' },
      ct_terms: [
        { uid: 'C_METHOD_HPLC', codelist_uid: 'CTCodelist_PINE_METHOD' },
      ],
      is_activity_instance_id_specific: false,
    },
  ],
}

// The instance linking dialog: the activity is now at version 3.0, which has no instances yet, so the dialog
// offers the instances of the previous version 2.0. One of them is linked to a grouping the activity no longer
// has, so no grouping of the form takes it.
const LINK_ACTIVITY = {
  ...ACTIVITY,
  activity_groupings: [
    grouping(GROUP, SUBGROUP),
    grouping(GROUP_2, SUBGROUP_2),
  ],
}
const LINKED = [
  {
    uid: 'ActivityInstance_PINE_1',
    name: 'HbA1c <PINE> blood',
    topic_code: 'HBA1C_B',
    groupings: [grouping(GROUP, SUBGROUP)],
  },
  {
    uid: 'ActivityInstance_PINE_2',
    name: 'HbA1c point of care & "PINE"',
    topic_code: 'HBA1C_P',
    groupings: [grouping(GROUP_3, SUBGROUP_3)],
  },
]
const VERSIONS = {
  [ACTIVITY.uid]: [
    { version: '3.0', instances: [] },
    { version: '2.0', instances: LINKED },
  ],
  [OTHER_ACTIVITY.uid]: [{ version: '1.0', instances: [] }],
}
const FASTING = {
  uid: 'Activity_PINE_200',
  name: 'Fasting glucose & "PINE"',
}
const PICKER_INSTANCES = [
  // Already in the form: the picker leaves it out.
  {
    uid: LINKED[0].uid,
    name: LINKED[0].name,
    topic_code: 'HBA1C_B',
    status: 'Final',
    activity_groupings: [],
  },
  {
    uid: 'ActivityInstance_PINE_9',
    name: 'Glucose <fasting>',
    topic_code: 'GLUC_F',
    status: 'Final',
    activity_groupings: [
      {
        activity: FASTING,
        activity_group: { uid: GROUP.uid, name: GROUP.name },
        activity_subgroup: { uid: SUBGROUP_2.uid, name: SUBGROUP_2.name },
      },
    ],
  },
  {
    uid: 'ActivityInstance_PINE_10',
    name: 'Height <cm>',
    topic_code: 'HEIGHT',
    status: 'Final',
    activity_groupings: [],
  },
]
// The term chooser: a codelist search, a codelist's terms and a pair of codelists' terms.
const CODELISTS_FOUND = [
  {
    uid: 'CTCodelist_PINE_NY',
    library_name: 'Sponsor',
    sponsor_preferred_name: 'No Yes Response <PINE>',
    submission_value: 'NY',
  },
]
CODELIST_TERMS.CTCodelist_PINE_NY = [
  {
    term_uid: 'C_NY_Y',
    library_name: 'CDISC',
    sponsor_preferred_name: 'Yes <PINE>',
    submission_value: 'Y',
    concept_id: 'C49488',
  },
  {
    term_uid: 'C_NY_N',
    library_name: 'CDISC',
    sponsor_preferred_name: 'No',
    submission_value: 'N',
    concept_id: 'C49487',
  },
]
const PAIRED_TERMS = [
  {
    term_uid: 'C_TEST_HBA1C',
    library_name: 'CDISC',
    name_submission_value: 'Hemoglobin A1C <PINE>',
    code_submission_value: 'HBA1C',
    concept_id: 'C64849',
  },
]
const CATEGORIES = [
  {
    term_uid: 'C_CAT_CHEM',
    submission_value: 'CHEMISTRY <PINE>',
    sponsor_preferred_name: 'Chemistry',
  },
]

// The rows this batch adds. Each differs between the languages and keeps its placeholders.
const NEW_ROWS = [
  ['ActivityInstanceForm', 'selected_activity_named'],
  ['ActivityInstanceForm', 'selected_grouping'],
  ['ActivityInstanceForm', 'select_activity_row'],
  ['ActivityInstanceForm', 'edit_title_named'],
  ['ActivityInstanceForm', 'edit_groupings_title_named'],
  ['ActivityInstanceForm', 'edit_attributes_title_named'],
  ['TermsSelectionForm', 'select_term_row'],
  ['ActivityInstanceLinking', 'latest_activity_version_named'],
  ['ActivityInstanceLinking', 'currently_linked_to_named'],
  ['ActivityInstanceLinking', 'remove_moved_instance_named'],
  ['ActivityInstanceLinking', 'show_instance_groupings'],
  ['ActivityInstancePicker', 'select_all'],
  ['ActivityInstancePicker', 'select_instance'],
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], fail: new Set(), models: {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      ...['ActivityOverview', 'ActivityInstanceOverview']
        .map((name) => ({ path: '/' + name + '/:id?/:version?', component: page, name })),
    ] })
    window.fixture.router = router
    const roles = { LIBRARY_READ: 'Library.Read', LIBRARY_WRITE: 'Library.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}) {
      const pinia = createPinia()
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
  const mountPage = (file, props, before = '') => `
    import { mount, on } from '/prelude.js'
    import Form from '@/components/${file}.vue'
    ${before}
    await mount(Form, ${props})`
  // The term chooser takes its title from the field that opens it; the wrapper words it the same way, live.
  const termsPage = (props) => `
    import { h } from 'vue'
    import { mount, on } from '/prelude.js'
    import { i18n } from '@/plugins/i18n'
    import Form from '@/components/library/TermsSelectionForm.vue'
    const models = window.fixture.models
    await mount({ render: () => h(Form, { open: true, title: i18n.t('TermsSelectionForm.title'), ${props},
      codelist: models.codelist, termSelection: models.termSelection,
      'onUpdate:codelist': (v) => { models.codelist = v },
      'onUpdate:termSelection': (v) => { models.termSelection = v },
      onSelected: on('selected'), onClose: on('close') }) })`
  const pages = {
    create: mountPage(
      'library/ActivityInstanceForm',
      `{ onClose: on('close') }`
    ),
    groupings: mountPage(
      'library/ActivityInstanceForm',
      `{ activityInstanceUid: '${INSTANCE.uid}', editMode: 'groupings', onClose: on('close') }`
    ),
    attributes: mountPage(
      'library/ActivityInstanceForm',
      `{ activityInstanceUid: '${INSTANCE.uid}', editMode: 'attributes', onClose: on('close') }`
    ),
    linking: mountPage(
      'library/ActivityInstanceLinkingForm',
      `{ open: true, activity: ${JSON.stringify(LINK_ACTIVITY)}, onClose: on('close') }`,
      `window.fixture.hold = true`
    ),
    linkingEmpty: mountPage(
      'library/ActivityInstanceLinkingForm',
      `{ open: true, activity: ${JSON.stringify(OTHER_ACTIVITY)}, onClose: on('close') }`
    ),
    terms: termsPage(`multiple: false`),
    // As ActivityItemClassField opens it: several terms of one codelist.
    termsMultiple: termsPage(`multiple: true`),
    pairedTerms: termsPage(`pairedCodelistMode: true`),
    disabled: mountPage(
      'tools/FeatureDisabledDialog',
      `{ onClose: on('close') }`
    ),
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data) })
    }
    // A write the server refuses once when the test asks for it; the dialog must stay usable.
    const write = (op, payload, data = payload.data) => {
      window.fixture.writes.push({ op, ...copy(payload) })
      if (window.fixture.fail.delete(op)) return Promise.reject(new Error('refused'))
      return Promise.resolve({ data: copy(data ?? {}) })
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
    '@/api/activities': `${io}
      const rows = ${JSON.stringify({
        activities: [ACTIVITY, OTHER_ACTIVITY],
        'activity-instances': PICKER_INSTANCES,
      })}
      const versions = ${JSON.stringify(VERSIONS)}
      export default {
        get(params, source) {
          window.fixture.reads.push('get:' + source)
          const filters = params?.filters ?? {}
          let items = rows[source] ?? []
          if (filters.uid) items = items.filter((item) => filters.uid.v.includes(item.uid))
          if (filters.status)
            items = items.filter((item) => filters.status.v.includes(item.status))
          if (filters.name) {
            const text = filters.name.v[0].toLowerCase()
            items = items.filter((item) => item.name.toLowerCase().includes(text))
          }
          return Promise.resolve({ data: { items: copy(items), total: items.length } })
        },
        getObject: (source, uid) => read('getObject:' + source, ${JSON.stringify(INSTANCE)}),
        // A preview stores nothing: the payload it was asked for is kept to compare.
        getPreview: (data, source) => {
          window.fixture.models.preview = copy(data)
          return read('preview:' + source, ${JSON.stringify(PREVIEW)})
        },
        create: (data, source) =>
          write('create', { source, data }, { ...data, uid: 'ActivityInstance_PINE_NEW' }),
        update: (uid, data, params, source, subitem) =>
          write('update', { source, uid, subitem, data }, { ...data, uid }),
        getAllVersionsInstances(uid) {
          window.fixture.reads.push('versions:' + uid)
          const data = copy(versions[uid] ?? [])
          if (!window.fixture.hold) return Promise.resolve({ data })
          return new Promise((resolve) => {
            window.fixture.release = () => resolve({ data })
          })
        },
        batchUpdateInstanceGroupings: (data) => write('batchGroupings', { data }),
      }`,
    '@/api/activityInstanceClasses': `${io}
      const classes = ${JSON.stringify([NUMERIC, EVENTS])}
      const itemClasses = ${JSON.stringify(ITEM_CLASSES)}
      export default {
        getAll(params) {
          const f = params?.filters ?? {}
          let items = classes
          if (f.name) items = items.filter((c) => f.name.v.includes(c.name))
          if (f.uid) items = items.filter((c) => f.uid.v.includes(c.uid))
          return read('instanceClasses', { items, total: items.length })
        },
        getActivityItemClasses: (uid, params) =>
          read('itemClasses:' + uid + (params?.dataset_uid ? ':' + params.dataset_uid : ''), itemClasses),
        getModelMappingDatasets: () => read('datasets', ${JSON.stringify(DATASETS)}),
      }`,
    '@/api/activityItemClasses': `${io}
      const codelists = ${JSON.stringify(DATASET_CODELISTS)}
      export default {
        getDatasetCodelists: (uid, dataset) =>
          read('datasetCodelists:' + uid + ':' + dataset, { items: codelists[uid] ?? [] }),
      }`,
    '@/api/controlledTerminology/codelists': `${io}
      const terms = ${JSON.stringify(CODELIST_TERMS)}
      const pick = (uid, params) => {
        let items = terms[uid] ?? []
        const f = params?.filters ?? {}
        if (f.submission_value) items = items.filter((i) => f.submission_value.v.includes(i.submission_value))
        if (f.term_uid) items = items.filter((i) => f.term_uid.v.includes(i.term_uid))
        return { items, total: items.length }
      }
      const found = ${JSON.stringify(CODELISTS_FOUND)}
      export default {
        getCodelistTerms: (uid, params) => read('codelistTerms:' + uid, pick(uid, params)),
        getAll: () => read('codelists', { items: [{ codelist_uid: 'CTCodelist_PINE_UNITDIM' }] }),
        getAttributes: () => read('codelistAttributes', { items: [] }),
        search: (params) => read('codelists:search:' + params.search_string, { items: found, total: found.length }),
        searchByTerm: (params) => read('codelists:term:' + params.search_string, { items: found, total: found.length }),
      }`,
    '@/api/controlledTerminology/pairedCodelists': `${io}
      const terms = ${JSON.stringify(PAIRED_TERMS)}
      export default {
        getCodelistTerms: (uid) => read('pairedTerms:' + uid, { items: terms, total: terms.length }),
      }`,
    '@/api/controlledTerminology': `${io}
      export default {
        getTermCodelists: (uid) => read('termCodelists:' + uid, { codelists: [
          { codelist_uid: 'C66734', submission_value: 'LB' },
        ] }),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      const categories = ${JSON.stringify(CATEGORIES)}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name, { items: name === 'findingCategoryDefinition' ? categories : [] }),
        getTermByUid: (uid) => read('term:' + uid, { sponsor_preferred_name: uid }),
      }`,
    '@/api/units': `${io}
      export default {
        get: ({ params }) => read('units:' + (params.dimension ?? ''), { items: ${JSON.stringify(UNITS)} }),
      }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/stores/app': `
      const store = { rowsPerPage: 10, addBreadcrumbsLevel() {} }
      export const useAppStore = () => store`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => true })',
    '@/stores/studies-general':
      'export const useStudiesGeneralStore = () => ({ selectedStudy: null })',
    '@/composables/accessGuard':
      'export const useAccessGuard = () => ({ checkPermission: () => true })',
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-instance-forms-test-'))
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
        'lodash/isEqual',
        'lodash/debounce',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'instance-forms-fixture',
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
          for (const name of Object.keys(pages))
            s.middlewares.use(`/${name}.html`, (_, res) => {
              res.setHeader('Content-Type', 'text/html')
              res.end(
                `<div id="app"></div><script type="module" src="/${name}.js"></script>`
              )
            })
        },
      },
      {
        name: 'instance-forms-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (id.startsWith('\0page:')) return pages[id.slice('\0page:'.length)]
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
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    // A Vue error caught while rendering or running a watcher is reported on the console, not thrown.
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
      if (m.type() === 'warning' && /Unhandled error/.test(m.text()))
        errors.push(m.text())
    })
    page.on('console', (m) => {
      if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
        errors.push(m.text())
    })
    await page.goto(server.resolvedUrls.local[0] + `${name}.html`)
    const setLanguage = (language) =>
      page.evaluate((l) => {
        window.fixture.i18n.global.locale.value = l
      }, language)
    const state = (key) =>
      page.evaluate((k) => JSON.parse(JSON.stringify(window.fixture[k])), key)
    const fail = (op) => page.evaluate((o) => window.fixture.fail.add(o), op)
    const focused = () => page.evaluate(() => document.activeElement?.value)
    const field = (text, scope = page) =>
      scope.getByLabel(text, { exact: true })
    // A select's input lies under its field: open the menu from the field, read what it shows.
    const fieldOf = (input) =>
      input.locator(
        'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
      )
    const choose = async (input, text) => {
      await fieldOf(input).click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: text })
        .first()
        .click()
    }
    const shown = (input) => fieldOf(input).locator('.v-select__selection-text')
    return {
      page,
      errors,
      setLanguage,
      reads: () => state('reads'),
      writes: () => state('writes'),
      notices: () => state('notices'),
      events: () => state('events'),
      models: () => state('models'),
      route: () =>
        page.evaluate(() => {
          const { name, params } = window.fixture.router.currentRoute.value
          return { name, params: { ...params } }
        }),
      release: () => page.evaluate(() => window.fixture.release()),
      async settled() {
        let count
        do {
          count = (await state('reads')).length
          await page.waitForTimeout(1200)
        } while ((await state('reads')).length !== count)
        return count
      },
      fail,
      focused,
      field,
      fieldOf,
      choose,
      shown,
    }
  }
}

const LANGUAGES = [
  ['en', EN],
  ['ja', JA],
  ['en', EN],
]

const rowName = (m, activity) =>
  fill(m.ActivityInstanceForm.select_activity_row, {
    activity: activity.name,
    group: activity.activity_groupings[0].activity_group_name,
    subgroup: activity.activity_groupings[0].activity_subgroup_name,
  })
const groupingLine = (m, group, subgroup) =>
  fill(m.ActivityInstanceForm.selected_grouping, {
    group: group.name,
    subgroup: subgroup.name,
  })

test('the activity instance wizard and the linking dialogs read in Japanese and English and send what they sent before', async (t) => {
  const open = await startServer(t)

  for (const [section, key] of NEW_ROWS) {
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      JA[section][key].match(/\{\w+\}/g),
      EN[section][key].match(/\{\w+\}/g),
      `${section}.${key}`
    )
  }
  // The change description the linking dialog sends stays English in a Japanese session.
  assert.equal(
    JA.ActivityInstanceLinking.change_description_default,
    EN.ActivityInstanceLinking.change_description_default
  )
  // English reads as it did when the lines were joined from pieces.
  assert.equal(
    fill(EN.ActivityInstanceForm.selected_activity_named, { name: 'X' }),
    `${EN.ActivityInstanceForm.selected_activity} X`
  )
  assert.equal(
    groupingLine(EN, { name: 'G' }, { name: 'S' }),
    `${EN.ActivityInstanceForm.activity_group}: G, ${EN.ActivityInstanceForm.activity_subgroup}: S`
  )
  for (const key of [
    'edit_title',
    'edit_groupings_title',
    'edit_attributes_title',
  ])
    assert.equal(
      fill(EN.ActivityInstanceForm[`${key}_named`], { name: 'X' }),
      `${EN.ActivityInstanceForm[key]}: X`
    )
  assert.equal(
    fill(EN.ActivityInstanceLinking.latest_activity_version_named, {
      version: '3.0',
    }),
    `(${EN.ActivityInstanceLinking.latest_activity_version}: 3.0)`
  )
  assert.equal(
    fill(EN.ActivityInstanceLinking.currently_linked_to_named, { name: 'X' }),
    `${EN.ActivityInstanceLinking.currently_linked_to} X`
  )

  await t.test(
    'add activity instance: every step in both languages, its messages, and the instance it sends',
    async () => {
      const o = await open('create')
      const { page, field, choose, shown } = o
      const body = page.locator('[data-cy="form-body"]')
      const title = body.locator('.v-card-title > .dialog-title')
      const steps = body.locator('.v-stepper-item__title')
      const step = body.locator('.v-window-item--active')
      const button = (name, scope = body) =>
        scope.getByRole('button', { name, exact: true })
      const stepTitles = (m) => [
        m.ActivityInstanceForm.step1_title,
        m.ActivityInstanceForm.step2_title,
        m.ActivityInstanceForm.step3_title,
        m.ActivityInstanceForm.step4_title,
      ]
      const header = (text) =>
        step.getByRole('columnheader', { name: text, exact: true })
      await expect(step.getByText(ACTIVITY.name, { exact: true })).toBeVisible()
      await expect(
        step.getByText(ACTIVITY.activity_instances[0].name, { exact: true })
      ).toBeVisible()

      // Step 1 with nothing chosen: Continue says to choose an activity, in the current language.
      await expect(
        step.getByText(JA.ActivityInstanceForm.no_grouping_selected)
      ).toBeVisible()
      await button(JA._global.continue).click()
      await expect
        .poll(o.notices)
        .toEqual([
          { msg: JA.ActivityInstanceForm.activity_not_selected, type: 'error' },
        ])
      await expect(steps.first()).toHaveText(
        JA.ActivityInstanceForm.step1_title
      )

      // Two activities chosen: the warning lists each, by name as read, with its grouping.
      const row = (m, activity) =>
        step.getByRole('checkbox', { name: rowName(m, activity), exact: true })
      await row(JA, ACTIVITY).check()
      await row(JA, OTHER_ACTIVITY).check()
      await expect(
        step.getByText(JA.ActivityInstanceForm.activity_mixed_selection)
      ).toBeVisible()
      await button(JA._global.continue).click()
      await expect.poll(async () => (await o.notices()).length).toBe(2)
      assert.deepEqual((await o.notices())[1], {
        msg: JA.ActivityInstanceForm.activity_mixed_selection,
        type: 'error',
      })
      await row(JA, OTHER_ACTIVITY).uncheck()

      const count = (await o.reads()).length
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(title).toHaveText(m.ActivityInstanceForm.add_title)
        await expect(steps).toHaveText(stepTitles(m))
        await expect(
          step.getByText(m.ActivityInstanceForm.step1_long_title, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          step.getByText(m.ActivityInstanceForm.step1_help)
        ).toBeVisible()
        for (const text of [
          m.ActivityInstanceForm.activity_group,
          m.ActivityInstanceForm.activity_subgroup,
          m.ActivityInstanceForm.activity_name,
          m.ActivityInstanceForm.activity_instances,
        ])
          await expect(header(text)).toHaveCount(1)
        // The chosen activity and its grouping, each one message with the names as read.
        await expect(
          step.getByText(
            fill(m.ActivityInstanceForm.selected_activity_named, {
              name: ACTIVITY.name,
            }),
            { exact: true }
          )
        ).toBeVisible()
        await expect(
          step.getByText(groupingLine(m, GROUP, SUBGROUP), { exact: true })
        ).toBeVisible()
        await expect(row(m, ACTIVITY)).toBeChecked()
        await expect(row(m, OTHER_ACTIVITY)).not.toBeChecked()
        await expect(button(m._global.remove, step)).toHaveCount(1)
        for (const name of [
          m._global.online_help,
          m._global.cancel,
          m._global.continue,
        ])
          await expect(button(name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // Step 2: Continue with nothing chosen marks the required fields, and the messages follow the language.
      await o.setLanguage('ja')
      await button(JA._global.continue).click()
      await expect(steps.nth(1)).toHaveText(JA.ActivityInstanceForm.step2_title)
      const instanceClass = (m) =>
        field(m.ActivityInstanceForm.activity_instance_class, step)
      const domain = (m) => field(m.ActivityInstanceForm.data_domain, step)
      await button(JA._global.continue).click()
      await expect(instanceClass(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      await expect(domain(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(instanceClass(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(domain(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(
          field(m.ActivityInstanceForm.data_category, step)
        ).toHaveAccessibleDescription('')
        await expect(
          field(m.ActivityInstanceForm.data_subcategory, step)
        ).toBeAttached()
        await expect(
          step.getByText(groupingLine(m, GROUP, SUBGROUP), { exact: true })
        ).toBeVisible()
        await expect(button(m._global.previous)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // The domain, then the class: the required activity item classes appear with the values to choose.
      await o.setLanguage('ja')
      await choose(domain(JA), 'LB - Laboratory Test Results')
      await expect(shown(domain(JA))).toHaveText('LB - Laboratory Test Results')
      await choose(instanceClass(JA), NUMERIC.name)
      await expect(
        step.getByText(JA.ActivityInstanceForm.step2_long_title, {
          exact: true,
        })
      ).toBeVisible()
      const card = (name) =>
        step.locator('.bg-nnBaseLight').filter({ hasText: name })
      const testName = (m) =>
        field(m.ActivityInstanceForm.name_submission_value, step)
      const testCode = (m) =>
        field(m.ActivityInstanceForm.code_submission_value, step)
      await choose(testName(JA), 'Hemoglobin A1C <PINE>')
      await expect(shown(testCode(JA))).toHaveText('HBA1C')
      const dimension = (m) =>
        field(
          m.ActivityInstanceForm.value,
          card(AIC.unitDimension.display_name)
        )
      await choose(dimension(JA), 'Concentration')
      const weight = (m) => field(m.ActivityInstanceForm.molecular_weight, step)
      await weight(JA).fill('abc')
      await expect(weight(JA)).toHaveAccessibleDescription(
        JA.ActivityInstanceForm.molecular_weight_hint
      )
      await expect(
        weight(JA).locator(
          'xpath=ancestor::div[contains(@class, "v-input--error")]'
        )
      ).toHaveCount(1)
      const reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          step.getByText(m.ActivityInstanceForm.step2_long_title, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          step.getByText(m.ActivityInstanceForm.attributes, { exact: true })
        ).toBeVisible()
        // The activity item classes and the values as read; "Value" when the field has no label of its own.
        for (const name of [
          AIC.testName.display_name,
          AIC.testCode.display_name,
          AIC.unitDimension.display_name,
          AIC.standardUnit.display_name,
        ])
          await expect(step.getByText(name, { exact: true })).toBeVisible()
        await expect(field(m.ActivityInstanceForm.value, step)).toHaveCount(2)
        await expect(
          field(m.ActivityInstanceForm.activity_item_class, step)
        ).toHaveCount(4)
        await expect(shown(testName(m))).toHaveText('Hemoglobin A1C <PINE>')
        await expect(shown(testCode(m))).toHaveText('HBA1C')
        await expect(shown(dimension(m))).toHaveText('Concentration')
        await expect(
          button(m.ActivityInstanceForm.advanced_search, step)
        ).toHaveCount(1)
        await expect(weight(m)).toHaveValue('abc')
        await expect(weight(m)).toHaveAccessibleDescription(
          m.ActivityInstanceForm.molecular_weight_hint
        )
        assert.equal(await o.focused(), 'abc')
      }
      assert.equal((await o.reads()).length, reads)
      await weight(EN).fill('180.16')
      await expect(
        weight(EN).locator(
          'xpath=ancestor::div[contains(@class, "v-input--error")]'
        )
      ).toHaveCount(0)
      await choose(
        field(
          EN.ActivityInstanceForm.value,
          card(AIC.standardUnit.display_name)
        ),
        'mmol/mol'
      )

      // Step 3: the suggested names come from the server's preview, as read.
      await o.setLanguage('ja')
      await button(JA._global.continue).click()
      await expect(steps.nth(2)).toHaveText(JA.ActivityInstanceForm.step3_title)
      const preview = (m, key) => field(m.ActivityInstancePreview[key], step)
      await expect(preview(JA, 'activity_instance_name')).toHaveValue(
        PREVIEW.name
      )
      // A row added without an activity item class yet: the class to choose, then its value, and Remove.
      await button(
        JA.ActivityInstanceForm.add_activity_item_class,
        step
      ).click()
      await expect(button(JA._global.remove, step)).toHaveCount(1)
      await preview(JA, 'nci_code').fill('C64849')
      await preview(JA, 'nci_code').focus()
      const previewReads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          step.getByText(m.ActivityInstanceForm.step3_long_title, {
            exact: true,
          })
        ).toBeVisible()
        // The heading shares its line with the refresh button and the Customize switch.
        await expect(
          step
            .locator('.dialog-title')
            .filter({ hasText: m.ActivityInstanceForm.step3_second_title })
        ).toHaveCount(1)
        await expect(
          button(m.ActivityInstanceForm.refresh_title, step)
        ).toBeVisible()
        await expect(
          field(m.ActivityInstanceForm.allow_manual_edit, step)
        ).toBeChecked()
        await expect(
          field(m.ActivityInstanceForm.activity_item_class, step)
        ).toHaveCount(1)
        await expect(field(m.ActivityInstanceForm.value, step)).toHaveCount(1)
        await expect(button(m._global.remove, step)).toHaveCount(1)
        await expect(
          button(m.ActivityInstanceForm.add_activity_item_class, step)
        ).toBeVisible()
        await expect(preview(m, 'activity_instance_name')).toHaveValue(
          PREVIEW.name
        )
        await expect(preview(m, 'sentence_case_name')).toHaveValue(
          PREVIEW.name_sentence_case
        )
        await expect(preview(m, 'topic_code')).toHaveValue(PREVIEW.topic_code)
        await expect(preview(m, 'adam_param_code')).toHaveValue(
          PREVIEW.adam_param_code
        )
        await expect(preview(m, 'nci_preferred_name')).toHaveValue('')
        await expect(preview(m, 'nci_code')).toHaveValue('C64849')
        await expect(
          field(m.ActivityInstanceForm.data_from_research_lab, step)
        ).not.toBeChecked()
        await expect(
          step.locator(
            `i[title="${m.ActivityInstanceForm.data_from_research_lab_help}"]`
          )
        ).toHaveCount(1)
        assert.equal(await o.focused(), 'C64849')
      }
      assert.equal((await o.reads()).length, previewReads)
      await button(EN._global.remove, step).click()
      await expect(
        field(EN.ActivityInstanceForm.activity_item_class, step)
      ).toHaveCount(0)

      // Step 4: the data specification, with the class linked by default as read.
      await button(EN._global.continue).click()
      await expect(steps.nth(3)).toHaveText(EN.ActivityInstanceForm.step4_title)
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        for (const key of [
          'required_for_activity',
          'data_sharing',
          'default_selected',
        ]) {
          await expect(field(m.ActivityInstanceForm[key], step)).toBeAttached()
          await expect(
            step.locator(`i[title="${m.ActivityInstanceForm[`${key}_help`]}"]`)
          ).toHaveCount(1)
        }
        for (const text of [
          m.ActivityInstanceForm.step3_second_title,
          m.ActivityInstanceForm.step4_long_title,
          m.ActivityInstanceForm.default_linked,
        ])
          await expect(step.getByText(text, { exact: true })).toBeVisible()
        await expect(
          step.getByText(m.ActivityInstanceForm.step4_help)
        ).toBeVisible()
        await expect(
          shown(field(m.ActivityInstanceForm.activity_item_class, step))
        ).toHaveText(AIC.linked.display_name)
        await expect(field(m._global.change_description, step)).toHaveCount(0)
        await expect(button(m._global.save)).toBeVisible()
      }
      assert.deepEqual(await o.writes(), [])

      // Save in Japanese: the instance is sent as before, and the notice is in Japanese.
      await o.setLanguage('ja')
      await field(JA.ActivityInstanceForm.required_for_activity, step).check()
      await button(JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [created] = await o.writes()
      assert.equal(created.op, 'create')
      assert.equal(created.source, 'activity-instances')
      const sent = created.data
      assert.equal(sent.library_name, 'Sponsor')
      assert.equal(sent.activity_instance_class_uid, NUMERIC.uid)
      assert.equal(sent.name, PREVIEW.name)
      assert.equal(sent.name_sentence_case, PREVIEW.name_sentence_case)
      assert.equal(sent.topic_code, PREVIEW.topic_code)
      assert.equal(sent.adam_param_code, PREVIEW.adam_param_code)
      assert.equal(sent.nci_concept_id, 'C64849')
      assert.equal(sent.molecular_weight, '180.16')
      assert.equal(sent.is_required_for_activity, true)
      assert.equal(sent.strict_mode, true)
      assert.deepEqual(sent.activity_groupings, [
        {
          activity_group_uid: GROUP.uid,
          activity_subgroup_uid: SUBGROUP.uid,
          activity_uid: ACTIVITY.uid,
        },
      ])
      const item = (aic) =>
        sent.activity_items.find(
          (entry) => entry.activity_item_class_uid === aic.uid
        )
      assert.deepEqual(item(AIC.unitDimension).ct_terms, [
        { term_uid: 'C_DIM_CONC', codelist_uid: 'CTCodelist_PINE_UNITDIM' },
      ])
      assert.deepEqual(item(AIC.standardUnit).unit_definition_uids, [
        'Unit_PINE_MMOL',
      ])
      assert.deepEqual(item(AIC.testName).ct_terms, [
        { codelist_uid: 'CTCodelist_PINE_LBTEST', term_uid: 'C_TEST_HBA1C' },
      ])
      assert.deepEqual(item(AIC.testCode).ct_terms, [
        { codelist_uid: 'CTCodelist_PINE_LBTESTCD', term_uid: 'C_TEST_HBA1C' },
      ])
      assert.deepEqual(item(AIC.domain).ct_terms, [
        { codelist_uid: 'C66734', term_uid: 'C_DOMAIN_LB' },
      ])
      assert.ok(item(AIC.linked))
      assert.equal(sent.activity_items.length, 6)
      assert.deepEqual((await o.notices()).at(-1), {
        msg: JA.ActivityInstanceForm.add_success,
      })
      await expect.poll(o.route).toEqual({
        name: 'ActivityInstanceOverview',
        params: { id: 'ActivityInstance_PINE_NEW' },
      })
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit groupings: the title with the name as read, the named change description, a refused save and a saved one',
    async () => {
      const o = await open('groupings')
      const { page } = o
      const body = page.locator('[data-cy="form-body"]')
      const title = body.locator('.v-card-title > .dialog-title')
      const steps = body.locator('.v-stepper-item__title')
      const step = body.locator('.v-window-item--active')
      const button = (name, scope = body) =>
        scope.getByRole('button', { name, exact: true })
      const row = (m) =>
        step.getByRole('checkbox', { name: rowName(m, ACTIVITY), exact: true })
      await expect(row(JA)).toBeChecked()
      // Only the instance's own activity is offered.
      await expect(
        step.getByRole('checkbox', { name: rowName(JA, OTHER_ACTIVITY) })
      ).toHaveCount(0)
      const reads = await o.reads()
      assert.ok(reads.includes('getObject:activity-instances'))
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(title).toHaveText(
          fill(m.ActivityInstanceForm.edit_groupings_title_named, {
            name: INSTANCE.name,
          })
        )
        await expect(steps).toHaveText([
          m.ActivityInstanceForm.step1_title,
          m._global.change_description,
        ])
        await expect(
          step.getByText(
            m.ActivityInstanceForm.step1_long_title_edit_groupings,
            { exact: true }
          )
        ).toBeVisible()
        await expect(
          step.getByText(
            fill(m.ActivityInstanceForm.selected_activity_named, {
              name: ACTIVITY.name,
            }),
            { exact: true }
          )
        ).toBeVisible()
        await expect(
          step.getByText(groupingLine(m, GROUP, SUBGROUP), { exact: true })
        ).toBeVisible()
        await expect(row(m)).toBeChecked()
      }
      assert.equal((await o.reads()).length, reads.length)

      // The change description: named, required, and its message follows the language.
      await o.setLanguage('ja')
      await button(JA._global.continue).click()
      const change = (m) =>
        step.getByRole('textbox', {
          name: m._global.change_description,
          exact: true,
        })
      await expect(change(JA)).toBeVisible()
      await button(JA._global.save).click()
      await expect(change(JA)).toHaveAccessibleDescription(JA._errors.required)
      assert.deepEqual(await o.writes(), [])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(title).toHaveText(
          fill(m.ActivityInstanceForm.edit_groupings_title_named, {
            name: INSTANCE.name,
          })
        )
        await expect(
          step.getByText(m._global.change_description, { exact: true })
        ).toBeVisible()
        await expect(change(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(button(m._global.previous)).toBeVisible()
        await expect(button(m._global.save)).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads.length)

      // The server refuses the save: Save can be pressed again; then it is saved, and the typed text is sent.
      await o.setLanguage('ja')
      const typed = 'Moved to <haematology> & "PINE"'
      await change(JA).fill(typed)
      await o.fail('update')
      await button(JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      await expect(button(JA._global.save)).not.toHaveClass(/v-btn--loading/)
      assert.deepEqual(await o.notices(), [])
      assert.deepEqual(await o.events(), [])
      await button(JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [, updated] = await o.writes()
      assert.equal(updated.op, 'update')
      assert.equal(updated.uid, INSTANCE.uid)
      assert.equal(updated.source, 'activity-instances')
      assert.equal(updated.subitem, 'groupings')
      assert.deepEqual(updated.data, {
        activity_groupings: [
          {
            activity_group_uid: GROUP.uid,
            activity_subgroup_uid: SUBGROUP.uid,
            activity_uid: ACTIVITY.uid,
          },
        ],
        change_description: typed,
      })
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityInstanceForm.update_groupings_success },
      ])
      assert.deepEqual(await o.events(), ['close'])
      // The refused save is the only error: the dialog does not catch a refusal (as before this batch), so Vue
      // reports it from the Save handler.
      assert.ok(o.errors.includes('refused'))
      assert.deepEqual(
        o.errors.filter(
          (e) =>
            e !== 'refused' &&
            !e.startsWith(
              '[Vue warn]: Unhandled error during execution of component event handler'
            )
        ),
        []
      )
      await page.close()
    }
  )

  await t.test(
    'edit attributes: the values as read on every step, the change description, and the update it sends',
    async () => {
      const o = await open('attributes')
      const { page, field, shown } = o
      const body = page.locator('[data-cy="form-body"]')
      const title = body.locator('.v-card-title > .dialog-title')
      const steps = body.locator('.v-stepper-item__title')
      const step = body.locator('.v-window-item--active')
      const button = (name, scope = body) =>
        scope.getByRole('button', { name, exact: true })
      const card = (name) =>
        step.locator('.bg-nnBaseLight').filter({ hasText: name })
      const value = (m, name) => field(m.ActivityInstanceForm.value, card(name))
      await expect(shown(value(JA, AIC.unitDimension.display_name))).toHaveText(
        'Concentration'
      )
      await expect(shown(value(JA, AIC.standardUnit.display_name))).toHaveText(
        'mmol/mol'
      )
      await expect(
        shown(field(JA.ActivityInstanceForm.name_submission_value, step))
      ).toHaveText('Hemoglobin A1C <PINE>')
      // The fields' own term reads are debounced: wait until the reads stop before counting.
      const reads = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(title).toHaveText(
          fill(m.ActivityInstanceForm.edit_attributes_title_named, {
            name: INSTANCE.name,
          })
        )
        await expect(steps).toHaveText([
          m.ActivityInstanceForm.step2_title,
          m.ActivityInstanceForm.step3_title,
          m.ActivityInstanceForm.step4_title,
        ])
        // The class and the domain as read, not to be changed here.
        const instanceClass = field(
          m.ActivityInstanceForm.activity_instance_class,
          step
        )
        await expect(shown(instanceClass)).toHaveText(NUMERIC.name)
        await expect(instanceClass).toBeDisabled()
        const domain = field(m.ActivityInstanceForm.data_domain, step)
        await expect(shown(domain)).toHaveText('LB - Laboratory Test Results')
        await expect(domain).toBeDisabled()
        await expect(
          shown(field(m.ActivityInstanceForm.code_submission_value, step))
        ).toHaveText('HBA1C')
        await expect(field(m.ActivityInstanceForm.value, step)).toHaveCount(2)
        await expect(
          field(m.ActivityInstanceForm.molecular_weight, step)
        ).toHaveValue('')
        await expect(
          step.getByText(m.ActivityInstanceForm.step2_long_title, {
            exact: true,
          })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads)

      // PARAM/PARAMCD: the instance's own names, no preview asked for, and its classes not to be removed.
      await o.setLanguage('ja')
      await button(JA._global.continue).click()
      await expect(steps.nth(1)).toHaveText(JA.ActivityInstanceForm.step3_title)
      const preview = (m, key) => field(m.ActivityInstancePreview[key], step)
      await expect(preview(JA, 'activity_instance_name')).toHaveValue(
        INSTANCE.name
      )
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(shown(value(m, AIC.specimen.display_name))).toHaveText(
          'Blood <whole>'
        )
        await expect(
          field(m.ActivityInstanceForm.activity_item_class, step)
        ).toBeDisabled()
        await expect(button(m._global.remove, step)).toHaveCount(0)
        await expect(preview(m, 'topic_code')).toHaveValue(INSTANCE.topic_code)
        await expect(preview(m, 'topic_code')).toBeDisabled()
        await expect(preview(m, 'nci_preferred_name')).toHaveValue(
          INSTANCE.nci_concept_name
        )
        await expect(
          field(m.ActivityInstanceForm.allow_manual_edit, step)
        ).toHaveCount(0)
      }
      assert.ok(!(await o.reads()).some((name) => name.startsWith('preview')))

      // Data specification: the class with two codelists offers the codelist, and the change description is
      // required before saving.
      await o.setLanguage('ja')
      await button(JA._global.continue).click()
      await expect(steps.nth(2)).toHaveText(JA.ActivityInstanceForm.step4_title)
      const change = (m) =>
        step.getByRole('textbox', {
          name: m._global.change_description,
          exact: true,
        })
      await button(JA._global.save).click()
      await expect(change(JA)).toHaveAccessibleDescription(JA._errors.required)
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(change(m)).toHaveAccessibleDescription(m._errors.required)
        const method = card(AIC.method.display_name)
        await expect(
          shown(field(m.ActivityInstanceForm.codelist, method))
        ).toHaveText('Method <A>')
        await expect(
          shown(field(m.ActivityInstanceForm.value, method))
        ).toHaveText('HPLC & "PINE"')
        await expect(
          field(m.ActivityInstanceForm.required_for_activity, step)
        ).toBeChecked()
        await expect(
          field(m.ActivityInstanceForm.default_selected, step)
        ).toBeChecked()
        await expect(
          field(m.ActivityInstanceForm.data_sharing, step)
        ).not.toBeChecked()
      }
      assert.equal((await o.reads()).length, count)

      await o.setLanguage('ja')
      await change(JA).fill('Units corrected')
      await button(JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [updated] = await o.writes()
      assert.equal(updated.op, 'update')
      assert.equal(updated.subitem, 'attributes')
      assert.equal(updated.uid, INSTANCE.uid)
      assert.equal(updated.data.name, INSTANCE.name)
      assert.equal(updated.data.topic_code, INSTANCE.topic_code)
      assert.equal(updated.data.change_description, 'Units corrected')
      assert.equal(updated.data.library_name, 'Sponsor')
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityInstanceForm.update_attributes_success },
      ])
      await expect.poll(o.route).toEqual({
        name: 'ActivityInstanceOverview',
        params: { id: INSTANCE.uid },
      })
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'link instances: loading, the version legend, named expand and remove buttons, the picker, and what it sends',
    async () => {
      const o = await open('linking')
      const { page, field, choose } = o
      const dialog = (title) =>
        page
          .locator('[data-cy="form-body"]')
          .filter({ has: page.locator('.dialog-title', { hasText: title }) })
      const linking = (m) => dialog(m.ActivityInstanceLinking.title)
      const button = (scope, name) =>
        scope.getByRole('button', { name, exact: true })
      const expandButton = (m, name) =>
        button(
          linking(m),
          fill(m.ActivityInstanceLinking.show_instance_groupings, { name })
        )

      // Loading: the spinner is named, in the current language.
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(
          linking(m).getByRole('progressbar', { name: m._global.loading })
        ).toBeVisible()
      }
      await o.setLanguage('ja')
      await o.release()
      await expect(
        linking(JA).getByText(LINKED[0].name, { exact: true }).first()
      ).toBeVisible()
      assert.deepEqual(await o.reads(), ['versions:' + ACTIVITY.uid])

      // An instance whose grouping the activity no longer has: its row opens to show that grouping.
      await expect(expandButton(JA, LINKED[1].name)).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expandButton(JA, LINKED[1].name).click()
      await expect(expandButton(JA, LINKED[1].name)).toHaveAttribute(
        'aria-expanded',
        'true'
      )

      const expectLinking = async (m, moved) => {
        const scope = linking(m)
        const l = m.ActivityInstanceLinking
        for (const text of [
          l.description,
          fill(l.latest_activity_version_named, { version: ACTIVITY.version }),
          l.legend_current,
          l.legend_previous,
          l.legend_older,
          l.legend_other_activity,
          l.grouping_removed,
          m.ActivityForms.activity_groupings,
        ])
          await expect(scope.getByText(text, { exact: true })).toBeVisible()
        await expect(scope.getByText(l.current_linking_title)).toBeVisible()
        await expect(scope.getByText(l.unassigned_warning)).toBeVisible()
        for (const text of [l.activity_instance, l.linked_activity_version])
          await expect(
            scope.getByRole('columnheader', { name: text, exact: true })
          ).toHaveCount(1)
        // Both offered instances were linked to the previous final version, 2.0, as read.
        await expect(
          scope.locator('.v-chip').filter({ hasText: /^2\.0$/ })
        ).toHaveCount(2)
        await expect(
          scope.getByText(`${GROUP_3.name} — ${SUBGROUP_3.name}`, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          scope.getByText(m.ActivityForms.activity_group, { exact: true })
        ).toHaveCount(2)
        await expect(field(l.activity_instance, scope)).toHaveCount(2)
        await expect(button(scope, l.move_from_other_activities)).toBeVisible()
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(scope, name)).toBeVisible()
        if (moved) {
          await expect(
            scope.getByText(
              fill(l.currently_linked_to_named, { name: FASTING.name }),
              { exact: true }
            )
          ).toBeVisible()
          await expect(
            scope.locator('strong', { hasText: FASTING.name })
          ).toHaveText(FASTING.name)
          await expect(
            button(scope, fill(l.remove_moved_instance_named, { name: moved }))
          ).toBeVisible()
          await expect(expandButton(m, moved)).toHaveAttribute(
            'aria-expanded',
            'true'
          )
        }
      }
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expectLinking(m)
      }
      assert.equal((await o.reads()).length, 1)

      // The picker: instances of any activity, searched and chosen by named checkboxes.
      await o.setLanguage('ja')
      await button(
        linking(JA),
        JA.ActivityInstanceLinking.move_from_other_activities
      ).click()
      const picker = (m) => dialog(m.ActivityInstancePicker.title)
      const pick = (m, name) =>
        picker(m).getByRole('checkbox', {
          name: fill(m.ActivityInstancePicker.select_instance, { name }),
          exact: true,
        })
      const glucose = PICKER_INSTANCES[1]
      await expect(pick(JA, glucose.name)).toBeVisible()
      await expect(pick(JA, PICKER_INSTANCES[2].name)).toBeVisible()
      // Already in the form, so not offered.
      await expect(pick(JA, LINKED[0].name)).toHaveCount(0)
      const search = (m) => field(m._global.search, picker(m))
      await search(JA).fill('gluc')
      await expect(pick(JA, PICKER_INSTANCES[2].name)).toHaveCount(0)
      await pick(JA, glucose.name).check()
      const pickerReads = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        const scope = picker(m)
        await expect(
          scope.getByText(m.ActivityInstancePicker.description)
        ).toBeVisible()
        for (const text of [
          m.ActivityInstancePicker.instance_name,
          m.ActivityInstancePicker.activity,
          m.ActivityInstancePicker.topic_code,
          m.ActivityInstancePicker.status,
        ])
          await expect(
            scope.getByRole('columnheader', { name: text, exact: true })
          ).toHaveCount(1)
        await expect(
          scope.getByRole('checkbox', {
            name: m.ActivityInstancePicker.select_all,
            exact: true,
          })
        ).toBeVisible()
        await expect(pick(m, glucose.name)).toBeChecked()
        await expect(search(m)).toHaveValue('gluc')
        // The activity, topic code and status as read.
        for (const text of [FASTING.name, glucose.topic_code, 'Final'])
          await expect(scope.getByText(text, { exact: true })).toBeVisible()
        await expect(
          button(scope, m.ActivityInstancePicker.add_selected)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, pickerReads)
      await button(picker(EN), EN.ActivityInstancePicker.add_selected).click()
      await expect(picker(EN)).toHaveCount(0)

      // The moved instance: its row opens to say where it is linked now, and it is given a grouping.
      await expandButton(EN, glucose.name).click()
      await choose(
        field(EN.ActivityInstanceLinking.activity_instance, linking(EN)).nth(1),
        glucose.name
      )
      await linking(EN).locator('.dialog-title').click()
      await expect(page.locator('.v-overlay--active .v-list-item')).toHaveCount(
        0
      )
      const linkingReads = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expectLinking(m, glucose.name)
        await expect(
          linking(m).locator('.v-chip').filter({ hasText: glucose.name })
        ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, linkingReads)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: one request for both instances, and the change description stays English.
      await o.setLanguage('ja')
      await button(linking(JA), JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.op, 'batchGroupings')
      assert.deepEqual(sent.data, {
        change_description:
          EN.ActivityInstanceLinking.change_description_default,
        items: [
          {
            activity_instance_uid: LINKED[0].uid,
            activity_groupings: [
              {
                activity_group_uid: GROUP.uid,
                activity_subgroup_uid: SUBGROUP.uid,
                activity_uid: ACTIVITY.uid,
              },
            ],
          },
          {
            activity_instance_uid: glucose.uid,
            activity_groupings: [
              {
                activity_group_uid: GROUP_2.uid,
                activity_subgroup_uid: SUBGROUP_2.uid,
                activity_uid: ACTIVITY.uid,
              },
            ],
          },
        ],
      })
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityInstanceLinking.update_success },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'link instances for an activity without instances: no table, the grouping, and nothing sent',
    async () => {
      const o = await open('linkingEmpty')
      const { page, field } = o
      const scope = (m) =>
        page.locator('[data-cy="form-body"]').filter({
          has: page.locator('.dialog-title', {
            hasText: m.ActivityInstanceLinking.title,
          }),
        })
      await expect(
        scope(JA).getByText(SUBGROUP_2.name, { exact: true })
      ).toBeVisible()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        const l = m.ActivityInstanceLinking
        await expect(scope(m).getByText(l.description)).toBeVisible()
        await expect(scope(m).getByText(l.current_linking_title)).toHaveCount(0)
        await expect(scope(m).getByText(l.unassigned_warning)).toHaveCount(0)
        await expect(
          scope(m).getByText(GROUP_2.name, { exact: true })
        ).toBeVisible()
        await expect(field(l.activity_instance, scope(m))).toHaveCount(1)
      }
      assert.deepEqual(await o.reads(), ['versions:' + OTHER_ACTIVITY.uid])
      await o.setLanguage('ja')
      await scope(JA)
        .getByRole('button', { name: JA._global.save, exact: true })
        .click()
      await expect.poll(o.events).toEqual(['close'])
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityInstanceLinking.update_success },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'choose terms from a codelist: the search, both tables, named choices, and what is chosen',
    async () => {
      const o = await open('terms')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      const s = (m) => m.TermsSelectionForm
      await field(s(JA).search_for_codelists, body).fill('yes')
      const codelistChoice = (m) =>
        body.getByRole('radio', {
          name: fill(s(m).select_codelist_row, {
            name: CODELISTS_FOUND[0].sponsor_preferred_name,
          }),
          exact: true,
        })
      await codelistChoice(JA).check()
      const termChoice = (m, name) =>
        body.getByRole('radio', {
          name: fill(s(m).select_term_row, { name }),
          exact: true,
        })
      await termChoice(JA, 'Yes <PINE>').check()
      const reads = await o.settled()
      assert.deepEqual(
        [...new Set(await o.reads())],
        ['codelists:search:yes', 'codelistTerms:CTCodelist_PINE_NY']
      )
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(
          body.locator('.v-card-title > .dialog-title').first()
        ).toHaveText(s(m).title)
        await expect(field(s(m).search_for_codelists, body)).toHaveValue('yes')
        for (const key of [
          'search_by_codelist',
          'search_by_term',
          'ordinal_codelists',
          'response_codelists',
          'whole_word_match',
        ])
          await expect(field(s(m)[key], body)).toBeAttached()
        await expect(field(s(m).response_codelists, body)).toBeChecked()
        for (const text of [s(m).select_codelist, s(m).select_terms])
          await expect(body.getByText(text, { exact: true })).toBeVisible()
        // Both tables' headers; the codelist table's were looked up once before this batch.
        for (const [text, count] of [
          [s(m).library, 2],
          [s(m).sponsor_name, 2],
          [s(m).submission_value, 2],
          ['UID', 1],
          [s(m).concept_id, 1],
        ])
          await expect(
            body.getByRole('columnheader', { name: text, exact: true })
          ).toHaveCount(count)
        await expect(codelistChoice(m)).toBeChecked()
        await expect(termChoice(m, 'Yes <PINE>')).toBeChecked()
        await expect(termChoice(m, 'No')).not.toBeChecked()
        for (const text of ['No Yes Response <PINE>', 'NY', 'C49488'])
          await expect(body.getByText(text, { exact: true })).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads)
      await body
        .getByRole('button', { name: EN._global.save, exact: true })
        .click()
      await expect.poll(o.events).toEqual(['selected', 'close'])
      assert.deepEqual(await o.models(), {
        codelist: 'CTCodelist_PINE_NY',
        termSelection: 'C_NY_Y',
      })
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'choose several terms from a codelist, as the item class field does: the headers reword and checked terms stay',
    async () => {
      const o = await open('termsMultiple')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      const s = (m) => m.TermsSelectionForm
      await field(s(JA).search_for_codelists, body).fill('yes')
      await body
        .getByRole('radio', {
          name: fill(s(JA).select_codelist_row, {
            name: CODELISTS_FOUND[0].sponsor_preferred_name,
          }),
          exact: true,
        })
        .check()
      // The term rows are NNTable's own show-select rows; their checkboxes have no name yet (NNTable work).
      const termBox = (name) =>
        body
          .getByRole('row')
          .filter({ has: page.getByText(name, { exact: true }) })
          .getByRole('checkbox')
      await termBox('Yes <PINE>').check()
      const reads = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        for (const [text, count] of [
          [s(m).library, 2],
          [s(m).sponsor_name, 2],
          [s(m).submission_value, 2],
          [s(m).concept_id, 1],
        ])
          await expect(
            body.getByRole('columnheader', { name: text, exact: true })
          ).toHaveCount(count)
        await expect(termBox('Yes <PINE>')).toBeChecked()
        await expect(termBox('No')).not.toBeChecked()
      }
      assert.equal((await o.reads()).length, reads)
      await body
        .getByRole('button', { name: EN._global.save, exact: true })
        .click()
      await expect.poll(o.events).toEqual(['selected', 'close'])
      assert.deepEqual(await o.models(), {
        codelist: 'CTCodelist_PINE_NY',
        termSelection: ['C_NY_Y'],
      })
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'choose a test from paired codelists: the term search and the named choice',
    async () => {
      const o = await open('pairedTerms')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      const s = (m) => m.TermsSelectionForm
      const choice = (m) =>
        body.getByRole('radio', {
          name: fill(s(m).select_term_row, {
            name: PAIRED_TERMS[0].name_submission_value,
          }),
          exact: true,
        })
      await choice(JA).check()
      const reads = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(field(s(m).search_for_term, body)).toBeAttached()
        await expect(field(s(m).search_for_codelists, body)).toHaveCount(0)
        await expect(field(s(m).search_by_codelist, body)).toHaveCount(0)
        for (const text of [
          s(m).library,
          s(m).name_submission_value,
          s(m).code_submission_value,
          s(m).concept_id,
        ])
          await expect(
            body.getByRole('columnheader', { name: text, exact: true })
          ).toHaveCount(1)
        await expect(choice(m)).toBeChecked()
        for (const text of ['Hemoglobin A1C <PINE>', 'HBA1C', 'C64849'])
          await expect(body.getByText(text, { exact: true })).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads)
      await body
        .getByRole('button', { name: EN._global.save, exact: true })
        .click()
      await expect.poll(o.events).toEqual(['selected', 'close'])
      assert.deepEqual(await o.models(), { termSelection: 'C_TEST_HBA1C' })
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'the wizard switched off: the dialog and its named close button',
    async () => {
      const o = await open('disabled')
      const { page } = o
      const card = page.locator('.v-overlay--active .v-card')
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(card.locator('.dialog-title')).toHaveText(
          m.FeatureDisabledDialog.title
        )
        await expect(
          card.getByText(m.FeatureDisabledDialog.message, { exact: true })
        ).toBeVisible()
        // The icon in the title and the button at the foot both close.
        await expect(
          card.getByRole('button', { name: m._global.close, exact: true })
        ).toHaveCount(2)
      }
      await card
        .getByRole('button', { name: EN._global.close, exact: true })
        .first()
        .click()
      await expect.poll(o.events).toEqual(['close'])
      assert.deepEqual(await o.reads(), [])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )
})

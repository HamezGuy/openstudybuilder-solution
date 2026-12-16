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

// PLAN-42: the forms the study list and the study structure tables open, rendered from the shipped English and
// Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the study API: add and edit a study, the
// new-study wizard with its copy step, the arm dialog (edit, read-only, failed reads), the branch arm wizard (copy
// from a study, edit), the cohort dialog, the epoch wizard (copy from a study with its preview, edit), the element
// wizard (copy from a study, edit) and the cohorts stepper (design class, copying arms, cohorts with their source
// variable, linking with the branch dialog). Values read from the server are drawn exactly as read and escaped once;
// what the forms send stays as it is today (the source variable is saved as its English name in every language); a
// language change rewords the open form, its step titles, headers and shown messages from what it already read: no
// new read, nothing sent, and typed text, choices, the current step and focus stay.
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
const SOURCE_UID = 'Study_PINE_101'
const SOURCE_ID = 'PS-PINE-101'
const SOURCE_LABEL = `${SOURCE_ID} (PINE <101>)`
const STUDIES = [
  {
    uid: SOURCE_UID,
    current_metadata: {
      identification_metadata: {
        study_id: SOURCE_ID,
        study_acronym: 'PINE <101>',
      },
    },
  },
  {
    uid: STUDY_UID,
    current_metadata: {
      identification_metadata: {
        study_id: 'PS-PINE-204',
        study_acronym: 'PINE',
      },
    },
  },
]
const STUDY_IDS = STUDIES.map((study) => ({
  uid: study.uid,
  id: study.current_metadata.identification_metadata.study_id,
  acronym: study.current_metadata.identification_metadata.study_acronym,
}))
const DAY = 'UnitDefinition_PINE_day'
const UNITS = [
  { uid: DAY, name: 'days' },
  { uid: 'UnitDefinition_PINE_week', name: 'weeks' },
  { uid: 'UnitDefinition_PINE_hour', name: 'hours' },
]

const ARM_TYPE = {
  term_uid: 'C_PINE_AT_1',
  sponsor_preferred_name: 'Investigational <Arm>',
}
const ARM_NAME = 'PINE <b>low</b> dose'
const BRANCH_NAME = 'Branch <i>A</i>'
const ARM = {
  arm_uid: 'StudyArm_PINE_1',
  study_uid: STUDY_UID,
  order: 1,
  name: ARM_NAME,
  short_name: 'LOW',
  label: 'Low & "dose"',
  code: 'A1',
  randomization_group: 'R1',
  number_of_subjects: 40,
  description: 'Daily <dose>',
  arm_colour: '#C5E1A5',
  arm_type: ARM_TYPE,
  data_origin_type_uid: null,
  data_origin_description: null,
  arm_connected_branch_arms: [{ name: BRANCH_NAME }],
}
const ARMS = [
  ARM,
  {
    arm_uid: 'StudyArm_PINE_2',
    study_uid: STUDY_UID,
    order: 2,
    name: 'Placebo',
    short_name: 'PBO',
    number_of_subjects: 20,
    arm_type: { term_uid: 'C_PINE_AT_2', sponsor_preferred_name: 'Placebo' },
  },
]
const ORIGIN = 'Protocol <origin>'
const TERMS = {
  armTypes: [ARM_TYPE],
  armDataOrigins: [
    {
      term_uid: 'C_PINE_DO_1',
      sponsor_preferred_name: ORIGIN,
      name_status: 'Final',
      attributes_status: 'Final',
    },
  ],
}
const BRANCH = {
  branch_arm_uid: 'StudyBranchArm_PINE_1',
  name: BRANCH_NAME,
  short_name: 'BA',
  randomization_group: 'RA',
  code: 'BA1',
  number_of_subjects: 10,
  description: 'First & "best"',
  arm_root: { arm_uid: ARM.arm_uid, name: ARM_NAME },
}
// Branch arms of the source study: the first sits under an arm of the same name as one of this study's arms.
const SOURCE_BRANCHES = [
  {
    branch_arm_uid: 'StudyBranchArm_PINE_101_1',
    name: 'Source <b>branch</b>',
    short_name: 'SB',
    randomization_group: 'RS',
    code: 'SB1',
    number_of_subjects: 5,
    description: 'Copied',
    arm_root: { arm_uid: 'StudyArm_PINE_101_1', name: ARM_NAME },
  },
  {
    branch_arm_uid: 'StudyBranchArm_PINE_101_2',
    name: 'Second branch',
    short_name: 'S2',
    number_of_subjects: 5,
    arm_root: { arm_uid: 'StudyArm_PINE_101_2', name: 'Placebo' },
  },
]
const COHORT = {
  cohort_uid: 'StudyCohort_PINE_1',
  name: 'Cohort <1>',
  short_name: 'C1',
  code: '01',
  number_of_subjects: 30,
  description: 'Adults & "teens"',
  arm_roots: [{ arm_uid: ARM.arm_uid, name: ARM_NAME }],
  branch_arm_roots: [
    { branch_arm_uid: BRANCH.branch_arm_uid, name: BRANCH_NAME },
  ],
}

const EPOCH_CONFIGS = [
  {
    type: 'C_PINE_ET_1',
    type_name: 'Treatment <Type>',
    subtype: 'C_PINE_EST_1',
    subtype_name: 'Treatment <Sub>',
  },
]
const EPOCH = {
  uid: 'StudyEpoch_PINE_1',
  epoch_name: 'Treatment <1>',
  study_visit_count: 2,
  epoch_type_ctterm: {
    term_uid: 'C_PINE_ET_1',
    sponsor_preferred_name: 'Treatment <Type>',
  },
  epoch_subtype_ctterm: {
    term_uid: 'C_PINE_EST_1',
    sponsor_preferred_name: 'Treatment <Sub>',
  },
  epoch_type_name: 'Treatment <Type>',
  epoch_subtype_name: 'Treatment <Sub>',
  start_rule: 'After <consent>',
  end_rule: 'Day 28',
  description: 'Main & "only"',
  color_hash: '#FFAB91',
}
const SOURCE_EPOCH_NAME = 'Run-in <A>'
const SOURCE_EPOCHS = [
  {
    uid: 'StudyEpoch_PINE_101_1',
    epoch_name: SOURCE_EPOCH_NAME,
    epoch_ctterm: {
      term_uid: 'C_PINE_EP_1',
      sponsor_preferred_name: SOURCE_EPOCH_NAME,
    },
    epoch_type_ctterm: {
      term_uid: 'C_PINE_ET_2',
      sponsor_preferred_name: 'Pre-treatment',
    },
    epoch_subtype_ctterm: {
      term_uid: 'C_PINE_EST_3',
      sponsor_preferred_name: 'Run-in',
    },
    start_rule: 'Screened',
    end_rule: 'Randomised',
    description: 'Run-in & wash-out',
    color_hash: '#80DEEA',
  },
]
const EPOCH_PREVIEW = {
  items: [
    {
      response_code: 201,
      content: {
        order: 3,
        epoch_name: SOURCE_EPOCH_NAME,
        epoch_type_ctterm: { sponsor_preferred_name: 'Pre-treatment' },
        epoch_subtype_ctterm: { sponsor_preferred_name: 'Run-in' },
      },
    },
  ],
  affected_existing: [
    { current_epoch_name: 'Treatment 1', proposed_epoch_name: 'Treatment <2>' },
  ],
}

const ELEMENT_CONFIGS = [
  {
    type: 'C_PINE_ELT_1',
    type_name: 'Treatment <El>',
    subtype: 'C_PINE_ELS_1',
    subtype_name: 'Dosing <El>',
  },
]
const ELEMENT_NAME = 'Dose <b>A</b> & "run-in"'
const SOURCE_ELEMENTS = [
  {
    element_uid: 'StudyElement_PINE_101_1',
    name: ELEMENT_NAME,
    short_name: 'DA',
    code: 'C_PINE_ELT_1',
    element_subtype: { term_uid: 'C_PINE_ELS_1', term_name: 'Dosing <El>' },
    planned_duration: null,
    start_rule: 'Day 1',
    end_rule: 'Day 7',
    description: 'Dose <A>',
    element_colour: '#FFE082',
  },
]
// An element read without a draft revision: the form may not be saved until it is reviewed again.
const ELEMENT = {
  ...SOURCE_ELEMENTS[0],
  element_uid: 'StudyElement_PINE_1',
  element_subtype_uid: 'C_PINE_ELS_1',
  planned_duration: {
    duration_value: 7,
    duration_unit_code: { uid: DAY, name: 'days' },
  },
  edit_revision: null,
}

const SOURCE_ARM_NAME = 'Active <b>high</b>'
const SOURCE_ARMS = [
  {
    arm_uid: 'StudyArm_PINE_101_1',
    name: SOURCE_ARM_NAME,
    short_name: 'HIGH',
    label: 'High',
    code: 'H1',
    randomization_group: 'RH',
    number_of_subjects: 25,
    description: 'High <dose>',
    arm_type: { term_uid: 'C_PINE_AT_1', term_name: 'Investigational <Arm>' },
  },
]
const COHORTS = [
  { ...COHORT, branch_arm_roots: [{ number_of_subjects: 30 }] },
  {
    cohort_uid: 'StudyCohort_PINE_2',
    name: 'Cohort 2',
    short_name: 'C2',
    code: '02',
    number_of_subjects: 0,
  },
]
const SOURCE_VARIABLE = {
  source_variable: 'Cohort',
  source_variable_description: 'By <age>',
  start_date: '2025-06-02T09:30:00Z',
}
// The linking matrix: one arm with one branch per cohort.
const STRUCTURE = [
  {
    uid: ARM.arm_uid,
    name: ARM_NAME,
    short_name: 'LOW',
    number_of_subjects: 30,
    study_cohorts: [
      {
        uid: COHORT.cohort_uid,
        name: COHORT.name,
        short_name: 'C1',
        study_branch_arms: [
          {
            uid: BRANCH.branch_arm_uid,
            name: BRANCH_NAME,
            short_name: 'BA',
            number_of_subjects: 30,
          },
        ],
      },
      {
        uid: 'StudyCohort_PINE_2',
        name: 'Cohort 2',
        short_name: 'C2',
        study_branch_arms: [],
      },
    ],
  },
  {
    uid: 'StudyArm_PINE_2',
    name: 'Placebo',
    short_name: 'PBO',
    number_of_subjects: 0,
    study_cohorts: [
      {
        uid: COHORT.cohort_uid,
        name: COHORT.name,
        short_name: 'C1',
        study_branch_arms: [],
      },
      {
        uid: 'StudyCohort_PINE_2',
        name: 'Cohort 2',
        short_name: 'C2',
        study_branch_arms: [],
      },
    ],
  },
]

const PROJECTS = [
  {
    project_number: 'PINE',
    name: 'Pine <programme>',
    brand_name: 'Pinea & Co',
  },
]
const STATS = {
  arm_count: 2,
  branch_count: 3,
  cohort_count: 1,
  element_count: 4,
  epoch_count: 5,
  epoch_footnote_count: 0,
  visit_count: 6,
  visit_footnote_count: 1,
  study_activity_count: 7,
  study_activity_schedule_count: 8,
}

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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component, props)) })
      app.use(createPinia()).use(router).use(i18n).use(vuetify).use(formRules)
      app.provide('notificationHub', {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      })
      app.provide('roles', roles)
      app.config.globalProperties.$roles = roles
      await router.replace('/')
      app.mount('#app')
    }
  `
  const form = (file, props, before = '') => `
    import { mount, on } from '/prelude.js'
    import Form from '@/components/studies/${file}.vue'
    ${before}
    await mount(Form, ${props})`
  // Page name: [module, flags]. fail: reads the server refuses. readOnly: the account may read studies but not
  // write them. holdProjects: the project list has not arrived yet.
  const pages = {
    studyAdd: [form('StudyForm', `{ open: true, onClose: on('close') }`), {}],
    studyLoading: [
      form('StudyForm', `{ open: true, onClose: on('close') }`),
      { holdProjects: true },
    ],
    studyEditFails: [
      form(
        'StudyForm',
        `{ open: true, editedStudy: { uid: '${STUDY_UID}' }, onClose: on('close') }`
      ),
      { fail: ['study:' + STUDY_UID] },
    ],
    // The study list has read the projects before it opens the wizard.
    creation: [
      form(
        'StudyCreationForm',
        `{ onClose: on('close') }`,
        `import { useStudiesManageStore } from '@/stores/studies-manage'
         await useStudiesManageStore().fetchProjects()`
      ),
      {},
    ],
    armEdit: [
      form(
        'StudyArmsForm',
        `{ open: true, editedArm: { arm_uid: '${ARM.arm_uid}' }, onClose: on('close') }`
      ),
      {},
    ],
    armFails: [
      form(
        'StudyArmsForm',
        `{ open: true, editedArm: { arm_uid: '${ARM.arm_uid}' }, onClose: on('close') }`
      ),
      { fail: ['arm:' + ARM.arm_uid] },
    ],
    armOriginsFail: [
      form(
        'StudyArmsForm',
        `{ open: true, editedArm: { arm_uid: '${ARM.arm_uid}' }, originOnly: true, onClose: on('close') }`
      ),
      { fail: ['terms:armDataOrigins'] },
    ],
    armReadOnly: [
      form('StudyArmsForm', `{ open: true, onClose: on('close') }`),
      { readOnly: true },
    ],
    branchCopy: [
      form(
        'StudyBranchesForm',
        `{ arms: ${JSON.stringify(ARMS)}, onClose: on('close') }`
      ),
      {},
    ],
    branchEdit: [
      form(
        'StudyBranchesForm',
        `{ editedBranchArm: { branch_arm_uid: '${BRANCH.branch_arm_uid}' }, arms: ${JSON.stringify(ARMS)},
           onClose: on('close') }`
      ),
      {},
    ],
    cohortEdit: [
      form(
        'StudyCohortsForm',
        `{ open: true, editedCohort: ${JSON.stringify(COHORT)}, arms: ${JSON.stringify(ARMS)},
           branches: [${JSON.stringify(BRANCH)}], onClose: on('close') }`
      ),
      {},
    ],
    epochCopy: [form('StudyEpochForm', `{ onClose: on('close') }`), {}],
    epochEdit: [
      form(
        'StudyEpochForm',
        // The epochs table passes its row, with the number of visits in the epoch.
        `{ studyEpoch: ${JSON.stringify(EPOCH)}, onClose: on('close') }`
      ),
      // All three lag times show on a study migrated from MMA with the lag time flag on.
      { study_epoch_lag_time: true, migratedStudy: true },
    ],
    elementCopy: [form('StudyElementsForm', `{ onClose: on('close') }`), {}],
    elementEdit: [
      form(
        'StudyElementsForm',
        `{ editedElement: { element_uid: '${ELEMENT.element_uid}' }, onClose: on('close') }`
      ),
      {},
    ],
    stepperClass: [
      form(
        'CohortsStepper',
        `{ designClass: '', initialStep: 1, onClose: on('close') }`
      ),
      {},
    ],
    stepperCohorts: [
      form(
        'CohortsStepper',
        `{ designClass: 'Study with cohorts, branches and subpopulations', initialStep: 3,
           onClose: on('close') }`
      ),
      {},
    ],
    stepperLinking: [
      form(
        'CohortsStepper',
        `{ designClass: 'Study with cohorts, branches and subpopulations', initialStep: 4,
           onClose: on('close') }`
      ),
      {},
    ],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      if (flags().fail?.includes(name)) return Promise.reject(new Error('refused'))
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
    '@/api/arms': `${io}
      export default {
        getStudyArm: (study, uid) => read('arm:' + uid, ${JSON.stringify(ARM)}),
        create: (study, data) => write('createArm', data, { ...data, arm_uid: 'StudyArm_PINE_NEW' }),
        edit: (study, data, uid) => write('editArm:' + uid, data),
        getStudyBranchArm: (study, uid) => read('branchArm:' + uid, ${JSON.stringify(BRANCH)}),
        getAllBranchesForArm: (study, armUid) => read('branchesForArm:' + armUid, []),
        createBranchArm: (study, data) => write('createBranchArm', data),
        editBranchArm: (study, uid, data) => write('editBranchArm:' + uid, data),
        getAllBranchArms: (study) => read('branchArms:' + study, { items: ${JSON.stringify(SOURCE_BRANCHES)},
          total: ${SOURCE_BRANCHES.length} }),
        copyBranchArmsFromStudy: (study, source) => write('copyBranchArms', { study, source }),
        editCohort: (study, uid, data) => write('editCohort:' + uid, data),
        createCohort: (study, data) => write('createCohort', data),
        getStudyCohort: (study, uid) => read('cohort:' + uid, ${JSON.stringify(COHORT)}),
        getStudyElementsAllowedConfigs: () => read('elementConfigs', ${JSON.stringify(ELEMENT_CONFIGS)}),
        getStudyElement: (study, uid) => read('element:' + uid, ${JSON.stringify(ELEMENT)}),
        addStudyElement: (study, data) => write('addElement', data),
        editStudyElement: (study, uid, data) => write('editElement:' + uid, data),
        getStudyElements: (study) => read('elements:' + study, { items: ${JSON.stringify(SOURCE_ELEMENTS)} }),
        copyElementsFromStudy: (study, source) => write('copyElements', { study, source }),
        getAllForStudy: (study) => read('arms:' + study,
          { items: study === '${SOURCE_UID}' ? ${JSON.stringify(SOURCE_ARMS)} : ${JSON.stringify(ARMS)} }),
        getAllCohorts: (study) => read('cohorts:' + study, { items: ${JSON.stringify(COHORTS)} }),
      }`,
    '@/api/study': `${io}
      export default {
        getAllList: () => read('studyList', ${JSON.stringify(STUDIES)}),
        // The short list: identifier and acronym only.
        getIds: () => read('studyIds', ${JSON.stringify(STUDY_IDS)}),
        getStudy: (uid) => read('study:' + uid, {}),
        cloneStudy: (uid, data) => write('cloneStudy:' + uid, data, { uid: 'Job_PINE_1' }),
        getStudyDesignFigureSvg: (uid) => read('designSvg:' + uid,
          '<svg xmlns="http://www.w3.org/2000/svg"><text>Arm &lt;A&gt;</text></svg>'),
        getStructureStatistics: (uid) => read('statistics:' + uid, ${JSON.stringify(STATS)}),
      }`,
    '@/api/studyEpochs': `${io}
      export default {
        getAllowedConfigs: () => read('epochConfigs', ${JSON.stringify(EPOCH_CONFIGS)}),
        getStudyEpoch: (study, uid) => read('epoch:' + uid, ${JSON.stringify(EPOCH)}),
        getPreviewEpoch: () => read('epochName', { epoch: 'C_PINE_EP_9', epoch_name: 'Treatment <1>' }),
        getStudyEpochs: (study) => read('epochs:' + study, { items: ${JSON.stringify(SOURCE_EPOCHS)} }),
        studyEpochsBatchPreview: (study, data) => read('epochPreview', ${JSON.stringify(EPOCH_PREVIEW)}),
        studyEpochsBatchActions: (study, data) => write('epochBatch', data,
          data.map(() => ({ response_code: 201, content: {} }))),
        addStudyEpoch: (study, data) => write('addEpoch', data),
        updateStudyEpoch: (study, uid, data) => write('updateEpoch:' + uid, data),
      }`,
    '@/api/units': `${io}
      export default { getBySubset: (subset) => read('units:' + subset, { items: ${JSON.stringify(UNITS)} }) }`,
    '@/api/cohorts': `${io}
      const created = (payload) => payload.map((item, index) => ({ response_code: 201,
        content: { ...item.content, arm_uid: item.content.arm_uid ?? 'StudyArm_PINE_NEW_' + index,
          arm_type: { term_uid: item.content.arm_type_uid } } }))
      export default {
        checkDesignClassEditable: () => read('designClassEditable', true),
        setStudyDesignClass: (study, data) => write('setDesignClass', data),
        changeStudyDesignClass: (study, data) => write('changeDesignClass', data),
        getSourceVariable: () => read('sourceVariable', ${JSON.stringify(SOURCE_VARIABLE)}),
        setSourceVariable: (study, data) => write('setSourceVariable', data),
        editSourceVariable: (study, data) => write('editSourceVariable', data),
        armsBatchActions: (study, payload) => write('armsBatch', payload, created(payload)),
        cohortsBatchActions: (study, payload) => write('cohortsBatch', payload,
          payload.map((item) => ({ response_code: 200, content: item.content }))),
        branchesBatchActions: (study, payload) => write('branchesBatch', payload,
          payload.map(() => ({ response_code: 200, content: {} }))),
        copyArmsFromStudy: (study, source) => write('copyArms', { study, source }),
        getStudyStructure: () => read('structure', ${JSON.stringify(STRUCTURE)}),
        removeArm: (study, uid) => write('removeArm:' + uid, null),
        removeCohort: (study, uid) => write('removeCohort:' + uid, null),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      const terms = ${JSON.stringify(TERMS)}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name,
          { items: terms[name] ?? [], total: (terms[name] ?? []).length }),
      }`,
    '@/api/studyTemplate': `${io}
      export default { getStudyTemplate: () => read('studyTemplate', { study_uid: 'Study_PINE_TEMPLATE' }) }`,
    '@/api/jobs': `${io}
      export default {
        waitForJobCompletion: (uid, name) => write('job:' + uid, name, { uid: 'Study_PINE_NEW' }).then((r) => r.data),
      }`,
    '@/api/repository': 'export default {}',
    // The study forms read the installation's settings (the study number pattern) once; this one sets none.
    '@/api/settings': `${io}
      export default { getSettings: () => read('settings', {}) }`,
    '@/stores/app':
      'const store = { studyNumberLength: 4 }; export const useAppStore = () => store',
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}' },
        selectedStudyVersion: null,
        migratedStudy: Boolean(window.fixture.flags.migratedStudy),
        units: ${JSON.stringify(UNITS)},
        async selectStudy(study) { window.fixture.writes.push({ name: 'selectStudy', data: study }) },
      }))`,
    '@/stores/studies-manage': `${io}
      import { reactive } from 'vue'
      const projects = ${JSON.stringify(PROJECTS)}
      let store
      export const useStudiesManageStore = () => (store ??= reactive({
        projects: [],
        fetchProjects() {
          window.fixture.reads.push('projects')
          const done = () => { store.projects = copy(projects) }
          if (!flags().holdProjects) return Promise.resolve(done())
          return new Promise((resolve) => { window.fixture.release = () => resolve(done()) })
        },
        getProjectByNumber: (number) => store.projects.find((p) => p.project_number === number),
        addStudy: (data) => write('addStudy', data, { uid: 'Study_PINE_NEW' }),
        editStudyIdentification: (uid, data) => write('editStudy:' + uid, data),
      }))`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({
      checkPermission: (role) => !(window.fixture.flags.readOnly && role === 'Study.Write') })`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-structure-forms-test-'))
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
        'lodash/isEqual',
        'lodash/isEmpty',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'structure-forms-fixture',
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
        name: 'structure-forms-pages',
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
    // The number of reads once the form has stopped reading.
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
    // A select's input lies under its field: open the menu from the field.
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
      body: page.locator('[data-cy="form-body"]'),
    }
  }
}

// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
const expectHeaders = async (scope, titles) => {
  for (const title of titles)
    await expect(header(scope, title), title).toHaveCount(1)
}
const stepTitles = (body) => body.locator('.v-stepper-item__title')
// The open step of a wizard.
const activeStep = (body) => body.locator('.v-window-item--active')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })

test('the study structure and study list forms read in Japanese and English and send what they sent before', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders; the English the forms
  // showed stays exactly as it was.
  for (const [section, key] of [
    ['StudySelectionTable', 'remove_selected_item'],
    ['CohortsStepper', 'source_variable_cohort'],
    ['CohortsStepper', 'source_variable_subgroup'],
    ['CohortsStepper', 'source_variable_stratum'],
    ['CohortsStepper', 'total_named'],
    ['CohortsStepper', 'branch_participants_named'],
    ['CohortsStepper', 'edit_branch_named'],
  ]) {
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      JA[section][key].match(/\{\w+\}/g),
      EN[section][key].match(/\{\w+\}/g),
      `${section}.${key}`
    )
  }
  // The source variable is saved as its English name; its choices read as the English catalog always showed.
  assert.deepEqual(
    ['cohort', 'subgroup', 'stratum'].map(
      (key) => EN.CohortsStepper[`source_variable_${key}`]
    ),
    ['Cohort', 'Subgroup', 'Stratum']
  )
  assert.deepEqual(
    ['cohort', 'subgroup', 'stratum'].map((key) => EN.CohortsStepper[key]),
    ['Cohort', 'Subgroup', 'Stratum']
  )
  // The stepper's help names the choices as its list shows them.
  for (const key of ['cohort', 'subgroup', 'stratum']) {
    assert.ok(
      JA._help.CohortsStepper.source_var.includes(
        JA.CohortsStepper[`source_variable_${key}`]
      ),
      key
    )
    assert.ok(
      EN._help.CohortsStepper.source_var.includes(
        EN.CohortsStepper[`source_variable_${key}`]
      ),
      key
    )
  }

  await t.test(
    'add study: labels, the required pair, values as read and a save',
    async () => {
      const o = await open('studyAdd')
      const { page, body, field, choose } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyForm.add_title
      )
      const before = await o.settled()
      // The projects and the installation's settings, each once.
      assert.deepEqual(await o.reads(), ['projects', 'settings'])
      const labels = (m) => [
        m.StudyForm.project_id,
        m.StudyForm.project_name,
        m.StudyForm.brand_name,
        m.StudyForm.number,
        m.StudyForm.acronym,
        m.StudyForm.study_id,
      ]
      // The project's name and brand are drawn as read.
      await choose(field(JA.StudyForm.project_id, body), 'PINE')
      await expect(field(JA.StudyForm.project_name, body)).toHaveValue(
        PROJECTS[0].name
      )
      await expect(field(JA.StudyForm.brand_name, body)).toHaveValue(
        PROJECTS[0].brand_name
      )
      // Save without a number or an acronym: both say one of them is needed, and nothing is sent.
      await button(body, JA._global.save).click()
      const number = (m) => field(m.StudyForm.number, body)
      const acronym = (m) => field(m.StudyForm.acronym, body)
      for (const input of [number(JA), acronym(JA)])
        await expect(input).toHaveAccessibleDescription(
          JA.StudyForm.one_of_two_error_message
        )
      await acronym(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyForm.add_title
        )
        for (const label of labels(m))
          await expect(field(label, body), label).toBeAttached()
        // The messages on screen are worded again in the new language.
        for (const input of [number(m), acronym(m)])
          await expect(input).toHaveAccessibleDescription(
            m.StudyForm.one_of_two_error_message
          )
        await expect(field(m.StudyForm.project_id, body)).toHaveCount(1)
        await expect(body.getByText('PINE', { exact: true })).toBeVisible()
        assert.equal(
          await page.evaluate(() => document.activeElement?.id),
          'studyAcronym'
        )
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Saved in English: the same request as before and the notice in English.
      await number(EN).fill('0204')
      await expect(field(EN.StudyForm.study_id, body)).toHaveValue('PINE-0204')
      await button(body, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [added] = await o.writes()
      assert.deepEqual(added, {
        name: 'addStudy',
        data: { project_number: 'PINE', study_number: '0204' },
      })
      assert.deepEqual(await o.notices(), [{ msg: EN.StudyForm.add_success }])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'study form: the loading state and a study that could not be read',
    async () => {
      const loading = await open('studyLoading')
      const progress = loading.body.getByRole('progressbar')
      await expect(progress).toHaveAccessibleName(JA._global.loading)
      for (const [language, m] of LANGUAGES) {
        await loading.setLanguage(language)
        await expect(progress).toHaveAccessibleName(m._global.loading)
      }
      await loading.page.evaluate(() => window.fixture.release())
      await expect(progress).toHaveCount(0)
      await expect(
        loading.field(EN.StudyForm.project_id, loading.body)
      ).toBeEnabled()
      assert.deepEqual(loading.errors, [])
      await loading.page.close()

      const o = await open('studyEditFails')
      const { body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyForm.edit_title
      )
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.v-alert')).toHaveText(
          m.Workspace.detail_unavailable
        )
        await expect(button(body, m._global.save)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
      await o.page.close()
    }
  )

  await t.test(
    'new study wizard: creation modes, the copy step with counts and help, and the clone request',
    async () => {
      const o = await open('creation')
      const { page, body, field, choose } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyCreationForm.title
      )
      // The template study answered, so the third mode is offered.
      const radio = (name) => body.getByRole('radio', { name, exact: true })
      await expect(
        radio(JA.StudyCreationForm.create_from_template)
      ).toBeVisible()
      await expect(stepTitles(body)).toHaveText([
        JA.StudyCreationForm.step1_title,
      ])
      await radio(JA.StudyCreationForm.create_from_study).check()
      await choose(field(JA.StudyForm.project_id, body), 'PINE')
      await field(JA.StudyForm.number, body).fill('0205')
      await field(JA.StudyForm.number, body).focus()
      const before = await o.settled()
      const expectStudyStep = async (m) => {
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyCreationForm.title
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyCreationForm.step1_title,
          m.StudyCreationForm.step2_title,
        ])
        await expect(
          body.getByText(m.StudyCreationForm.creation_mode_title, {
            exact: true,
          })
        ).toBeVisible()
        for (const name of [
          m.StudyCreationForm.create_from_scratch,
          m.StudyCreationForm.create_from_study,
        ])
          await expect(radio(name)).toBeVisible()
        await expect(
          body.getByText(m.StudyCreationForm.create_from_template, {
            exact: true,
          })
        ).toBeVisible()
        await expect(radio(m.StudyCreationForm.create_from_study)).toBeChecked()
        await expect(
          body.getByText(m.StudyCreationForm.copy_notice, { exact: true })
        ).toBeVisible()
        await expect(field(m.StudyForm.number, body)).toHaveValue('0205')
        await expect(field(m.StudyForm.study_id, body)).toHaveValue('PINE-0205')
        await expect(button(body, m._global.continue)).toBeVisible()
      }
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectStudyStep(m)
        assert.equal(await o.focused(), '0205')
      }
      assert.equal((await o.reads()).length, before)

      // The copy step: the source study, the preview as read and sanitised, and what to copy with its counts.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      const step = activeStep(body)
      await expect(
        step.getByText(JA.StudyStructureCopyForm.title1, { exact: true })
      ).toBeVisible()
      await choose(
        field(JA.StudyQuickSelectForm.study_id_or_acronym, step),
        SOURCE_LABEL
      )
      await expect(step.locator('svg text')).toHaveText('Arm <A>')
      const copyLabels = (m) => [
        fill(m.StudyStructureCopyForm.arms, { count: 2 }),
        fill(m.StudyStructureCopyForm.elements, { count: 4 }),
        fill(m.StudyStructureCopyForm.epochs, { count: 5 }),
        fill(m.StudyStructureCopyForm.study_activities, { count: 7 }),
      ]
      const box = (name) => step.getByRole('checkbox', { name, exact: true })
      await box(copyLabels(JA)[0]).check()
      await expect(
        box(fill(JA.StudyStructureCopyForm.branches, { count: 3 }))
      ).toBeVisible()
      const copyBefore = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.StudyCreationForm.step1_title,
          m.StudyCreationForm.step2_title,
        ])
        for (const text of [
          m.StudyStructureCopyForm.title1,
          m.StudyStructureCopyForm.preview_of_study,
          m.StudyStructureCopyForm.title2,
        ])
          await expect(step.getByText(text, { exact: true })).toBeVisible()
        for (const name of copyLabels(m)) await expect(box(name)).toBeVisible()
        await expect(box(copyLabels(m)[0])).toBeChecked()
        await expect(
          box(fill(m.StudyStructureCopyForm.branches, { count: 3 }))
        ).not.toBeChecked()
        // The help button of each choice shown (arms, branches, elements, epochs, study activities) is named.
        await expect(
          step.getByRole('button', { name: m._global.help, exact: true })
        ).toHaveCount(5)
        await expect(button(body, m._global.save)).toBeVisible()
      }
      assert.equal((await o.reads()).length, copyBefore)
      assert.deepEqual(await o.writes(), [])

      // Saved in English: the clone request as before, and the job named in English.
      await button(body, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(3)
      const [clone, job] = await o.writes()
      assert.equal(clone.name, 'cloneStudy:' + SOURCE_UID)
      assert.equal(clone.data.project_number, 'PINE')
      assert.equal(clone.data.study_number, '0205')
      assert.equal(clone.data.copy_study_arm, true)
      assert.equal(clone.data.copy_study_branch_arm, false)
      assert.equal(clone.data.validation_mode, 'warning')
      assert.deepEqual(job, {
        name: 'job:Job_PINE_1',
        data: fill(EN.StudyForm.clone_job, {
          src: SOURCE_ID,
          dest: 'PINE-0205',
        }),
      })
      assert.deepEqual(await o.notices(), [
        { msg: EN.StudyForm.add_success, persist: true },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit arm: values as read, the data origin pair message and a save',
    async () => {
      const o = await open('armEdit')
      const { page, body, field, choose } = o
      const name = (m) => field(m.StudyArmsForm.arm_name, body)
      await expect(name(JA)).toHaveValue(ARM_NAME)
      await expect(field(JA.StudyArmsForm.arm_label, body)).toHaveValue(
        ARM.label
      )
      await expect(
        body.getByText(ARM_TYPE.sponsor_preferred_name)
      ).toBeVisible()
      await expect(
        field(JA.StudyArmsForm.connected_branches, body)
      ).toHaveValue(BRANCH_NAME)
      const before = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'arm:' + ARM.arm_uid,
        'terms:armDataOrigins',
        'terms:armTypes',
      ])
      // A description typed and then emptied leaves a half-recorded origin: the pair message, and nothing is sent.
      const description = (m) =>
        field(m.StudyArmsForm.data_origin_description, body)
      await description(JA).fill('x')
      await description(JA).fill('')
      await button(body, JA._global.save).click()
      await expect(
        body.getByText(JA.StudyArmsForm.origin_pair_required, { exact: true })
      ).toBeVisible()
      await name(JA).fill('PINE low dose (edited)')
      await name(JA).focus()
      const labels = (m) => [
        m.StudyArmsForm.arm_type,
        m.StudyArmsForm.arm_label,
        m.StudyArmsForm.arm_short_name,
        m.StudyArmsForm.randomisation_group,
        m.StudyArmsForm.arm_code,
        m.StudyArmsForm.planned_number,
        m.StudyArmsForm.description,
        m.StudyArmsForm.data_origin_type,
        m.StudyArmsForm.data_origin_description,
        m.StudyArmsForm.connected_branches,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyArmsForm.edit_arm
        )
        for (const label of labels(m))
          await expect(field(label, body), label).toBeAttached()
        await expect(
          body.getByText(m.StudyArmsForm.data_origin_hint, { exact: true })
        ).toBeVisible()
        // The message on screen is worded again in the new language.
        await expect(
          body.getByText(m.StudyArmsForm.origin_pair_required, { exact: true })
        ).toBeVisible()
        await expect(button(body, m.StudyArmsForm.clear_origin)).toBeVisible()
        await expect(name(m)).toHaveValue('PINE low dose (edited)')
        assert.equal(await o.focused(), 'PINE low dose (edited)')
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // With the origin term and its description given the message goes, and the edit is sent as before.
      await choose(field(EN.StudyArmsForm.data_origin_type, body), ORIGIN)
      await description(EN).fill('Taken from the <protocol>')
      await expect(
        body.getByText(EN.StudyArmsForm.origin_pair_required, { exact: true })
      ).toHaveCount(0)
      await button(body, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [edit] = await o.writes()
      assert.equal(edit.name, 'editArm:' + ARM.arm_uid)
      assert.equal(edit.data.name, 'PINE low dose (edited)')
      assert.equal(edit.data.data_origin_type_uid, 'C_PINE_DO_1')
      assert.equal(
        edit.data.data_origin_description,
        'Taken from the <protocol>'
      )
      assert.deepEqual(await o.notices(), [
        { msg: EN.StudyArmsForm.arm_updated },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'arm dialog: a failed arm read, failed origin terms and an account that may only read',
    async () => {
      const o = await open('armFails')
      const { body } = o
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.v-alert')).toContainText(
          m.StudyArmsForm.arm_load_failed
        )
        await expect(button(body, m.StudyArmsForm.retry_arm)).toBeVisible()
        await expect(button(body, m._global.save)).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, before)
      // Retrying reads the arm again, and only the arm.
      await o.page.evaluate(() => {
        window.fixture.flags.fail = []
      })
      await button(body, EN.StudyArmsForm.retry_arm).click()
      await expect(o.field(EN.StudyArmsForm.arm_name, body)).toHaveValue(
        ARM_NAME
      )
      assert.deepEqual((await o.reads()).slice(before), ['arm:' + ARM.arm_uid])
      assert.deepEqual(o.errors, [])
      await o.page.close()

      const origins = await open('armOriginsFail')
      await expect(origins.body.locator('.dialog-title')).toHaveText(
        JA.StudyArmsForm.edit_data_origin
      )
      const originsBefore = await origins.settled()
      for (const [language, m] of LANGUAGES) {
        await origins.setLanguage(language)
        await expect(origins.body.locator('.v-alert')).toContainText(
          m.StudyArmsForm.origin_terms_failed
        )
        await expect(
          button(origins.body, m.StudyArmsForm.retry_origin_terms)
        ).toBeVisible()
        await expect(
          origins.field(m.StudyArmsForm.data_origin_type, origins.body)
        ).toBeDisabled()
        // Only the origin fields: the arm's own fields are not offered here.
        await expect(
          origins.field(m.StudyArmsForm.arm_name, origins.body)
        ).toHaveCount(0)
      }
      assert.equal((await origins.reads()).length, originsBefore)
      assert.deepEqual(origins.errors, [])
      await origins.page.close()

      const readOnly = await open('armReadOnly')
      for (const [language, m] of LANGUAGES) {
        await readOnly.setLanguage(language)
        await expect(readOnly.body.locator('.dialog-title')).toHaveText(
          m.StudyArmsForm.add_arm
        )
        await expect(
          readOnly.body.getByText(m.StudyArmsForm.arm_read_only, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          readOnly.field(m.StudyArmsForm.arm_name, readOnly.body)
        ).toBeDisabled()
        await expect(button(readOnly.body, m._global.save)).toHaveCount(0)
      }
      assert.deepEqual(await readOnly.writes(), [])
      assert.deepEqual(readOnly.errors, [])
      await readOnly.page.close()
    }
  )

  await t.test(
    'branch arm wizard: copying from a study, its headers, the named remove button and the request',
    async () => {
      const o = await open('branchCopy')
      const { page, body, field, choose } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyBranchArms.add_branch
      )
      await expect(stepTitles(body)).toHaveText([
        JA.StudyBranchArms.select_method,
        JA.StudyBranchArms.branch_details,
      ])
      const radio = (name) => body.getByRole('radio', { name, exact: true })
      await expect(radio(JA.StudyBranchArms.create_from_scratch)).toBeChecked()
      await radio(JA.StudyBranchArms.select_from_studies).check()
      await choose(
        field(JA.StudyQuickSelectForm.study_id_or_acronym, body),
        SOURCE_LABEL
      )
      await button(body, JA._global.continue).click()
      const step = activeStep(body)
      const source = step.locator('[data-cy="source-branches-table"]')
      const selected = step.locator('[data-cy="selected-branches-table"]')
      await expect(source.locator('tbody tr')).toHaveCount(2)
      // Values as read, escaped once: the source study's ID, arm and branch names.
      const first = source.locator('tbody tr').first()
      await expect(first.locator('td').nth(1)).toHaveText(SOURCE_ID)
      await expect(first.locator('td').nth(2)).toHaveText(ARM_NAME)
      await expect(first.locator('td').nth(3)).toHaveText(
        'Source <b>branch</b>'
      )
      assert.equal(await first.locator('b').count(), 0)
      await first.getByRole('button').click()
      await expect(selected.locator('tbody tr')).toHaveCount(1)
      const before = await o.settled()
      const headers = (m) => [
        m.Study.study_id,
        m.StudyBranchArms.arm_name,
        m.StudyBranchArms.name,
        m.StudyBranchArms.short_name,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.StudyBranchArms.select_method,
          m.StudyBranchArms.select_branches,
        ])
        await expect(
          step.getByText(m.StudyBranchArms.selected_branches, { exact: true })
        ).toBeVisible()
        await expect(
          step.getByText(m.StudyBranchArms.copy_instructions, { exact: true })
        ).toBeVisible()
        await expectHeaders(selected, headers(m))
        await expectHeaders(source, headers(m))
        await expect(
          button(
            selected,
            fill(m.StudySelectionTable.remove_selected_item, {
              name: 'Source <b>branch</b>',
            })
          )
        ).toBeVisible()
        await expect(
          source.getByRole('button', { name: m.StudySelectionTable.copy_item })
        ).toHaveCount(2)
        await expect(
          source.getByRole('checkbox', { name: m._global.select_all })
        ).toBeVisible()
        for (const name of [
          m._global.cancel,
          m._global.previous,
          m._global.save,
        ])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the branch is attached to this study's arm of the same name, sent as read, and the
      // notice counts it in Japanese.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'createBranchArm',
          data: {
            arm_uid: ARM.arm_uid,
            name: 'Source <b>branch</b>',
            short_name: 'SB',
            randomization_group: 'RS',
            code: 'SB1',
            number_of_subjects: 5,
            description: 'Copied',
          },
        },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: fill(JA.StudyBranchArms.branches_created, { count: 1 }) },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit branch arm and edit cohort: values as read and validation messages that reword',
    async () => {
      const o = await open('branchEdit')
      const { body, field } = o
      const branchName = (m) => field(m.StudyBranchArms.branch_arm_name, body)
      await expect(branchName(JA)).toHaveValue(BRANCH_NAME)
      await expect(body.getByText(ARM_NAME, { exact: true })).toBeVisible()
      const subjects = (m) => field(m.StudyBranchArms.nuber_of_subjects, body)
      // More participants than the arm has: the rule's message.
      await subjects(JA).fill('50')
      await branchName(JA).fill('')
      await button(body, JA._global.save).click()
      await expect(branchName(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      await field(JA.StudyBranchArms.code, body).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyBranchArms.edit_branch
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyBranchArms.branch_details,
        ])
        await expect(branchName(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(subjects(m)).toHaveAccessibleDescription(
          m.StudyBranchArms.number_of_subjects_exceeds
        )
        for (const label of [
          m.StudyBranchArms.study_arm,
          m.StudyBranchArms.branch_arm_short_name,
          m.StudyBranchArms.randomisation_group,
          m.StudyBranchArms.code,
          m._global.description,
        ])
          await expect(field(label, body), label).toBeAttached()
        await expect(subjects(m)).toHaveValue('50')
        assert.equal(await o.focused(), BRANCH.code)
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
      await o.page.close()

      const c = await open('cohortEdit')
      const name = (m) => c.field(m.StudyCohorts.cohort_name, c.body)
      await expect(name(JA)).toHaveValue(COHORT.name)
      await expect(c.body.getByText(ARM_NAME, { exact: true })).toBeVisible()
      await expect(c.body.getByText(BRANCH_NAME, { exact: true })).toBeVisible()
      await name(JA).fill('')
      await button(c.body, JA._global.save).click()
      await expect(name(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await c.setLanguage(language)
        await expect(c.body.locator('.dialog-title')).toHaveText(
          m.StudyCohorts.edit_cohort
        )
        await expect(name(m)).toHaveAccessibleDescription(m._errors.required)
        for (const label of [
          m.StudyCohorts.study_arm,
          m.StudyCohorts.study_branch_arm,
          m.StudyCohorts.cohort_short_name,
          m.StudyCohorts.cohort_code,
          m.StudyCohorts.number_of_subjects,
          m._global.description,
        ])
          await expect(c.field(label, c.body), label).toBeAttached()
      }
      assert.deepEqual(await c.writes(), [])
      // Saved in English: the edit as before and the notice in English.
      await name(EN).fill('Cohort <1b>')
      await button(c.body, EN._global.save).click()
      await expect.poll(async () => (await c.writes()).length).toBe(1)
      const [edit] = await c.writes()
      assert.equal(edit.name, 'editCohort:' + COHORT.cohort_uid)
      assert.equal(edit.data.name, 'Cohort <1b>')
      assert.deepEqual(edit.data.arm_uids, [ARM.arm_uid])
      assert.deepEqual(edit.data.branch_arm_uids, [BRANCH.branch_arm_uid])
      assert.deepEqual(await c.notices(), [
        { msg: EN.StudyCohorts.cohort_updated },
      ])
      assert.deepEqual(c.errors, [])
      await c.page.close()
    }
  )

  await t.test(
    'epoch wizard: copying from a study, the preview, its summary and the batch request',
    async () => {
      const o = await open('epochCopy')
      const { page, body, field, choose } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyEpochForm.add_title
      )
      const radio = (name) => body.getByRole('radio', { name, exact: true })
      await radio(JA.StudyEpochForm.select_from_studies).check()
      await expect(stepTitles(body)).toHaveText([
        JA.StudyEpochForm.select_method,
        JA.StudyEpochForm.select_epochs,
        JA.StudyEpochForm.preview_step,
      ])
      await choose(
        field(JA.StudyQuickSelectForm.study_id_or_acronym, body),
        SOURCE_LABEL
      )
      await button(body, JA._global.continue).click()
      let step = activeStep(body)
      const source = step.locator('[data-cy="source-epochs-table"]')
      await expect(source.locator('tbody tr')).toHaveCount(1)
      await expect(source.locator('tbody tr td').nth(2)).toHaveText(
        SOURCE_EPOCH_NAME
      )
      await source.locator('tbody tr').getByRole('button').click()
      const selected = step.locator('[data-cy="selected-epochs-table"]')
      const headers = (m) => [
        m.Study.study_id,
        m.StudyEpochTable.name,
        m.StudyEpochTable.type,
        m.StudyEpochTable.sub_type,
      ]
      let before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectHeaders(selected, headers(m))
        await expectHeaders(source, headers(m))
        await expect(
          button(
            selected,
            fill(m.StudySelectionTable.remove_selected_item, {
              name: SOURCE_EPOCH_NAME,
            })
          )
        ).toBeVisible()
        await expect(button(body, m._global.continue)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // The preview of what the batch would do, worded in the current language from the one preview read.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      step = activeStep(body)
      const preview = step.locator('[data-cy="preview-table"]')
      await expect(preview.locator('tbody tr')).toHaveCount(2)
      before = await o.settled()
      assert.deepEqual((await o.reads()).slice(-1), ['epochPreview'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.StudyEpochForm.select_method,
          m.StudyEpochForm.select_epochs,
          m.StudyEpochForm.preview_step,
        ])
        await expect(
          step.getByText(m.StudyEpochForm.preview_changes, { exact: true })
        ).toBeVisible()
        await expect(step.locator('[data-cy="preview-summary"]')).toContainText(
          fill(m.StudyEpochForm.preview_summary, { creates: 1, affected: 1 })
        )
        await expectHeaders(preview, [
          m.StudyEpochForm.change,
          m.StudyEpochTable.number,
          m.StudyEpochTable.name,
          m.StudyEpochTable.type,
          m.StudyEpochTable.sub_type,
        ])
        const [created, updated] = [
          preview.locator('tbody tr').first(),
          preview.locator('tbody tr').nth(1),
        ]
        await expect(created.locator('.v-chip')).toHaveText(
          m.StudyEpochForm.change_added
        )
        await expect(updated.locator('.v-chip')).toHaveText(
          m.StudyEpochForm.change_updated
        )
        // Names and terms as read; the renamed epoch shows its old and new names.
        await expect(created.locator('td').nth(2)).toHaveText(SOURCE_EPOCH_NAME)
        await expect(created.locator('td').nth(3)).toHaveText('Pre-treatment')
        await expect(updated.locator('td').nth(2)).toContainText('Treatment 1')
        await expect(updated.locator('td').nth(2)).toContainText(
          'Treatment <2>'
        )
        await expect(button(body, m._global.save)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Saved in English: the batch as before and the notice in English.
      await button(body, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'epochBatch',
          data: [
            {
              method: 'POST',
              content: {
                study_uid: STUDY_UID,
                epoch_subtype: 'C_PINE_EST_3',
                start_rule: 'Screened',
                end_rule: 'Randomised',
                description: 'Run-in & wash-out',
                color_hash: '#80DEEA',
              },
            },
          ],
        },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: fill(EN.StudyEpochForm.epochs_created, { count: 1 }) },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit epoch: the visits warning, lag times, the named change description and a save',
    async () => {
      const o = await open('epochEdit')
      const { page, body, field } = o
      await expect(field(JA.StudyEpochForm.name, body)).toHaveValue(
        EPOCH.epoch_name
      )
      await expect(field(JA.StudyEpochForm.start_rule, body)).toHaveValue(
        EPOCH.start_rule
      )
      const change = (m) => field(m._global.change_description, body)
      const lag = (m) => field(m.StudyEpochForm.ae_lag_time, body)
      // Letters in a lag time and an empty change description: each says so.
      await lag(JA).fill('x')
      await button(body, JA._global.save).click()
      await expect(change(JA)).toHaveAccessibleDescription(JA._errors.required)
      await change(JA).fill('Renamed <epoch>')
      await change(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyEpochForm.edit_title
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyEpochForm.epoch_details,
        ])
        await expect(body.locator('.v-alert')).toContainText(
          fill(m.StudyEpochForm.epoch_linked_to_visits_warning, {
            epoch: EPOCH.epoch_name,
          })
        )
        for (const label of [
          m.StudyEpochForm.epoch_type,
          m.StudyEpochForm.epoch_subtype,
          m.StudyEpochForm.name,
          m.StudyEpochForm.start_rule,
          m.StudyEpochForm.stop_rule,
          m.StudyEpochForm.description,
          m.StudyEpochForm.hypo_lag_time,
          m.StudyEpochForm.ce_lag_time,
        ])
          await expect(field(label, body), label).toBeAttached()
        await expect(
          body.getByRole('combobox', { name: m.StudyEpochForm.lag_time_unit })
        ).toHaveCount(3)
        await expect(body.getByText(m.StudyEpochForm.color)).toBeVisible()
        await expect(lag(m)).toHaveAccessibleDescription(m._errors.numeric)
        await expect(
          field(m.StudyEpochForm.hypo_lag_time, body)
        ).toHaveAccessibleDescription(m.StudyEpochForm.lag_time_hint)
        await expect(change(m)).toHaveValue('Renamed <epoch>')
        assert.equal(await o.focused(), 'Renamed <epoch>')
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the update as before, with the typed change description, and the notice in Japanese.
      await o.setLanguage('ja')
      await lag(JA).fill('3')
      await button(body, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [update] = await o.writes()
      assert.equal(update.name, 'updateEpoch:' + EPOCH.uid)
      assert.equal(update.data.change_description, 'Renamed <epoch>')
      assert.equal(update.data.ae_lag_time, 3)
      assert.equal(update.data.start_rule, EPOCH.start_rule)
      assert.equal(update.data.color_hash, EPOCH.color_hash)
      assert.deepEqual(await o.notices(), [
        { msg: JA.StudyEpochForm.update_success },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'element wizard: copying from a study, the named remove button and the request',
    async () => {
      const o = await open('elementCopy')
      const { page, body, field, choose } = o
      const radio = (name) => body.getByRole('radio', { name, exact: true })
      await radio(JA.StudyElements.select_from_studies).check()
      await choose(
        field(JA.StudyQuickSelectForm.study_id_or_acronym, body),
        SOURCE_LABEL
      )
      await button(body, JA._global.continue).click()
      const step = activeStep(body)
      const source = step.locator('[data-cy="source-elements-table"]')
      const selected = step.locator('[data-cy="selected-elements-table"]')
      await expect(source.locator('tbody tr td').nth(2)).toHaveText(
        ELEMENT_NAME
      )
      await expect(source.locator('tbody tr td').nth(4)).toHaveText(
        'Dosing <El>'
      )
      await source
        .getByRole('button', { name: JA.StudySelectionTable.copy_item })
        .click()
      const before = await o.settled()
      const headers = (m) => [
        m.Study.study_id,
        m.StudyElements.el_name,
        m.StudyElements.el_short_name,
        m.StudyElements.el_sub_type,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyElements.add_element
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyElements.select_method,
          m.StudyElements.select_elements,
        ])
        await expectHeaders(selected, headers(m))
        await expectHeaders(source, headers(m))
        await expect(
          button(
            selected,
            fill(m.StudySelectionTable.remove_selected_item, {
              name: ELEMENT_NAME,
            })
          )
        ).toBeVisible()
        await expect(
          step.getByText(m.StudyElements.copy_instructions, { exact: true })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      // The named remove button takes the element out of the selection.
      const remove = button(
        selected,
        fill(EN.StudySelectionTable.remove_selected_item, {
          name: ELEMENT_NAME,
        })
      )
      await remove.click()
      await expect(remove).toHaveCount(0)
      await source
        .getByRole('button', { name: EN.StudySelectionTable.copy_item })
        .click()
      await button(body, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [added] = await o.writes()
      assert.equal(added.name, 'addElement')
      assert.equal(added.data.name, ELEMENT_NAME)
      assert.equal(added.data.element_subtype_uid, 'C_PINE_ELS_1')
      assert.deepEqual(await o.notices(), [
        { msg: fill(EN.StudyElements.elements_created, { count: 1 }) },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit element: an element without a draft revision, the named duration fields and messages',
    async () => {
      const o = await open('elementEdit')
      const { page, body, field } = o
      const name = (m) => field(m.StudyElements.el_name, body)
      await expect(name(JA)).toHaveValue(ELEMENT_NAME)
      const duration = (m) =>
        body.getByRole('spinbutton', {
          name: m.StudyElements.planned_duration_time,
          exact: true,
        })
      await expect(duration(JA)).toHaveValue('7')
      await name(JA).fill('Dose <b>B</b>')
      await name(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyElements.edit_el
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyElements.element_details,
        ])
        await expect(body.getByRole('status')).toContainText(
          m.StudyElements.revision_unavailable
        )
        await expect(
          button(body, m.StudyElements.reload_for_review)
        ).toBeVisible()
        for (const label of [
          m.StudyElements.el_type,
          m.StudyElements.el_sub_type,
          m.StudyElements.el_short_name,
          m.StudyElements.el_start_rule,
          m.StudyElements.el_end_rule,
          m._global.description,
        ])
          await expect(field(label, body), label).toBeAttached()
        await expect(duration(m)).toHaveValue('7')
        await expect(
          body.getByRole('combobox', { name: m.DurationField.label })
        ).toBeVisible()
        await expect(button(body, m._global.save)).toBeDisabled()
        await expect(name(m)).toHaveValue('Dose <b>B</b>')
        assert.equal(await o.focused(), 'Dose <b>B</b>')
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'cohorts stepper: the design class, copying arms from a study and the request',
    async () => {
      const o = await open('stepperClass')
      const { page, body, field, choose } = o
      const radio = (name) => body.getByRole('radio', { name, exact: true })
      await expect(stepTitles(body)).toHaveText([
        JA.CohortsStepper.select_class,
        JA.CohortsStepper.set_arms,
        JA.CohortsStepper.set_cohorts,
        JA.CohortsStepper.linking,
      ])
      await radio(JA.CohortsStepper.arms_only_stepper).check()
      await expect(stepTitles(body)).toHaveText([
        JA.CohortsStepper.select_class,
        JA.CohortsStepper.set_arms,
      ])
      await radio(JA.CohortsStepper.select_from_studies).check()
      await choose(
        field(JA.StudyQuickSelectForm.study_id_or_acronym, body),
        SOURCE_LABEL
      )
      let before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.CohortsStepper.update_structure
        )
        await expect(stepTitles(body)).toHaveText([
          m.CohortsStepper.select_class,
          m.CohortsStepper.set_arms,
        ])
        for (const name of [
          m.CohortsStepper.full_stepper,
          m.CohortsStepper.arms_only_stepper,
          m.CohortsStepper.select_from_studies,
        ])
          await expect(radio(name)).toBeVisible()
        await expect(radio(m.CohortsStepper.select_from_studies)).toBeChecked()
        await expect(
          body.getByText(m._global.or, { exact: true })
        ).toBeVisible()
        await expect(button(body, m._global.continue)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // Continue: the class is set (as arms only), then this study's and the source study's arms are read.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      const step = activeStep(body)
      const source = step.locator('[data-cy="source-arms-table"]')
      const selected = step.locator('[data-cy="selected-arms-table"]')
      await expect(source.locator('tbody tr td').nth(2)).toHaveText(
        SOURCE_ARM_NAME
      )
      await expect(source.locator('tbody tr td').nth(3)).toHaveText(
        'Investigational <Arm>'
      )
      await source
        .getByRole('button', { name: JA.StudySelectionTable.copy_item })
        .click()
      before = await o.settled()
      const headers = (m) => [
        m.Study.study_id,
        m.CohortsStepper.arm_name,
        m.CohortsStepper.study_arm_type,
        m.CohortsStepper.arm_short_name,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          step.getByText(m.CohortsStepper.selected_arms, { exact: true })
        ).toBeVisible()
        await expect(
          step.getByText(m.CohortsStepper.copy_instructions, { exact: true })
        ).toBeVisible()
        await expectHeaders(selected, headers(m))
        await expectHeaders(source, headers(m))
        await expect(
          button(
            selected,
            fill(m.StudySelectionTable.remove_selected_item, {
              name: SOURCE_ARM_NAME,
            })
          )
        ).toBeVisible()
        for (const name of [
          m._global.cancel,
          m._global.save_exit,
          m._global.previous,
          m.CohortsStepper.create_arms,
        ])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // Create the arms in English: the class saved as arms only, the arm sent as read, the notice in English.
      await button(body, EN.CohortsStepper.create_arms).click()
      await expect.poll(async () => (await o.events()).length).toBe(1)
      const writes = await o.writes()
      assert.deepEqual(writes[0], {
        name: 'setDesignClass',
        data: { value: 'Manual' },
      })
      assert.deepEqual(writes[1], {
        name: 'armsBatch',
        data: [
          {
            method: 'POST',
            content: {
              arm_type_uid: 'C_PINE_AT_1',
              name: SOURCE_ARM_NAME,
              short_name: 'HIGH',
              label: 'High',
              code: 'H1',
              randomization_group: 'RH',
              number_of_subjects: 25,
              description: 'High <dose>',
            },
          },
        ],
      })
      assert.deepEqual(await o.notices(), [
        { msg: EN.CohortsStepper.arms_saved },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'cohorts stepper: cohorts and their source variable, saved by its English name in every language',
    async () => {
      const o = await open('stepperCohorts')
      const { page, body, field, choose } = o
      const variable = (m) => field(m.CohortsStepper.source_var_optional, body)
      const step = activeStep(body)
      await expect(
        field(JA.CohortsStepper.cohort_name, step).first()
      ).toHaveValue(COHORT.name)
      // The saved source variable reads in the interface language.
      await expect(
        step.locator('.v-autocomplete .v-autocomplete__selection-text')
      ).toHaveText(JA.CohortsStepper.source_variable_cohort)
      await choose(variable(JA), JA.CohortsStepper.source_variable_stratum)
      await field(JA.CohortsStepper.source_var_desc, step).fill('By <site>')
      await field(JA.CohortsStepper.source_var_desc, step).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.CohortsStepper.select_class,
          m.CohortsStepper.set_arms,
          m.CohortsStepper.set_cohorts,
          m.CohortsStepper.linking,
        ])
        await expect(
          step.getByText(m.CohortsStepper.set_cohorts_for_study, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          step.locator('.v-autocomplete .v-autocomplete__selection-text')
        ).toHaveText(m.CohortsStepper.source_variable_stratum)
        for (const label of [
          m.CohortsStepper.cohort_code,
          m.CohortsStepper.cohort_short_name,
          m.CohortsStepper.desc,
        ])
          await expect(field(label, step).first(), label).toBeAttached()
        await expect(button(step, m._global.remove)).toHaveCount(2)
        await expect(button(step, m.CohortsStepper.add_cohort)).toBeVisible()
        await expect(field(m.CohortsStepper.source_var_desc, step)).toHaveValue(
          'By <site>'
        )
        assert.equal(await o.focused(), 'By <site>')
      }
      // The choices of the open list read in the interface language too.
      await o.setLanguage('ja')
      await variable(JA)
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .click()
      await expect(page.locator('.v-overlay--active .v-list-item')).toHaveText([
        JA.CohortsStepper.source_variable_cohort,
        JA.CohortsStepper.source_variable_subgroup,
        JA.CohortsStepper.source_variable_stratum,
      ])
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({
          hasText: exactly(JA.CohortsStepper.source_variable_subgroup),
        })
        .click()
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Save and continue in Japanese: the source variable is sent by its English name, as it always was.
      await button(body, JA._global.save_continue).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [saved, cohorts] = await o.writes()
      assert.deepEqual(saved, {
        name: 'editSourceVariable',
        data: {
          ...SOURCE_VARIABLE,
          source_variable: 'Subgroup',
          source_variable_description: 'By <site>',
        },
      })
      assert.equal(cohorts.name, 'cohortsBatch')
      assert.deepEqual(
        cohorts.data.map((item) => [item.method, item.content.name]),
        [
          ['PATCH', COHORT.name],
          ['PATCH', 'Cohort 2'],
        ]
      )
      assert.deepEqual(await o.notices(), [
        { msg: JA.CohortsStepper.cohorts_saved },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'cohorts stepper: linking arms and cohorts, named counts and the branch dialog',
    async () => {
      const o = await open('stepperLinking')
      const { page, body } = o
      const step = activeStep(body)
      // The participant counts are number inputs drawn as text boxes.
      const count = (m, name = BRANCH_NAME) =>
        step.getByRole('textbox', {
          name: fill(m.CohortsStepper.branch_participants_named, { name }),
          exact: true,
        })
      await expect(count(JA)).toHaveValue('30')
      const before = await o.settled()
      await count(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.CohortsStepper.select_class,
          m.CohortsStepper.set_arms,
          m.CohortsStepper.set_cohorts,
          m.CohortsStepper.linking,
        ])
        await expect(
          step.getByText(m.CohortsStepper.link_arms_cohorts, { exact: true })
        ).toBeVisible()
        await expect(step.locator('.v-alert')).toContainText(
          m.CohortsStepper.link_info
        )
        await expect(
          step.getByRole('textbox', {
            name: m.CohortsStepper.total_amount,
            exact: true,
          })
        ).toBeVisible()
        for (const name of [COHORT.name, 'Cohort 2', ARM_NAME, 'Placebo'])
          await expect(
            step.getByRole('textbox', {
              name: fill(m.CohortsStepper.total_named, { name }),
              exact: true,
            })
          ).toBeAttached()
        await expect(count(m)).toHaveValue('30')
        await expect(
          button(
            step,
            fill(m.CohortsStepper.edit_branch_named, { name: BRANCH_NAME })
          )
        ).toBeVisible()
        // A cohort without a branch yet is offered under a name built from the arm and cohort names as read.
        await expect(count(m, `${ARM_NAME} Cohort 2`)).toHaveValue('0')
        await expect(button(step, m.CohortsStepper.copy_row)).toBeVisible()
        await expect(
          button(body, m.CohortsStepper.create_stucture)
        ).toBeVisible()
        assert.equal(await o.focused(), '30')
      }
      assert.equal((await o.reads()).length, before)

      // The branch dialog opened from a cell: its words follow the language, the name as read.
      await o.setLanguage('ja')
      await button(
        step,
        fill(JA.CohortsStepper.edit_branch_named, { name: BRANCH_NAME })
      ).click()
      const dialog = page
        .locator('.v-overlay--active [data-cy="form-body"]')
        .filter({ has: page.locator('.dialog-title') })
      const branchName = (m) =>
        dialog.getByLabel(m.StudyBranchArms.name, { exact: true })
      await expect(branchName(JA)).toHaveValue(BRANCH_NAME)
      await branchName(JA).fill('')
      await button(dialog, JA._global.save).click()
      await expect(branchName(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          m.StudyBranchArms.branch
        )
        await expect(branchName(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(
          dialog.getByLabel(m.StudyBranchArms.branch_short_name, {
            exact: true,
          })
        ).toHaveValue('BA')
      }
      await branchName(EN).fill('Branch <i>A2</i>')
      await button(dialog, EN._global.save).click()
      await expect(dialog).toHaveCount(0)
      await expect(
        button(
          step,
          fill(EN.CohortsStepper.edit_branch_named, {
            name: 'Branch <i>A2</i>',
          })
        )
      ).toBeVisible()
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // Create the structure in English: the branch sent with the edited name, the notice in English.
      await button(body, EN.CohortsStepper.create_stucture).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [branches] = await o.writes()
      assert.equal(branches.name, 'branchesBatch')
      assert.deepEqual(
        branches.data.map((item) => [item.method, item.content.name]),
        [['PATCH', 'Branch <i>A2</i>']]
      )
      assert.deepEqual(await o.notices(), [
        { msg: EN.CohortsStepper.branches_saved },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )
})

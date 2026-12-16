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

// PLAN-42: the dialogs the Study Activities page opens on its study activities: add study activities (from the
// library, from another study, as a placeholder) and exchange one, edit a study activity, edit a placeholder, batch
// edit, batch edit the schedule, and review activity updates in a batch. Each is drawn in a host that opens and
// closes it the way the study activities list and the detailed SoA do. Rendered from the shipped English and
// Japanese catalogs with a synthetic PS-PINE-204 study and typed doubles of the APIs the dialogs read. Every value
// read from the server is drawn as read and escaped once (the fixtures carry markup-like text). A language change
// rewords what is on screen from what was already read: no new read, nothing sent, and typed text, choices, focus,
// the current step and open dialogs stay. The dialogs send what they sent before.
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
// The SoA groups (the flowchart groups codelist), as the terms endpoint lists them.
const SAFETY = {
  term_uid: 'CTTerm_safety',
  sponsor_preferred_name: 'Safety <sg1>',
}
const EFFICACY = {
  term_uid: 'CTTerm_efficacy',
  sponsor_preferred_name: 'Efficacy <sg2>',
}
const SOA_GROUPS = [SAFETY, EFFICACY]
const LAB = {
  activity_group_uid: 'ActivityGroup_lab',
  activity_group_name: 'Laboratory <grp>',
  activity_subgroup_uid: 'ActivitySubGroup_chem',
  activity_subgroup_name: 'Chemistry <sub>',
}
const HAEM = {
  activity_group_uid: 'ActivityGroup_lab',
  activity_group_name: 'Laboratory <grp>',
  activity_subgroup_uid: 'ActivitySubGroup_haem',
  activity_subgroup_name: 'Haematology <sub3>',
}
const VITALS = {
  activity_group_uid: 'ActivityGroup_vit',
  activity_group_name: 'Vital signs <grp2>',
  activity_subgroup_uid: 'ActivitySubGroup_bp',
  activity_subgroup_name: 'Blood pressure <sub2>',
}
const BODY = {
  activity_group_uid: 'ActivityGroup_body',
  activity_group_name: 'Anthropometry <grp3>',
  activity_subgroup_uid: 'ActivitySubGroup_size',
  activity_subgroup_name: 'Body size <sub4>',
}
const GROUPS = [
  { uid: 'ActivityGroup_lab', name: 'Laboratory <grp>' },
  { uid: 'ActivityGroup_vit', name: 'Vital signs <grp2>' },
]
const SUBGROUPS = [
  { uid: 'ActivitySubGroup_chem', name: 'Chemistry <sub>' },
  { uid: 'ActivitySubGroup_bp', name: 'Blood pressure <sub2>' },
]
// Library activities as the activities endpoint lists them.
const HBA1C = {
  uid: 'Activity_hba1c',
  name: 'HbA1c <lab>',
  library_name: 'Sponsor',
  status: 'Final',
  definition: 'Glycated haemoglobin <def>',
  synonyms: ['A1c', 'Glycohemoglobin <syn>'],
  abbreviation: 'HbA1c',
  is_data_collected: true,
  activity_groupings: [LAB],
}
const PULSE = {
  uid: 'Activity_pulse',
  name: 'Pulse rate <vit>',
  library_name: 'Sponsor',
  status: 'Final',
  definition: null,
  synonyms: [],
  abbreviation: null,
  is_data_collected: false,
  activity_groupings: [VITALS],
}
const GLUCOSE = {
  uid: 'Activity_glucose',
  name: 'Glucose <glu>',
  library_name: 'Sponsor',
  status: 'Final',
  definition: 'Blood glucose <def2>',
  synonyms: ['Blood sugar <syn2>', 'GLU'],
  abbreviation: 'GLU',
  is_data_collected: true,
  activity_groupings: [LAB],
}
const LIBRARY = [HBA1C, PULSE]
// The study's own activities (the pulse rate is already in the study with the vital signs grouping).
const studyActivity = (uid, activity, grouping, soaGroup, extra = {}) => ({
  study_uid: STUDY_UID,
  study_activity_uid: uid,
  activity,
  study_soa_group: {
    soa_group_term_uid: soaGroup.term_uid,
    soa_group_term_name: soaGroup.sponsor_preferred_name,
  },
  study_activity_group: {
    activity_group_uid: grouping.activity_group_uid,
    activity_group_name: grouping.activity_group_name,
  },
  study_activity_subgroup: {
    activity_subgroup_uid: grouping.activity_subgroup_uid,
    activity_subgroup_name: grouping.activity_subgroup_name,
  },
  latest_activity: null,
  ...extra,
})
const STUDY_ACTIVITIES = [
  studyActivity('StudyActivity_pulse', PULSE, VITALS, SAFETY),
]
// Another study with study activities to copy from.
const OAK = { uid: 'Study_OAK_101', id: 'OS-OAK-101', acronym: 'OAK <ac>' }
const SELECTABLE = [OAK, { uid: STUDY_UID, id: STUDY_ID, acronym: 'PINE' }]
const OAK_ACTIVITIES = [
  {
    ...studyActivity('StudyActivity_oak1', HBA1C, LAB, SAFETY),
    study_uid: OAK.uid,
  },
]
// The study activities an exchange starts from: a placeholder (Requested library) and a library activity.
const REQUESTED = studyActivity(
  'StudyActivity_req',
  {
    uid: 'Activity_req',
    name: 'Glucose request <req>',
    library_name: 'Requested',
    request_rationale: 'Needed for PINE <why>',
    is_data_collected: true,
    is_request_final: false,
  },
  LAB,
  SAFETY,
  {
    show_soa_group_in_protocol_flowchart: true,
    show_activity_group_in_protocol_flowchart: false,
    show_activity_subgroup_in_protocol_flowchart: false,
    show_activity_in_protocol_flowchart: true,
  }
)
const EXCHANGED = {
  StudyActivity_req: REQUESTED,
  StudyActivity_pulse: {
    ...STUDY_ACTIVITIES[0],
    show_soa_group_in_protocol_flowchart: false,
    show_activity_group_in_protocol_flowchart: true,
    show_activity_subgroup_in_protocol_flowchart: true,
    show_activity_in_protocol_flowchart: false,
  },
}
// The study activity the edit dialog opens with: its activity has two groupings in the library.
const EDITED = studyActivity(
  'StudyActivity_1',
  { ...HBA1C, activity_groupings: [LAB, HAEM] },
  LAB,
  SAFETY
)
// The study activities with an update to review, as the study activities endpoint returns them for that filter:
// a new activity name, a retired activity, and a grouping that moved to another group.
const UPDATES = [
  studyActivity('StudyActivity_1', HBA1C, LAB, SAFETY, {
    latest_activity: {
      ...HBA1C,
      name: 'HbA1c (blood) <lab2>',
    },
    show_activity_in_protocol_flowchart: true,
  }),
  studyActivity('StudyActivity_2', PULSE, VITALS, SAFETY, {
    latest_activity: { ...PULSE, status: 'Retired' },
  }),
  studyActivity(
    'StudyActivity_3',
    {
      uid: 'Activity_weight',
      name: 'Weight <wt>',
      status: 'Final',
      activity_groupings: [VITALS],
    },
    VITALS,
    EFFICACY,
    {
      latest_activity: {
        uid: 'Activity_weight',
        name: 'Weight <wt>',
        status: 'Final',
        activity_groupings: [BODY],
      },
      show_activity_group_in_protocol_flowchart: true,
      show_activity_subgroup_in_protocol_flowchart: true,
    }
  ),
]
// The study visits the detailed SoA passes to the schedule batch edit: two visits of one consecutive group, a
// single visit, and an unscheduled visit (never offered).
const VISITS = [
  {
    uid: 'StudyVisit_1',
    visit_short_name: 'V1 <v1>',
    visit_class: 'SINGLE_VISIT',
  },
  {
    uid: 'StudyVisit_3',
    visit_short_name: 'V3',
    consecutive_visit_group: 'V3-V4 <cvg>',
    visit_class: 'SINGLE_VISIT',
  },
  {
    uid: 'StudyVisit_4',
    visit_short_name: 'V4',
    consecutive_visit_group: 'V3-V4 <cvg>',
    visit_class: 'SINGLE_VISIT',
  },
  {
    uid: 'StudyVisit_U',
    visit_short_name: 'UNS <uns>',
    visit_class: 'UNSCHEDULED_VISIT',
  },
]
// The tags of the markup-like fixture values: none may become an element.
const TAGS = [
  'sg1',
  'sg2',
  'grp',
  'grp2',
  'grp3',
  'sub',
  'sub2',
  'sub3',
  'sub4',
  'lab',
  'lab2',
  'vit',
  'glu',
  'def',
  'def2',
  'syn',
  'syn2',
  'ac',
  'req',
  'why',
  'wt',
  'new',
  'dup',
  'v1',
  'cvg',
  'uns',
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
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    // The stores live before a dialog is drawn, as they do in the application.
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
  // Each dialog in a host that opens and closes it as the study activities list or the detailed SoA does: a closed
  // dialog clears what it was opened with while it fades out.
  const host = (file, body) => `
    import { mount, on } from '/prelude.js'
    import { defineComponent, h, ref } from 'vue'
    import { VDialog } from 'vuetify/components'
    import Form from '@/components/studies/${file}.vue'
    const flags = window.fixture.flags
    const closed = () => window.fixture.events.push('close')
    ${body}
    await mount(Host)`
  const addForm = host(
    'StudyActivityForm',
    `const Host = defineComponent({ setup() {
      const open = ref(true)
      const exchangeMode = ref(Boolean(flags.exchange))
      const uid = ref(flags.exchange ?? null)
      const close = () => { closed(); open.value = false; exchangeMode.value = false; uid.value = null }
      return () => h(VDialog, { modelValue: open.value, persistent: true, fullscreen: true,
        contentClass: 'fullscreen-dialog' }, () => h(Form, { exchangeMode: exchangeMode.value,
        exchangeActivityUid: uid.value, onClose: close, onAdded: on('added') }))
    } })`
  )
  const editForm = (file, activity) =>
    host(
      file,
      `const Host = defineComponent({ setup() {
        const open = ref(true)
        const activity = ref(${JSON.stringify(activity)})
        const close = () => { closed(); open.value = false; activity.value = null }
        return () => h(VDialog, { modelValue: open.value, maxWidth: '800px' },
          () => h(Form, { studyActivity: activity.value, onClose: close, onUpdated: on('updated') }))
      } })`
    )
  const selection = [
    {
      study_activity_uid: 'StudyActivity_1',
      activity: { name: 'HbA1c <lab>' },
    },
    {
      study_activity_uid: 'StudyActivity_2',
      activity: { name: 'Pulse rate <vit>' },
    },
  ]
  const batchEdit = host(
    'StudyActivityBatchEditForm',
    `const Host = defineComponent({ setup() {
      const open = ref(true)
      const selection = ref(${JSON.stringify(selection)})
      const remove = (item) => { window.fixture.events.push('remove:' + item.study_activity_uid)
        selection.value = selection.value.filter((s) => s.study_activity_uid !== item.study_activity_uid) }
      const close = () => { closed(); open.value = false; selection.value = [] }
      return () => h(Form, { open: open.value, selection: selection.value, onClose: close, onRemove: remove,
        onUpdated: on('updated') })
    } })`
  )
  const scheduleBatchEdit = host(
    'StudyActivityScheduleBatchEditForm',
    `const Host = defineComponent({ setup() {
      const open = ref(true)
      const selection = ref(${JSON.stringify(selection.slice(0, 1))})
      const close = () => { closed(); open.value = false }
      return () => open.value ? h(Form, { open: open.value, selection: selection.value,
        studyVisits: ${JSON.stringify(VISITS)}, onClose: close, onUpdated: on('updated'),
        onRemove: on('remove') }) : null
    } })`
  )
  const batchUpdate = host(
    'BatchUpdateActivityForm',
    `const Host = defineComponent({ setup() {
      const open = ref(true)
      const close = () => { closed(); open.value = false }
      return () => h(VDialog, { modelValue: open.value, persistent: true, fullscreen: true,
        contentClass: 'fullscreen-dialog' }, () => h(Form, { onClose: close }))
    } })`
  )
  // Page name: [module, flags]. refuse: the server refuses the study activity it is asked to add.
  const pages = {
    add: [addForm, {}],
    addRefused: [addForm, { refuse: true }],
    exchangeRequested: [addForm, { exchange: 'StudyActivity_req' }],
    exchangeStudy: [addForm, { exchange: 'StudyActivity_pulse' }],
    edit: [editForm('StudyActivityEditForm', EDITED), {}],
    editPlaceholder: [editForm('StudyDraftedActivityEditForm', REQUESTED), {}],
    batchEdit: [batchEdit, {}],
    scheduleBatchEdit: [scheduleBatchEdit, {}],
    batchUpdate: [batchUpdate, {}],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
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
      const exchanged = ${JSON.stringify(EXCHANGED)}
      const api = {
        getStudyActivity: (uid, id) => read('studyActivity:' + id, exchanged[id]),
        getSelectableStudies: () => read('selectableStudies', ${JSON.stringify(SELECTABLE)}),
        // The study's own activities, or (with the update filters) the ones with an update to review.
        getStudyActivities: (uid, params) => params.filters
          ? read('studyActivitiesForUpdate', { items: ${JSON.stringify(UPDATES)}, total: 3 })
          : read('studyActivities', { items: ${JSON.stringify(STUDY_ACTIVITIES)}, total: 1 }),
        getAllStudyActivities: (params) => read('allStudyActivities:' + params.filters.study_uid.v[0],
          { items: ${JSON.stringify(OAK_ACTIVITIES)}, total: 1 }),
        studyActivityBatchOperations: (uid, data) => write('studyActivityBatchOperations', data,
          data.map(() => flags().refuse
            ? { response_code: 409, content: { message: 'Already in the study <dup>' } }
            : { response_code: 201, content: {} })),
        exchangeStudyActivity: (uid, id, data) => write('exchangeStudyActivity:' + id, data, {}),
        updateStudyActivity: (uid, id, data) => write('updateStudyActivity:' + id, data, {}),
        updateStudyActivityRequest: (uid, id, data) => write('updateStudyActivityRequest:' + id, data, {}),
        studyActivitySoaEditsBatchOperations: (uid, data) => write('studyActivitySoaEditsBatchOperations', data,
          data.map(() => ({ response_code: 200, content: {} }))),
        batchUpdateStudyActivities: (uid, data) => write('batchUpdateStudyActivities', data,
          data.map(() => ({ response_code: 200, content: {} }))),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/activities': `${io}
      const library = ${JSON.stringify(LIBRARY)}
      const glucose = ${JSON.stringify(GLUCOSE)}
      export default {
        get: (params, type) => {
          if (type === 'activity-groups') return read('groups', { items: ${JSON.stringify(GROUPS)} })
          if (type === 'activity-sub-groups') return read('subgroups', { items: ${JSON.stringify(SUBGROUPS)} })
          // The placeholder's search for similar names (a free-text filter on what was typed).
          if (typeof params.filters === 'string' && params.filters.includes('"*"')) {
            const name = JSON.parse(params.filters)['*'].v[0]
            return read('similar:' + name, { items: name.includes('<new>') ? [] : [glucose], total: 1 })
          }
          // The check for an activity of the same name before a placeholder is created.
          if (params.filters?.name) {
            const name = params.filters.name.v[0]
            return read('existing:' + name, { items: [], total: 0 })
          }
          return read('library', { items: library, total: library.length })
        },
        create: (data, type) => write('create:' + type, data, { ...data, uid: 'Activity_new' }),
        approve: (uid, type) => write('approve:' + type, { uid },
          { uid, name: 'Glucose fasting <new>', library_name: 'Requested', activity_groupings: [] }),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: ${JSON.stringify(SOA_GROUPS)} }) }`,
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
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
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
    join(tmpdir(), 'osb-study-activity-dialogs-test-')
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
        name: 'study-activity-dialogs-fixture',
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
        name: 'study-activity-dialogs-pages',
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
        (m.type() === 'warning' &&
          /Not found|Fall back|Unhandled error/.test(m.text())) ||
        m.type() === 'error'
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
        page.evaluate(
          () =>
            document.activeElement?.getAttribute('aria-label') ??
            document.activeElement?.labels?.[0]?.innerText
        ),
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
const textbox = (scope, name) =>
  scope.getByRole('textbox', { name, exact: true })
const radio = (scope, name) => scope.getByRole('radio', { name, exact: true })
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
// The cells of one column of the first table in scope, found by its title, as the reader sees them.
const column = (scope, title) =>
  scope
    .locator('table')
    .first()
    .evaluate((root, wanted) => {
      const titles = [...root.querySelectorAll('thead th')].map((th) =>
        th.innerText.trim()
      )
      const index = titles.indexOf(wanted)
      if (index < 0) return null
      return [...root.querySelectorAll('tbody > tr')]
        .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
        .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
    }, title)
const stepTitles = (scope) => scope.locator('.v-stepper-item__title')
// The row of a table that shows the text.
const row = (scope, text) =>
  scope.locator('tbody tr').filter({ hasText: text, visible: true })
// The clear button of a field.
const clear = (input) => fieldOf(input).locator('.v-field__clearable .v-icon')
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

test('the Study Activities page dialogs read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['StudyActivityForm', 'exchanging_placeholder_heading', []],
    ['StudyActivityForm', 'exchanging_study_activity_heading', []],
    ['StudyActivityForm', 'exchange_soa_group', ['{name}']],
    ['StudyActivityForm', 'exchange_activity_group', ['{name}']],
    ['StudyActivityForm', 'exchange_activity_subgroup', ['{name}']],
    ['StudyActivityForm', 'exchange_activity', ['{name}']],
    ['StudyActivityUpdateForms', 'accept_activity', ['{activity}']],
    ['StudyActivityUpdateForms', 'decline_activity', ['{activity}']],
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
  // The exchange card reads in English exactly as the dialog joined it before: a label, ':', and the value as read.
  const s = EN.StudyActivityForm
  assert.equal(s.exchanging_placeholder_heading, `${s.exchanging_placeholder}:`)
  assert.equal(
    s.exchanging_study_activity_heading,
    `${s.exchanging_study_activity}:`
  )
  for (const [key, label] of [
    ['exchange_soa_group', s.flowchart_group],
    ['exchange_activity_group', EN.StudyActivity.activity_group],
    ['exchange_activity_subgroup', EN.StudyActivity.activity_sub_group],
    ['exchange_activity', EN.StudyActivity.activity],
  ])
    assert.equal(fill(s[key], { name: 'X <y>' }), `${label}: X <y>`)
  // Lists of values as read use the catalog's existing separator row (", " in English, as before).
  assert.equal(EN.StudyMetadataSummary.value_separator, ', ')
  assert.equal(JA.StudyMetadataSummary.value_separator, '、')

  await t.test(
    'add study activities from the library: steps, columns, values as read, named controls and choices follow a language change; the request is as before',
    async () => {
      const o = await open('add')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityForm.add_title
      )
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'groups',
        'selectableStudies',
        'studyActivities',
        'subgroups',
        'terms:flowchartGroups',
      ])
      // The method step.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyActivityForm
        await expect(body.locator('.dialog-title')).toHaveText(f.add_title)
        await expect(stepTitles(body)).toHaveText([
          f.creation_mode_title,
          f.select_from_library_title,
        ])
        const methods = body.getByRole('radiogroup', {
          name: f.creation_mode_title,
          exact: true,
        })
        await expect(methods).toBeVisible()
        await expect(radio(methods, f.select_from_studies)).not.toBeChecked()
        await expect(radio(methods, f.select_from_library)).toBeChecked()
        await expect(
          radio(methods, f.create_placeholder_for_activity)
        ).not.toBeChecked()
        for (const name of [m._global.cancel, m._global.continue])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // The library step, reached in Japanese: the table reads the library once.
      await o.setLanguage('ja')
      await button(body, JA._global.continue).click()
      await expect(row(body, 'HbA1c <lab>')).toBeVisible()
      const tableReads = await o.settled()
      assert.deepEqual((await o.reads()).slice(count), ['library'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyActivityForm
        await expect(stepTitles(body)).toHaveText([
          f.creation_mode_title,
          f.select_from_library_title,
        ])
        for (const title of [
          m._global.library,
          f.flowchart_group,
          m.StudyActivity.activity_group,
          m.StudyActivity.activity_sub_group,
          m.StudyActivity.activity,
          m._global.definition,
          m.ActivityTable.synonyms,
          m._global.abbreviation,
          m.StudyActivity.data_collection,
        ])
          await expect(header(body, title), title).toHaveCount(1)
        assert.deepEqual(await column(body, m.StudyActivity.activity), [
          'HbA1c <lab>',
          'Pulse rate <vit>',
        ])
        assert.deepEqual(await column(body, m.StudyActivity.activity_group), [
          'Laboratory <grp>',
          'Vital signs <grp2>',
        ])
        assert.deepEqual(await column(body, m._global.definition), [
          'Glycated haemoglobin <def>',
          '',
        ])
        assert.deepEqual(await column(body, m.ActivityTable.synonyms), [
          list(m, ['A1c', 'Glycohemoglobin <syn>']),
          '',
        ])
        assert.deepEqual(await column(body, m.StudyActivity.data_collection), [
          m._global.yes,
          m._global.no,
        ])
        await expect(button(body, f.copy_all_activities)).toBeEnabled()
        for (const name of ['HbA1c <lab>', 'Pulse rate <vit>'])
          await expect(
            checkbox(
              body,
              fill(m.ActivityInstancePicker.select_instance, { name })
            )
          ).not.toBeChecked()
        // The pulse rate is already in the study with this grouping: it cannot be chosen again.
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'Pulse rate <vit>',
            })
          )
        ).toBeDisabled()
        await expect(checkbox(body, f.show_selected)).toBeVisible()
        await expect(checkbox(body, f.use_the_same_group)).not.toBeChecked()
        for (const name of [
          m._global.cancel,
          m._global.previous,
          m._global.save,
        ])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, tableReads)

      // Saved with nothing chosen: the notice in the reader's language, nothing sent.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityForm.select_activities_info])
      assert.deepEqual(await o.writes(), [])

      // A SoA group chosen for a row selects it; the choice, the selection and the step stay through a language
      // change.
      const rowGroup = combobox(
        row(body, 'HbA1c <lab>'),
        JA.StudyActivityForm.flowchart_group_title
      )
      await o.choose(rowGroup, 'Safety <sg1>')
      const hba1c = (m) =>
        checkbox(
          body,
          fill(m.ActivityInstancePicker.select_instance, {
            name: 'HbA1c <lab>',
          })
        )
      await expect(hba1c(JA)).toBeChecked()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(hba1c(m)).toBeChecked()
        assert.equal(
          await chosen(
            combobox(
              row(body, 'HbA1c <lab>'),
              m.StudyActivityForm.flowchart_group_title
            )
          ),
          'Safety <sg1>'
        )
        await expect(stepTitles(body)).toHaveText([
          m.StudyActivityForm.creation_mode_title,
          m.StudyActivityForm.select_from_library_title,
        ])
      }
      assert.equal((await o.reads()).length, tableReads)
      assert.deepEqual(await o.writes(), [])

      // One SoA group for all: its required message, once shown, follows a language change.
      await o.setLanguage('ja')
      await checkbox(body, JA.StudyActivityForm.use_the_same_group).click()
      // The field for all sits above the table, before the rows' own fields of the same name.
      const unifiedId = await combobox(
        body,
        JA.StudyActivityForm.flowchart_group_title
      )
        .first()
        .getAttribute('id')
      const unified = page.locator(`#${unifiedId}`)
      await expect(unified).toHaveAccessibleName(
        JA.StudyActivityForm.flowchart_group_title
      )
      await o.choose(unified, 'Efficacy <sg2>')
      // Cleared and left: Vuetify checks a cleared field when it loses focus.
      await clear(unified).click()
      await body.locator('.dialog-title').click()
      await expect(unified).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(unified).toHaveAccessibleDescription(m._errors.required)
        await expect(unified).toHaveAccessibleName(
          m.StudyActivityForm.flowchart_group_title
        )
        await expect(hba1c(m)).toBeChecked()
      }
      assert.equal((await o.reads()).length, tableReads)

      // Saved in Japanese with the group for all: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await o.choose(unified, 'Efficacy <sg2>')
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'studyActivityBatchOperations',
            data: [
              {
                method: 'POST',
                content: {
                  soa_group_term_uid: 'CTTerm_efficacy',
                  activity_uid: 'Activity_hba1c',
                  order: null,
                  activity_group_uid: 'ActivityGroup_lab',
                  activity_subgroup_uid: 'ActivitySubGroup_chem',
                },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          JA.StudyActivityForm.select_activities_info,
          JA.StudyActivityForm.add_success,
        ])
      await expect.poll(() => o.events()).toEqual(['added', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add study activities from another study: the study choice, its required message and the copied columns follow a language change; a refusal shows the server reason as read',
    async () => {
      const o = await open('addRefused')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityForm.add_title
      )
      const start = await o.settled()
      await radio(body, JA.StudyActivityForm.select_from_studies).check()
      const studyField = (m) =>
        combobox(body, m.StudyQuickSelectForm.study_id_or_acronym)
      await expect(studyField(JA)).toBeVisible()
      // Continued without a study: the required message, then the steps and the message follow the language.
      await button(body, JA._global.continue).click()
      await expect(studyField(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(stepTitles(body)).toHaveText([
          m.StudyActivityForm.creation_mode_title,
          m.StudyActivityForm.select_from_studies_title,
        ])
        await expect(studyField(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(
          radio(body, m.StudyActivityForm.select_from_studies)
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, start)

      // The other study as read (the current study is not offered), then its activities.
      await o.setLanguage('ja')
      await fieldOf(studyField(JA)).click()
      await expect(
        page.locator('.v-overlay--active .v-list-item-title')
      ).toHaveText(['OS-OAK-101 (OAK <ac>)'])
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: 'OS-OAK-101 (OAK <ac>)' })
        .click()
      await button(body, JA._global.continue).click()
      await expect(row(body, 'HbA1c <lab>')).toBeVisible()
      const tableReads = await o.settled()
      assert.deepEqual((await o.reads()).slice(start), [
        'allStudyActivities:Study_OAK_101',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyActivityForm
        await expect(stepTitles(body)).toHaveText([
          f.creation_mode_title,
          f.select_from_studies_title,
        ])
        for (const title of [
          f.study_id,
          m._global.library,
          f.flowchart_group,
          m.StudyActivity.activity_group,
          m.StudyActivity.activity_sub_group,
          m.StudyActivity.activity,
          m._global.definition,
          m.ActivityTable.synonyms,
          m._global.abbreviation,
          m.StudyActivity.data_collection,
        ])
          await expect(header(body, title), title).toHaveCount(1)
        assert.deepEqual(await column(body, f.study_id), ['OS-OAK-101'])
        assert.deepEqual(await column(body, f.flowchart_group), [
          'Safety <sg1>',
        ])
        assert.deepEqual(await column(body, m.ActivityTable.synonyms), [
          list(m, ['A1c', 'Glycohemoglobin <syn>']),
        ])
        assert.deepEqual(await column(body, m.StudyActivity.data_collection), [
          m._global.yes,
        ])
        await expect(button(body, f.copy_all_activities)).toBeEnabled()
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'HbA1c <lab>',
            })
          )
        ).toBeEnabled()
      }
      assert.equal((await o.reads()).length, tableReads)

      // Copied in Japanese and refused by the server: the request as before, the server's reason as read.
      await o.setLanguage('ja')
      await checkbox(
        body,
        fill(JA.ActivityInstancePicker.select_instance, { name: 'HbA1c <lab>' })
      ).click()
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'studyActivityBatchOperations',
            data: [
              {
                method: 'POST',
                content: {
                  soa_group_term_uid: 'CTTerm_safety',
                  activity_uid: 'Activity_hba1c',
                  activity_group_uid: 'ActivityGroup_lab',
                  activity_subgroup_uid: 'ActivitySubGroup_chem',
                  order: null,
                },
              },
            ],
          },
        ])
      await expect
        .poll(async () => await o.notices())
        .toEqual([{ type: 'error', msg: 'Already in the study <dup>' }])
      await expect.poll(() => o.events()).toEqual(['added', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add a placeholder activity: the request choices, fields, required messages, similar activities and the reuse prompt follow a language change; typed text and focus stay; the requests are as before',
    async () => {
      const o = await open('add')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toBeVisible()
      await radio(
        body,
        JA.StudyActivityForm.create_placeholder_for_activity
      ).check()
      await button(body, JA._global.continue).click()
      const start = await o.settled()
      // The request choices, each a named radio with its explanation.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.StudyActivityForm
        await expect(stepTitles(body)).toHaveText([
          f.creation_mode_title,
          f.create_placeholder,
        ])
        for (const [title, help] of [
          [f.request_radio_title, f.request_radio_text],
          [f.placeholder_radio_title, f.placeholder_radio_text],
        ]) {
          await expect(radio(body, title)).not.toBeChecked()
          await expect(body.getByText(help, { exact: true })).toBeVisible()
        }
      }
      await o.setLanguage('ja')
      await radio(body, JA.StudyActivityForm.placeholder_radio_title).check()
      const name = (m) => textbox(body, m.ActivityFormsRequested.name)
      // The form's own field comes before the similar activities' row fields of the same name.
      const soaGroup = (m) =>
        combobox(body, m.StudyActivityForm.flowchart_group_title).first()
      const rationale = (m) =>
        textbox(body, m.ActivityFormsRequested.rationale_for_request)
      await expect(name(JA)).toBeVisible()

      // A name typed, then cleared with the field's clear button (the field then holds null), and saved: each
      // required message follows the language; nothing is read or sent.
      await name(JA).fill('G')
      await clear(name(JA)).click()
      await button(body, JA._global.save).click()
      await expect(name(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          radio(body, m.StudyActivityForm.placeholder_radio_title)
        ).toBeChecked()
        for (const field of [name(m), soaGroup(m), rationale(m)])
          await expect(field).toHaveAccessibleDescription(m._errors.required)
        for (const label of [
          m.ActivityForms.activity_group,
          m.ActivityForms.activity_subgroup,
        ])
          await expect(combobox(body, label)).toBeVisible()
        await expect(
          checkbox(body, m.ActivityForms.is_data_collected)
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, start)
      assert.deepEqual(await o.writes(), [])

      // A name like an existing activity: the similar activities as read, worded in the reader's language.
      await o.setLanguage('ja')
      await name(JA).fill('Glucose <glu>')
      await expect(row(body, 'Glucose <glu>')).toBeVisible()
      const similarReads = await o.settled()
      assert.deepEqual((await o.reads()).slice(start), [
        'similar:Glucose <glu>',
      ])
      await o.choose(soaGroup(JA), 'Safety <sg1>')
      await rationale(JA).fill('Needed for PINE <why>')
      await rationale(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          body.getByText(m.ActivityForms.similar_activity_title, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          body.getByText(m.ActivityForms.similar_activity_alert, {
            exact: true,
          })
        ).toBeVisible()
        assert.deepEqual(await column(body, m.ActivityTable.synonyms), [
          list(m, ['Blood sugar <syn2>', 'GLU']),
        ])
        assert.deepEqual(await column(body, m.StudyActivity.activity), [
          'Glucose <glu>',
        ])
        await expect(
          checkbox(
            body,
            fill(m.ActivityInstancePicker.select_instance, {
              name: 'Glucose <glu>',
            })
          )
        ).toBeVisible()
        await expect(
          button(body, m.StudyActivityForm.copy_all_activities)
        ).toBeVisible()
        // Typed text, the chosen group and the focus stay; the required messages are gone with their input.
        await expect(name(m)).toHaveValue('Glucose <glu>')
        await expect(rationale(m)).toHaveValue('Needed for PINE <why>')
        await expect(rationale(m)).toBeFocused()
        assert.equal(await chosen(soaGroup(m)), 'Safety <sg1>')
        await expect(name(m)).toHaveAccessibleDescription('')
      }
      assert.equal((await o.reads()).length, similarReads)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese with that name: the prompt to reuse it, with the values as read; declined, nothing sent.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      const question = prompt(page)
      await expect(question.locator('.dialogText')).toHaveText(
        exactly(
          fill(JA.StudyActivityForm.reuse_existing_activity, {
            name: 'Glucose <glu>',
            group: 'Laboratory <grp>',
            subgroup: 'Chemistry <sub>',
          })
        )
      )
      await expect(button(question, JA.StudyActivityForm.reuse)).toBeVisible()
      await button(question, JA._global.cancel).click()
      await expect(question).toHaveCount(0)
      assert.deepEqual(await o.writes(), [])

      // A new name: checked against the library, created, approved and added as before.
      await name(JA).fill('Glucose fasting <new>')
      await expect(row(body, 'Glucose <glu>')).toBeHidden()
      await o.settled()
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([
          'create:activities',
          'approve:activities',
          'studyActivityBatchOperations',
        ])
      const [created, approved, added] = await o.writes()
      assert.deepEqual(created.data, {
        name: 'Glucose fasting <new>',
        is_data_collected: true,
        is_request_final: false,
        flowchart_group: SAFETY,
        request_rationale: 'Needed for PINE <why>',
        library_name: 'Requested',
        name_sentence_case: 'glucose fasting <new>',
      })
      assert.deepEqual(approved.data, { uid: 'Activity_new' })
      assert.deepEqual(added.data, [
        {
          method: 'POST',
          content: {
            soa_group_term_uid: 'CTTerm_safety',
            activity_uid: 'Activity_new',
            order: null,
          },
        },
      ])
      assert.ok(
        (await o.reads()).includes('existing:Glucose fasting <new>'),
        'the name was checked against the library'
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityForm.add_success])
      await expect.poll(() => o.events()).toEqual(['added', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'exchange a study activity: the card about the exchanged activity, its values as read and the named shown/hidden marks follow a language change; the request is as before',
    async () => {
      // The exchanged activity lines: [message key, value as read, shown in the protocol SoA].
      const lines = (activity) => [
        [
          'exchange_soa_group',
          activity.study_soa_group.soa_group_term_name,
          activity.show_soa_group_in_protocol_flowchart,
        ],
        [
          'exchange_activity_group',
          activity.study_activity_group.activity_group_name,
          activity.show_activity_group_in_protocol_flowchart,
        ],
        [
          'exchange_activity_subgroup',
          activity.study_activity_subgroup.activity_subgroup_name,
          activity.show_activity_subgroup_in_protocol_flowchart,
        ],
        [
          'exchange_activity',
          activity.activity.name,
          activity.show_activity_in_protocol_flowchart,
        ],
      ]
      const card = (body) => body.locator('.v-card.bg-nnBaseBlue')
      const checkCard = async (o, activity, headingKey) => {
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          const f = m.StudyActivityForm
          await expect(o.body.locator('.dialog-title')).toHaveText(
            m.DetailedFlowchart.exchange_study_activity
          )
          const shown = card(o.body)
          await expect(shown.locator('.font-weight-medium')).toHaveText(
            exactly(f[headingKey])
          )
          await expect(shown.locator('.ga-1 > span')).toHaveText(
            lines(activity).map(([key, name]) => fill(f[key], { name }))
          )
          await expect(shown.getByRole('img')).toHaveText(['', '', '', ''])
          for (const [index, [, , visible]] of lines(activity).entries())
            await expect(
              shown.getByRole('img').nth(index)
            ).toHaveAccessibleName(
              visible
                ? m.DetailedFlowchart.shown_in_protocol_soa
                : m.DetailedFlowchart.hidden_in_protocol_soa
            )
          // Only one activity can replace a library activity, so copying all is off in an exchange.
          await expect(button(o.body, f.copy_all_activities)).toBeDisabled()
        }
      }

      // A placeholder (Requested library) to exchange.
      const o = await open('exchangeRequested')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.DetailedFlowchart.exchange_study_activity
      )
      await button(body, JA._global.continue).click()
      await expect(row(body, 'HbA1c <lab>')).toBeVisible()
      const count = await o.settled()
      assert.ok((await o.reads()).includes('studyActivity:StudyActivity_req'))
      await checkCard(o, REQUESTED, 'exchanging_placeholder_heading')
      assert.equal((await o.reads()).length, count)

      // Exchanged in Japanese for a library activity: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await o.choose(
        combobox(
          row(body, 'HbA1c <lab>'),
          JA.StudyActivityForm.flowchart_group_title
        ),
        'Safety <sg1>'
      )
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'exchangeStudyActivity:StudyActivity_req',
            data: {
              replacements: [
                {
                  show_activity_in_protocol_flowchart: false,
                  soa_group_term_uid: 'CTTerm_safety',
                  activity_group_uid: 'ActivityGroup_lab',
                  activity_subgroup_uid: 'ActivitySubGroup_chem',
                  keep_old_version: false,
                  activity_uid: 'Activity_hba1c',
                },
              ],
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.DetailedFlowchart.exchange_success])
      await expect.poll(() => o.events()).toEqual(['added', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // A library study activity to exchange: the other heading, the marks as read.
      const other = await open('exchangeStudy')
      await expect(other.body.locator('.dialog-title')).toBeVisible()
      await button(other.body, JA._global.continue).click()
      await expect(row(other.body, 'HbA1c <lab>')).toBeVisible()
      const otherReads = await other.settled()
      await checkCard(
        other,
        EXCHANGED.StudyActivity_pulse,
        'exchanging_study_activity_heading'
      )
      assert.equal((await other.reads()).length, otherReads)
      assert.deepEqual(await other.writes(), [])
      assert.equal(await other.injected(), 0)
      assert.deepEqual(other.errors, [])
    }
  )

  await t.test(
    'edit a study activity: fields, values as read and a required message follow a language change; the request is as before and nothing fails while it closes',
    async () => {
      const o = await open('edit')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityEditForm.title
      )
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['terms:flowchartGroups'])
      const soaGroup = (m) =>
        combobox(body, m.StudyActivityForm.flowchart_group)
      // The SoA group cleared and left: the required message, which then follows the language.
      await clear(soaGroup(JA)).click()
      await body.locator('.dialog-title').click()
      await expect(soaGroup(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyActivityEditForm.title
        )
        await expect(textbox(body, m._global.library)).toHaveValue('Sponsor')
        await expect(textbox(body, m.StudyActivity.activity)).toHaveValue(
          'HbA1c <lab>'
        )
        await expect(soaGroup(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        assert.equal(
          await chosen(combobox(body, m.StudyActivity.activity_group)),
          'Laboratory <grp>'
        )
        assert.equal(
          await chosen(combobox(body, m.StudyActivity.activity_sub_group)),
          'Chemistry <sub>'
        )
        await expect(
          checkbox(body, m.StudyActivityForm.is_data_collected)
        ).toBeChecked()
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Another subgroup of the same group, and another SoA group, saved in Japanese.
      await o.setLanguage('ja')
      await o.choose(soaGroup(JA), 'Efficacy <sg2>')
      await o.choose(
        combobox(body, JA.StudyActivity.activity_sub_group),
        'Haematology <sub3>'
      )
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'updateStudyActivity:StudyActivity_1',
            data: {
              soa_group_term_uid: 'CTTerm_efficacy',
              activity_group_uid: 'ActivityGroup_lab',
              activity_subgroup_uid: 'ActivitySubGroup_haem',
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityEditForm.update_success])
      await expect.poll(() => o.events()).toEqual(['updated', 'close'])
      await expect(body).toBeHidden()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit a placeholder activity: fields, a required message, typed text and focus follow a language change; the request is as before and nothing fails while it closes',
    async () => {
      const o = await open('editPlaceholder')
      const { page } = o
      const body = dialog(page)
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityEditForm.title
      )
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'groups',
        'subgroups',
        'terms:flowchartGroups',
      ])
      const name = (m) => textbox(body, m.ActivityFormsRequested.name)
      const rationale = (m) =>
        textbox(body, m.ActivityFormsRequested.rationale_for_request)
      await expect(name(JA)).toHaveValue('Glucose request <req>')
      // The name cleared and left: the required message follows the language; the rationale typed and focused
      // stays.
      await clear(name(JA)).click()
      await rationale(JA).fill('Needed for the PINE lab panel <why>')
      await rationale(JA).focus()
      await expect(name(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.StudyActivityEditForm.title
        )
        await expect(name(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(rationale(m)).toHaveValue(
          'Needed for the PINE lab panel <why>'
        )
        await expect(rationale(m)).toBeFocused()
        const soaGroup = combobox(body, m.StudyActivityForm.flowchart_group)
        assert.equal(await chosen(soaGroup), 'Safety <sg1>')
        await expect(soaGroup).toHaveAccessibleDescription(
          m._help.StudyActivityForm.flowchart_group
        )
        assert.equal(
          await chosen(combobox(body, m.ActivityForms.activity_group)),
          'Laboratory <grp>'
        )
        assert.equal(
          await chosen(combobox(body, m.ActivityForms.activity_subgroup)),
          'Chemistry <sub>'
        )
        await expect(
          checkbox(body, m.ActivityForms.is_data_collected)
        ).toBeChecked()
        await expect(
          checkbox(body, m.ActivityForms.submit_request)
        ).not.toBeChecked()
        for (const label of [m._global.cancel, m._global.save])
          await expect(button(body, label)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Named again and saved in Japanese: the request as before.
      await o.setLanguage('ja')
      await name(JA).fill('Glucose fasting request <req>')
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'updateStudyActivityRequest:StudyActivity_req',
            data: {
              show_activity_in_protocol_flowchart: true,
              show_activity_subgroup_in_protocol_flowchart: false,
              show_activity_group_in_protocol_flowchart: false,
              show_soa_group_in_protocol_flowchart: true,
              soa_group_term_uid: 'CTTerm_safety',
              activity_group_uid: 'ActivityGroup_lab',
              activity_subgroup_uid: 'ActivitySubGroup_chem',
              activity_uid: 'Activity_req',
              activity_name: 'Glucose fasting request <req>',
              request_rationale: 'Needed for the PINE lab panel <why>',
              is_data_collected: true,
              is_request_final: false,
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityEditForm.update_success])
      await expect.poll(() => o.events()).toEqual(['updated', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'batch edit study activities: the selection as read, its named remove buttons and the fields follow a language change; the request is as before',
    async () => {
      const o = await open('batchEdit')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityBatchEditForm.title
      )
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['terms:flowchartGroups'])
      const remove = (m, name) =>
        button(body, fill(m.StudySelectionTable.remove_selected_item, { name }))
      const check = async (m, names) => {
        const b = m.StudyActivityBatchEditForm
        await expect(body.locator('.dialog-title')).toHaveText(b.title)
        await expect(body.getByText(b.note, { exact: true })).toBeVisible()
        await expect(
          body.getByText(fill(b.items_selected, { number: names.length }), {
            exact: true,
          })
        ).toBeVisible()
        for (const name of names) {
          await expect(checkbox(body, name)).toBeChecked()
          await expect(checkbox(body, name)).toBeDisabled()
          await expect(remove(m, name)).toBeVisible()
        }
        await expect(
          combobox(body, m.StudyActivityForm.flowchart_group)
        ).toBeVisible()
        await expect(checkbox(body, b.delete_selection)).not.toBeChecked()
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await check(m, ['HbA1c <lab>', 'Pulse rate <vit>'])
      }

      // One activity taken out of the selection in Japanese, a SoA group chosen: both stay through a language change.
      await o.setLanguage('ja')
      await remove(JA, 'Pulse rate <vit>').click()
      await expect.poll(() => o.events()).toEqual(['remove:StudyActivity_2'])
      await o.choose(
        combobox(body, JA.StudyActivityForm.flowchart_group),
        'Efficacy <sg2>'
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await check(m, ['HbA1c <lab>'])
        await expect(checkbox(body, 'Pulse rate <vit>')).toHaveCount(0)
        assert.equal(
          await chosen(combobox(body, m.StudyActivityForm.flowchart_group)),
          'Efficacy <sg2>'
        )
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before, the notice in Japanese.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'studyActivityBatchOperations',
            data: [
              {
                method: 'PATCH',
                content: {
                  study_activity_uid: 'StudyActivity_1',
                  content: { soa_group_term_uid: 'CTTerm_efficacy' },
                },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityBatchEditForm.update_success])
      await expect
        .poll(() => o.events())
        .toEqual(['remove:StudyActivity_2', 'updated', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'batch edit the schedule: the visits as read, the required message and the warning follow a language change; the request is as before',
    async () => {
      const o = await open('scheduleBatchEdit')
      const { page, body } = o
      await expect(body.locator('.dialog-title')).toHaveText(
        JA.StudyActivityBatchEditForm.title
      )
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['terms:flowchartGroups'])
      const visits = (m) =>
        combobox(body, m.StudyActivityScheduleBatchEditForm.studyVisits)
      // The visits offered: one per consecutive group, single visits by their short name, no unscheduled visit.
      await fieldOf(visits(JA)).click()
      await expect(
        page.locator('.v-overlay--active .v-list-item-title')
      ).toHaveText(['V1 <v1>', 'V3-V4 <cvg>'])
      await page.keyboard.press('Escape')
      // Saved without a visit: the required message, which then follows the language.
      await button(body, JA._global.save).click()
      await expect(visits(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const b = m.StudyActivityBatchEditForm
        await expect(body.locator('.dialog-title')).toHaveText(b.title)
        await expect(body.getByText(b.note, { exact: true })).toBeVisible()
        await expect(
          body.getByText(fill(b.items_selected, { number: 1 }), { exact: true })
        ).toBeVisible()
        await expect(
          button(
            body,
            fill(m.StudySelectionTable.remove_selected_item, {
              name: 'HbA1c <lab>',
            })
          )
        ).toBeVisible()
        await expect(
          body.getByText(m.DetailedFlowchart.batch_edit_warning, {
            exact: true,
          })
        ).toBeVisible()
        await expect(visits(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(
          combobox(body, m.StudyActivityForm.flowchart_group)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // The consecutive group chosen and saved in Japanese: both of its visits are sent, as before.
      await o.setLanguage('ja')
      await o.choose(visits(JA), 'V3-V4 <cvg>')
      await page.keyboard.press('Escape')
      await button(body, JA._global.save).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'studyActivitySoaEditsBatchOperations',
            data: [
              {
                method: 'POST',
                object: 'StudyActivitySchedule',
                content: {
                  study_activity_uids: ['StudyActivity_1'],
                  study_visit_uids: ['StudyVisit_3', 'StudyVisit_4'],
                },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          fill(JA.DetailedFlowchart.batch_update_success, { number: 1 }),
        ])
      await expect.poll(() => o.events()).toEqual(['updated', 'close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'review activity updates in a batch: the step, columns, named marks and the named, pressed choices follow a language change; the request is as before',
    async () => {
      const o = await open('batchUpdate')
      const { page, body } = o
      await expect(row(body, 'Weight <wt>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['studyActivitiesForUpdate'])
      const choice = (m, key, activity) =>
        button(body, fill(m.StudyActivityUpdateForms[key], { activity }))
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(body.locator('.dialog-title')).toHaveText(
          u.batch_activities_title
        )
        await expect(stepTitles(body)).toHaveText([u.review_changes])
        await expect(
          body.getByText(u.no_requested_in_batch_info, { exact: true })
        ).toBeVisible()
        for (const title of [
          u.activity_name,
          u.activity_group,
          u.activity_subgroup,
          u.activity_status,
        ])
          await expect(header(body, title), title).toHaveCount(1)
        assert.deepEqual(await column(body, u.activity_name), [
          'HbA1c <lab> → HbA1c (blood) <lab2>',
          'Pulse rate <vit>',
          'Weight <wt>',
        ])
        assert.deepEqual(await column(body, u.activity_group), [
          '-',
          '-',
          'Vital signs <grp2> → Anthropometry <grp3>',
        ])
        assert.deepEqual(await column(body, u.activity_subgroup), [
          '-',
          '-',
          'Blood pressure <sub2> → Body size <sub4>',
        ])
        // A status code is worded in Japanese; English draws the code as read.
        assert.deepEqual(await column(body, u.activity_status), [
          '-',
          `${m.RecordStates.final} → ${m.RecordStates.retired}`,
          '-',
        ])
        // Each "visible in the SoA" mark is a named image: the activity shown, the old group and subgroup shown.
        await expect(
          body.getByRole('img', { name: u.visible_in_soa, exact: true })
        ).toHaveCount(3)
        for (const [key, activity] of [
          ['accept_activity', 'HbA1c (blood) <lab2>'],
          ['decline_activity', 'HbA1c (blood) <lab2>'],
          ['decline_activity', 'Pulse rate <vit>'],
          ['accept_activity', 'Weight <wt>'],
          ['decline_activity', 'Weight <wt>'],
        ]) {
          await expect(choice(m, key, activity)).toHaveText(
            exactly(key === 'accept_activity' ? u.accept : u.decline)
          )
          await expect(choice(m, key, activity)).toHaveAttribute(
            'aria-pressed',
            'false'
          )
        }
        // A retired activity can only be declined.
        await expect(
          choice(m, 'accept_activity', 'Pulse rate <vit>')
        ).toHaveCount(0)
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(body, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // Choices made in Japanese stay pressed through a language change.
      await o.setLanguage('ja')
      await choice(JA, 'accept_activity', 'HbA1c (blood) <lab2>').click()
      await choice(JA, 'decline_activity', 'Pulse rate <vit>').click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          choice(m, 'accept_activity', 'HbA1c (blood) <lab2>')
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(
          choice(m, 'decline_activity', 'HbA1c (blood) <lab2>')
        ).toHaveAttribute('aria-pressed', 'false')
        await expect(
          choice(m, 'decline_activity', 'Pulse rate <vit>')
        ).toHaveAttribute('aria-pressed', 'true')
        await expect(
          choice(m, 'accept_activity', 'Weight <wt>')
        ).toHaveAttribute('aria-pressed', 'false')
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the question in Japanese, then the request as before.
      await o.setLanguage('ja')
      await button(body, JA._global.save).click()
      const question = prompt(page)
      await expect(question.locator('.dialogText')).toHaveText(
        exactly(JA._global.save_question)
      )
      await button(question, JA._global.continue).click()
      await expect
        .poll(async () => await o.writes())
        .toEqual([
          {
            name: 'batchUpdateStudyActivities',
            data: [
              {
                action: 'Accept',
                uid: 'StudyActivity_1',
                content: {
                  activity_group_uid: 'ActivityGroup_lab',
                  activity_subgroup_uid: 'ActivitySubGroup_chem',
                },
              },
              {
                action: 'Decline',
                uid: 'StudyActivity_2',
                content: { keep_old_version: true },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          fill(JA.StudyActivityUpdateForms.update_confirm_activities, {
            number: 2,
          }),
        ])
      await expect.poll(() => o.events()).toEqual(['close'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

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

// PLAN-42: the panels of the Study Activities page: the detailed SoA (with its empty and reordering bodies, its
// footnote mode and history), the protocol SoA, the SoA footnotes, the study activities list and the SoA settings
// dialog. Rendered from the shipped English and Japanese catalogs with a synthetic PS-PINE-204 schedule and typed
// doubles of the study, epochs, units and comments APIs. Values read from the server are drawn exactly as read and
// escaped once; a language change rewords what is on screen from what was already read: no new read, nothing sent,
// and typed text, choices, expanded rows, selections and modes stay.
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
const esc = (text) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')

const STUDY_UID = 'Study_PINE_204'
const STUDY_ID = 'PS-PINE-204'
const AUTHOR = 'pine.author@example.org'

// The detailed SoA as the flowchart endpoint returns it: four header rows (epochs, visits, study days, windows) and
// a SoA group with one group, one subgroup and three activities (one planned, one placeholder hidden from the
// protocol SoA, one submitted placeholder). The last visit column is a group of two visits.
const ref = (uid, type) => ({ uid, type })
const cell = (text, style, uid, type) => ({
  text,
  style,
  refs: [ref(uid, type)],
})
const schedule = (...uids) => ({
  refs: uids.map((uid) => ref(uid, 'StudyActivitySchedule')),
})
const SOA = {
  num_header_rows: 4,
  rows: [
    {
      cells: [
        { text: '' },
        cell('Screening <epoch>', null, 'StudyEpoch_1', 'StudyEpoch'),
        cell('Treatment <epoch>', null, 'StudyEpoch_2', 'StudyEpoch'),
        { text: '' },
      ],
    },
    {
      cells: [
        { text: '' },
        cell('V1 <vone>', null, 'StudyVisit_1', 'StudyVisit'),
        cell('V2', null, 'StudyVisit_2', 'StudyVisit'),
        {
          text: 'V3-V4',
          refs: [
            ref('StudyVisit_3', 'StudyVisit'),
            ref('StudyVisit_4', 'StudyVisit'),
          ],
        },
      ],
    },
    {
      cells: [
        { text: 'Study day <day>' },
        { text: '-14' },
        { text: '1' },
        { text: '8-15' },
      ],
    },
    {
      cells: [
        { text: 'Visit window (days) <window>' },
        { text: '±3' },
        { text: '0' },
        { text: '±1' },
      ],
    },
    {
      order: 1,
      cells: [cell('PINE <soa>', 'soaGroup', 'StudySoAGroup_1', 'CTTerm')],
    },
    {
      order: 1,
      cells: [
        cell(
          'Laboratory <grp>',
          'group',
          'StudyActivityGroup_1',
          'StudyActivityGroup'
        ),
      ],
    },
    {
      order: 1,
      cells: [
        cell(
          'Chemistry <sub>',
          'subGroup',
          'StudyActivitySubGroup_1',
          'StudyActivitySubGroup'
        ),
      ],
    },
    {
      order: 1,
      cells: [
        cell('HbA1c <lab>', 'activity', 'StudyActivity_1', 'StudyActivity'),
        schedule('Schedule_1'),
        schedule(),
        schedule('Schedule_3', 'Schedule_4'),
      ],
    },
    {
      order: 2,
      hide: true,
      cells: [
        cell(
          'Glucose <req>',
          'activityPlaceholder',
          'StudyActivity_2',
          'StudyActivity'
        ),
        schedule(),
        schedule('Schedule_5'),
        schedule(),
      ],
    },
    {
      order: 3,
      cells: [
        cell(
          'Lipids <pend>',
          'activityPlaceholderSubmitted',
          'StudyActivity_3',
          'StudyActivity'
        ),
        schedule('Schedule_6'),
        schedule(),
        schedule(),
      ],
    },
  ],
}
const EMPTY_SOA = {
  num_header_rows: 4,
  rows: [0, 1, 2, 3].map(() => ({ cells: [{ text: '' }] })),
}
const VISITS = [
  { uid: 'StudyVisit_0', visit_short_name: 'V0', show_visit: true },
  { uid: 'StudyVisit_1', visit_short_name: 'V1 <vone>', show_visit: true },
  { uid: 'StudyVisit_2', visit_short_name: 'V2', show_visit: true },
]
// The SoA footnotes: one linked to the hidden placeholder and with a newer version of its text, one linked to
// nothing, and one still a template without values.
const FOOTNOTES = [
  {
    uid: 'StudySoAFootnote_1',
    order: 1,
    footnote: {
      name: '<p>Fasting &lt;fast&gt; required</p>',
      name_plain: 'Fasting <fast> required',
      version: '1.0',
    },
    latest_footnote: {
      name: '<p>Fasting &lt;fast&gt; required overnight</p>',
      name_plain: 'Fasting <fast> required overnight',
      version: '2.0',
    },
    accepted_version: false,
    template: null,
    referenced_items: [
      {
        item_uid: 'StudyActivity_2',
        item_name: 'Glucose <req>',
        item_type: 'StudyActivity',
        visible_in_protocol_soa: false,
      },
    ],
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    uid: 'StudySoAFootnote_2',
    order: 2,
    footnote: {
      name: '<p>Window &lt;win&gt;</p>',
      name_plain: 'Window <win>',
      version: '1.0',
    },
    template: null,
    referenced_items: [],
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
  {
    uid: 'StudySoAFootnote_3',
    order: 3,
    footnote: null,
    template: {
      name: '<p>[Visit] reminder</p>',
      name_plain: '[Visit] reminder',
      parameters: [{ name: 'Visit' }],
    },
    referenced_items: [],
    start_date: '2026-11-20T10:00:00Z',
    author_username: AUTHOR,
  },
]
const SOA_HISTORY = [
  {
    object_type: 'StudyActivitySchedule <obj>',
    description: 'Scheduled <desc>',
    author_username: AUTHOR,
    action: 'Create',
    start_date: '2026-11-20T10:00:00Z',
  },
]
// The study activities list: a planned activity, a rejected activity request and an activity with a library update.
const activity = (n, name, extra = {}) => ({
  study_activity_uid: `StudyActivity_${n}`,
  activity: {
    uid: `Activity_${n}`,
    name,
    library_name: 'Sponsor',
    is_data_collected: true,
    is_request_final: false,
    replaced_by_activity: null,
  },
  study_soa_group: { soa_group_term_name: 'PINE <soa>' },
  study_activity_group: { activity_group_name: 'Laboratory <grp>' },
  study_activity_subgroup: { activity_subgroup_name: 'Chemistry <sub>' },
  latest_activity: null,
  is_activity_updated: false,
  keep_old_version: false,
  show_activity_group_in_protocol_flowchart: true,
  show_activity_subgroup_in_protocol_flowchart: true,
  start_date: '2026-11-20T10:00:00Z',
  author_username: AUTHOR,
  ...extra,
})
const ACTIVITIES = [
  activity(1, 'HbA1c <lab>'),
  activity(2, 'Glucose <req>', {
    activity: {
      uid: 'Activity_2',
      name: 'Glucose <req>',
      library_name: 'Requested',
      is_data_collected: false,
      is_request_final: true,
      replaced_by_activity: null,
    },
    latest_activity: {
      name: 'Glucose <req> v2',
      is_request_rejected: true,
      reason_for_rejecting: 'Duplicate <dup>',
      contact_person: 'pine.reviewer <rev>',
    },
  }),
  activity(3, 'Lipids <pend>', {
    is_activity_updated: true,
    latest_activity: { is_request_rejected: false },
  }),
]
const ACTIVITY_AUDIT = [{ ...ACTIVITIES[0], change_type: 'Create' }]
const TIME_UNITS = [
  { uid: 'UnitDefinition_day', name: 'day' },
  { uid: 'UnitDefinition_week', name: 'week' },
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], closed: 0, flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/structure/:tab?', name: 'StudyStructure', component: page },
      { path: '/activities/:tab?', name: 'StudyActivities', component: page },
      { path: '/studies/:study_id/activities/overview/:id', name: 'StudyActivityOverview', component: page },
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
  // Page name: [panel, flags, props]. empty: the study has neither activities nor visits. failOnce: the first read of
  // the SoA settings is refused.
  const pages = {
    soa: [
      'studies/ScheduleOfActivities/ScheduleOfActivities',
      { complexity_score_calculation: true, complexity_score_details: true },
    ],
    soaEmpty: [
      'studies/ScheduleOfActivities/ScheduleOfActivities',
      { empty: true },
    ],
    protocol: [
      'studies/ProtocolFlowchart',
      {},
      { layout: 'protocol', studyVisits: VISITS },
    ],
    activities: ['studies/StudyActivityTable', {}],
    settings: ['studies/SoaSettingsForm', {}],
    settingsFailing: ['studies/SoaSettingsForm', { failOnce: true }],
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
      const api = {
        getStudyProtocolFlowchart: (uid, params) =>
          read('soa:' + params.layout, flags().empty ? ${JSON.stringify(EMPTY_SOA)} : ${JSON.stringify(SOA)}),
        getStudyProtocolFlowchartHtml: (uid, params) => read('soaHtml:' + params.layout,
          '<table><thead><tr><th>Procedure &lt;proc&gt;</th></tr></thead>' +
          '<tbody><tr><td>HbA1c &lt;lab&gt;</td></tr></tbody></table><img src="x" onerror="window.fixture.ran = 1">'),
        getSoASplits: () => read('splits', [{ uid: 'StudyVisit_2' }]),
        splitSoA: (uid, data) => write('splitSoA', data),
        removeSoASplit: (uid, visit) => write('removeSoASplit:' + visit),
        getComplexityScore: () => read('complexity', 7),
        getStudySoAHistory: () => read('soaHistory', { items: ${JSON.stringify(SOA_HISTORY)}, total: 1 }),
        getStudyActivity: (uid, activity) => read('activity:' + activity, { order: 1, activity: { library_name: 'Sponsor' } }),
        deleteStudyActivity: (uid, activity) => write('deleteStudyActivity:' + activity),
        studyActivityBatchOperations: (uid, data) => write('studyActivityBatchOperations', data, []),
        updateStudySoaGroup: (uid, item, data) => write('updateStudySoaGroup:' + item, data),
        updateStudyActivityGroup: (uid, item, data) => write('updateStudyActivityGroup:' + item, data),
        updateStudyActivitySubGroup: (uid, item, data) => write('updateStudyActivitySubGroup:' + item, data),
        updateStudyActivity: (uid, item, data) => write('updateStudyActivity:' + item, data),
        createStudyActivitySchedule: (uid, data) =>
          write('createStudyActivitySchedule', data, { study_activity_schedule_uid: 'Schedule_new' }),
        deleteStudyActivitySchedule: (uid, schedule) => write('deleteStudyActivitySchedule:' + schedule),
        reorderSoa: (uid, item, order, type) => write('reorderSoa:' + type, { item, order }),
        getStudyFootnotes: () => read('footnotes', { items: ${JSON.stringify(FOOTNOTES)}, total: 3 }),
        getStudyFootnotesAuditTrail: () => read('footnotesAudit', []),
        getStudyFootnoteAuditTrail: () => read('footnoteAudit', []),
        updateStudyFootnote: (uid, footnote, data) => write('updateStudyFootnote:' + footnote, data),
        deleteStudyFootnote: (uid, footnote) => write('deleteStudyFootnote:' + footnote),
        updateStudyFootnoteVersion: (uid, footnote) => write('updateStudyFootnoteVersion:' + footnote),
        acceptStudyFootnoteVersion: (uid, footnote) => write('acceptStudyFootnoteVersion:' + footnote),
        getStudyActivityAuditTrail: (uid, activity) =>
          read('activityAudit:' + activity, ${JSON.stringify(ACTIVITY_AUDIT)}),
        getStudyActivitiesAuditTrail: () => read('activitiesAudit', []),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/studyEpochs': `${io}
      export default {
        getStudyVisits: () => read('visits', { items: ${JSON.stringify(VISITS)} }),
        createCollapsibleVisitGroup: (uid, data) => write('createCollapsibleVisitGroup', data),
        deleteCollapsibleVisitGroup: (uid, group) => write('deleteCollapsibleVisitGroup:' + group),
      }`,
    '@/api/units': `${io}
      export default { getBySubset: () => read('units', { items: ${JSON.stringify(TIME_UNITS)} }) }`,
    '@/api/comments': `${io}
      export default { getTopics: () => read('commentTopics', [
        { topic_path: 'studies/${STUDY_UID}/study-activities/StudyActivity_1', threads_active_count: 1 },
      ]).then((resp) => resp.data) }`,
    '@/api/activities': `${io}
      export default { getObject: (type, uid) => read('libraryActivity:' + uid, {}) }`,
    '@/api/footnotes': 'export default {}',
    '@/utils/instances': 'export default {}',
    '@/stores/utils': 'export default {}',
    '@/utils/soaDownloads': `${io}
      export default {
        csvDownload: (layout) => write('download:csv:' + layout),
        excelDownload: (layout) => write('download:excel:' + layout),
        docxDownload: (layout) => write('download:docx:' + layout),
      }`,
    '@/stores/studies-activities': `${io}
      export const useStudyActivitiesStore = () => ({
        fetchStudyActivities: (params) => read('activities:' + JSON.stringify(params.filters ?? null),
          { items: ${JSON.stringify(ACTIVITIES)}, total: 3 }),
      })`,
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
    // The selected study and its schedule preferences as the general store keeps them.
    '@/stores/studies-general': `${io}
      import { reactive } from 'vue'
      let store
      let refused = false
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}' },
        selectedStudyUid: '${STUDY_UID}',
        selectedStudyVersion: null,
        studyId: '${STUDY_ID}',
        soaPreferredTimeUnit: { time_unit_name: 'day' },
        soaPreferences: { show_epochs: true, show_milestones: false, show_all_visits_lab_table: false },
        readSchedulePreference(name) { window.fixture.reads.push('preference:' + name) },
        async getSoaPreferences() {
          if (flags().failOnce && !refused) {
            refused = true
            window.fixture.reads.push('soaPreferences:refused')
            throw new Error('refused')
          }
          window.fixture.reads.push('soaPreferences')
          return [{ time_unit_name: 'day' }, { baseline_as_time_zero: false }]
        },
        setStudyPreferredTimeUnit: (data) => write('setStudyPreferredTimeUnit', data),
        setSoaPreferences: (data) => write('setSoaPreferences', data),
      }))`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
  }
  // The dialogs these panels open are separate screens.
  const STUBS = [
    'components/studies/StudyActivityForm.vue',
    'components/studies/StudyActivityEditForm.vue',
    'components/studies/StudyDraftedActivityEditForm.vue',
    'components/studies/StudyActivityBatchEditForm.vue',
    'components/studies/UpdateActivityRequestForm.vue',
    'components/studies/UpdateActivityForm.vue',
    'components/studies/BatchUpdateActivityForm.vue',
    'components/studies/StudyFootnoteStudiesForm.vue',
    'components/studies/StudyActivityScheduleBatchEditForm.vue',
    'components/studies/StudyComplexityScoreDetails.vue',
    'components/studies/visits/CollapsibleVisitDisplaySelectForm.vue',
    'components/studies/StudyFootnoteEditorForm.vue',
    'components/studies/StudyFootnoteStandardsForm.vue',
    'components/tools/CommentThreadDialog.vue',
  ]
  // The comments dialog (its own screen) stands in with what the list gives it and a button that closes it the way
  // the dialog does.
  const COMMENTS_STUB = `
    import { h } from 'vue'
    export default { name: 'CommentsStub', props: ['title', 'itemType', 'topicPath'], emits: ['close'],
      render() {
        return h('div', { 'data-stub': 'comments' }, [
          h('span', { class: 'stub-title' }, this.title),
          h('span', { class: 'stub-topic' }, this.topicPath),
          h('button', { onClick: () => this.$emit('close') }, 'stub: close comments'),
        ])
      } }`
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-activities-test-'))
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
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'study-activities-fixture',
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
            return id.endsWith('/CommentThreadDialog.vue')
              ? COMMENTS_STUB
              : 'export default { name: "Stub", render: () => null }'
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
        name: 'study-activities-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [panel, , props] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import Panel from '@/components/${panel}.vue'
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
      route: () =>
        page.evaluate(() => window.fixture.router.currentRoute.value.name),
      // No element was made from a value read from the server, and no script it carried ran.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'epoch, vone, day, window, soa, grp, sub, lab, req, pend, fast, win, obj, desc, dup, rev, proc'
            ).length + (window.fixture.ran ?? 0)
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const checkbox = (scope, name) =>
  scope.getByRole('checkbox', { name, exact: true })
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
// The text a reader sees for a piece of markup, as rendered (block elements break lines; spaces collapse).
const shownText = (page, html) =>
  page.evaluate((markup) => {
    const element = document.createElement('div')
    element.innerHTML = markup
    document.body.append(element)
    const text = element.innerText.replace(/\s+/g, ' ').trim()
    element.remove()
    return text
  }, html)
const textOf = (locator) =>
  locator.evaluate((element) => element.innerText.replace(/\s+/g, ' ').trim())
// The cells of one column of the panel's data table, found by its title, as the reader sees them.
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

// The schedule table of the detailed SoA, found by its name.
const soaTable = (page, m) =>
  page.getByRole('table', { name: m.DetailedFlowchart.table_caption })
const soaRow = (page, name) =>
  page.locator('table[aria-label] > tbody > tr').filter({ hasText: name })
async function openActions(page, row, m) {
  await button(row, m._global.actions).click()
}
async function closeMenu(page) {
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}

// The show/hide button's name for each row style, and the English the screen drew before (the old message around
// the English word of the style).
const LEVEL_KEYS = {
  soaGroup: 'toggle_display_soa_group',
  group: 'toggle_display_group',
  subGroup: 'toggle_display_subgroup',
  activity: 'toggle_display_activity',
  activityPlaceholder: 'toggle_display_activity_placeholder',
  activityPlaceholderSubmitted: 'toggle_display_activity_placeholder_submitted',
}
const OLD_TYPES = {
  soaGroup: 'SoA group',
  group: 'Group',
  subGroup: 'Subgroup',
  activity: 'Activity',
  activityPlaceholder: 'ActivityPlaceholder',
  activityPlaceholderSubmitted: 'ActivityPlaceholderSubmitted',
}
const level = (m, style) => m.DetailedFlowchart[LEVEL_KEYS[style]]
const ROWS = [
  ['PINE <soa>', 'soaGroup'],
  ['Laboratory <grp>', 'group'],
  ['Chemistry <sub>', 'subGroup'],
  ['HbA1c <lab>', 'activity'],
  ['Glucose <req>', 'activityPlaceholder'],
  ['Lipids <pend>', 'activityPlaceholderSubmitted'],
]
// The scheduled cells as read: [activity, visit, scheduled].
const CELLS = [
  ['HbA1c <lab>', 'V1 <vone>', true],
  ['HbA1c <lab>', 'V2', false],
  ['HbA1c <lab>', 'V3-V4', true],
  ['Glucose <req>', 'V1 <vone>', false],
  ['Glucose <req>', 'V2', true],
  ['Glucose <req>', 'V3-V4', false],
  ['Lipids <pend>', 'V1 <vone>', true],
]

test('the Study Activities page panels read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['ProtocolFlowchart', 'go_to_split', ['{visit}']],
    ['DetailedFlowchart', 'complexity_score_details', []],
    ['DetailedFlowchart', 'select_visit', ['{visit}']],
    ['DetailedFlowchart', 'expand_row', ['{name}']],
    ['DetailedFlowchart', 'collapse_row', ['{name}']],
    ['DetailedFlowchart', 'select_activity', ['{activity}']],
    ['DetailedFlowchart', 'select_subgroup_activities', ['{subgroup}']],
    ['DetailedFlowchart', 'schedule_cell', ['{activity}', '{visit}']],
    ...Object.values(LEVEL_KEYS).map((key) => ['DetailedFlowchart', key, []]),
    ['DetailedFlowchart', 'shown_in_protocol_soa', []],
    ['DetailedFlowchart', 'hidden_in_protocol_soa', []],
    ['StudyActivityTable', 'status_updated', []],
    ['StudyActivityTable', 'status_reviewed', []],
    ['StudyActivityTable', 'status_commented', []],
    [
      'StudyActivityTable',
      'rejected_activity_info',
      ['{activity}', '{reason}', '{contact}'],
    ],
    ['StudyFootnoteTable', 'unnamed_footnote', []],
    [
      'StudyFootnoteTable',
      'update_version_message',
      ['{oldVersion}', '{newVersion}'],
    ],
    [
      'StudyFootnoteTable',
      'study_footnote_history_title',
      ['{studyFootnoteUid}'],
    ],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const placeholder of placeholders) {
      assert.ok(EN[section][key].includes(placeholder))
      assert.ok(JA[section][key].includes(placeholder))
    }
  }
  // The English the screens showed before stays exactly as it was: each new row is what the code used to build.
  for (const [style, type] of Object.entries(OLD_TYPES))
    assert.equal(
      level(EN, style),
      fill(EN.DetailedFlowchart.toggle_soa_group_display, { type })
    )
  assert.equal(
    fill(EN.StudyFootnoteTable.update_version_message, {
      oldVersion: 'A',
      newVersion: 'B',
    }),
    [
      EN.StudyFootnoteTable.update_version_alert,
      EN.StudyFootnoteTable.old_version,
      'A',
      EN.StudyFootnoteTable.new_version,
      'B',
    ].join('\n')
  )
  assert.equal(EN.StudyFootnoteTable.unnamed_footnote, '(unnamed)')

  await t.test(
    'detailed SoA: named controls, headers and rows as read, row names and the show/hide buttons follow a language change',
    async () => {
      const o = await open('soa')
      const { page } = o
      await expect(soaTable(page, JA)).toBeVisible()
      await expect(soaRow(page, 'PINE <soa>')).toHaveCount(1)
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'complexity',
        'footnotes',
        'soa:detailed',
        'visits',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const layout = page.getByRole('group', {
          name: m.ProtocolFlowchart.layout,
          exact: true,
        })
        await expect(layout.getByRole('button')).toHaveText([
          exactly(m.DetailedFlowchart.detailed),
          exactly(m.DetailedFlowchart.protocol),
        ])
        // The schedule's search field comes before the footnotes table's.
        await expect(
          page.getByLabel(m._global.search, { exact: true }).first()
        ).toBeVisible()
        await expect(
          checkbox(page, m.DetailedFlowchart.expand_all)
        ).not.toBeChecked()
        await expect(
          page.getByText(m.DetailedFlowchart.complexity_score)
        ).toBeVisible()
        await expect(page.locator('b').filter({ hasText: /^7$/ })).toBeVisible()
        for (const name of [
          m.DetailedFlowchart.complexity_score_details,
          m.DetailedFlowchart.bulk_actions,
          m.DataTableExportButton.export,
        ])
          await expect(button(page, name), name).toBeVisible()
        // The schedule's own history button comes before the footnotes table's.
        await expect(
          button(page, m.NNTableTooltips.history).first()
        ).toBeVisible()
        const table = soaTable(page, m)
        await expect(table).toBeVisible()
        // The header rows: the screen's own labels, then epochs, visits, study days and windows as read.
        const headerRows = table.locator('thead > tr')
        await expect(headerRows.nth(0).locator('th')).toHaveText([
          exactly(m.DetailedFlowchart.study_epoch),
          exactly('Screening <epoch>'),
          exactly('Treatment <epoch>'),
          exactly(''),
        ])
        await expect(headerRows.nth(1).locator('th')).toHaveText([
          exactly(m.DetailedFlowchart.visit_short_name),
          exactly('V1 <vone>'),
          exactly('V2'),
          exactly('V3-V4'),
        ])
        await expect(headerRows.nth(2).locator('th')).toHaveText([
          exactly('Study day <day>'),
          '-14',
          '1',
          '8-15',
        ])
        await expect(headerRows.nth(3).locator('th').first()).toHaveText(
          exactly('Visit window (days) <window>')
        )
        // Single visits can be chosen for grouping; the visit group offers its removal.
        for (const visit of ['V1 <vone>', 'V2'])
          await expect(
            checkbox(table, fill(m.DetailedFlowchart.select_visit, { visit }))
          ).not.toBeChecked()
        await expect(
          table.getByRole('button', { name: m.GroupStudyVisits.delete_title })
        ).toHaveCount(1)
        // Collapsed: only the SoA group shows, with its expand and show/hide buttons named by the row as read.
        const expand = button(
          table,
          fill(m.DetailedFlowchart.expand_row, { name: 'PINE <soa>' })
        )
        await expect(expand).toHaveAttribute('aria-expanded', 'false')
        await expect(button(table, level(m, 'soaGroup'))).toHaveAttribute(
          'aria-pressed',
          'true'
        )
        await expect(soaRow(page, 'Laboratory <grp>')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)

      // Expand everything in Japanese; then every row, its selection box and its schedule cells are named.
      await o.setLanguage('ja')
      await checkbox(page, JA.DetailedFlowchart.expand_all).check()
      await expect(soaRow(page, 'Lipids <pend>')).toHaveCount(1)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const table = soaTable(page, m)
        for (const [name] of ROWS.slice(0, 3))
          await expect(
            button(table, fill(m.DetailedFlowchart.collapse_row, { name })),
            name
          ).toHaveAttribute('aria-expanded', 'true')
        for (const [name, style] of ROWS) {
          const row = soaRow(page, name)
          await expect(button(row, level(m, style)), style).toBeVisible()
          await expect(button(row, level(m, style))).toHaveAttribute(
            'aria-pressed',
            style === 'activityPlaceholder' ? 'false' : 'true'
          )
        }
        await expect(
          checkbox(
            table,
            fill(m.DetailedFlowchart.select_subgroup_activities, {
              subgroup: 'Chemistry <sub>',
            })
          )
        ).toBeVisible()
        for (const [activityName] of ROWS.slice(3))
          await expect(
            checkbox(
              table,
              fill(m.DetailedFlowchart.select_activity, {
                activity: activityName,
              })
            )
          ).not.toBeChecked()
        for (const [activityName, visit, scheduled] of CELLS) {
          const box = checkbox(
            table,
            fill(m.DetailedFlowchart.schedule_cell, {
              activity: activityName,
              visit,
            })
          )
          if (scheduled) await expect(box).toBeChecked()
          else await expect(box).not.toBeChecked()
        }
      }
      assert.equal((await o.reads()).length, count)

      // The row actions: worded in the reading language; bulk actions appear once two activities are chosen.
      const lab = soaRow(page, 'HbA1c <lab>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await openActions(page, lab, m)
        await expect(menuItems(page)).toHaveText([
          m.DetailedFlowchart.edit_activity,
          m.DetailedFlowchart.add_activity,
          m.DetailedFlowchart.exchange_activity,
          m.DetailedFlowchart.reorder,
          m.DetailedFlowchart.remove_activity,
        ])
        await closeMenu(page)
      }
      await o.setLanguage('ja')
      for (const activityName of ['HbA1c <lab>', 'Lipids <pend>'])
        await checkbox(
          page,
          fill(JA.DetailedFlowchart.select_activity, { activity: activityName })
        ).check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await openActions(page, lab, m)
        await expect(menuItems(page)).toHaveText([
          m.DetailedFlowchart.edit_activity,
          m.DetailedFlowchart.bulk_edit,
          m.DetailedFlowchart.add_activity,
          m.DetailedFlowchart.exchange_activity,
          m.DetailedFlowchart.reorder,
          m.DetailedFlowchart.remove_activity,
          m.DetailedFlowchart.bulk_remove,
        ])
        await closeMenu(page)
        // The choices stay across the language change.
        await expect(
          checkbox(
            page,
            fill(m.DetailedFlowchart.select_activity, {
              activity: 'Lipids <pend>',
            })
          )
        ).toBeChecked()
      }

      // Removing one activity: the prompt is worded when it opens; declining it removes nothing.
      await o.setLanguage('ja')
      await openActions(page, lab, JA)
      await menuItems(page)
        .filter({ hasText: exactly(JA.DetailedFlowchart.remove_activity) })
        .click()
      const prompt = dialog(page)
      await expect(prompt.locator('.dialogText')).toHaveText(
        exactly(JA.DetailedFlowchart.remove_activity_msg)
      )
      await button(prompt, JA._global.cancel).click()
      await expect(prompt).toBeHidden()

      // Removing the two chosen activities: the count is one message; the request lists the activities as read.
      await o.setLanguage('en')
      await button(page, EN.DetailedFlowchart.bulk_actions).click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly(EN.DetailedFlowchart.bulk_remove) })
        .click()
      const bulk = dialog(page)
      await expect(bulk.locator('.dialogText')).toHaveText(
        exactly(
          fill(EN.DetailedFlowchart.remove_multiple_activities_msg, {
            activities: 2,
          })
        )
      )
      await button(bulk, EN._global.continue).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'studyActivityBatchOperations',
            data: [
              {
                method: 'DELETE',
                content: { study_activity_uid: 'StudyActivity_1' },
              },
              {
                method: 'DELETE',
                content: { study_activity_uid: 'StudyActivity_3' },
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([fill(EN.DetailedFlowchart.remove_success, { activities: 2 })])

      // Typed search text and a chosen visit stay across a language change; nothing is read for it.
      await expect(soaRow(page, 'Lipids <pend>')).toHaveCount(1)
      const before = await o.settled()
      await o.setLanguage('ja')
      await page
        .getByLabel(JA._global.search, { exact: true })
        .first()
        .fill('PI')
      await checkbox(
        page,
        fill(JA.DetailedFlowchart.select_visit, { visit: 'V1 <vone>' })
      ).check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByLabel(m._global.search, { exact: true }).first()
        ).toHaveValue('PI')
        await expect(
          checkbox(
            page,
            fill(m.DetailedFlowchart.select_visit, { visit: 'V1 <vone>' })
          )
        ).toBeChecked()
        await expect(
          checkbox(page, m.DetailedFlowchart.expand_all)
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, before)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'detailed SoA: the history dialog, the reordering mode and the footnote mode follow a language change',
    async () => {
      const o = await open('soa')
      const { page } = o
      await expect(soaTable(page, JA)).toBeVisible()
      await o.settled()

      // History: its title carries the study as read; its columns follow the language.
      await button(page, JA.NNTableTooltips.history).first().click()
      const history = dialog(page)
      await expect(history.locator('.dialog-title')).toHaveText(
        exactly(fill(JA.DetailedFlowchart.history_title, { study: STUDY_UID }))
      )
      await expect(history.getByText('Scheduled <desc>')).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        // The history table draws the author as its own user column.
        for (const title of [
          m.DetailedFlowchart.history_object_type,
          m._global.description,
          m._global.user,
        ])
          await expect(header(history, title), title).toHaveCount(1)
        await expect(history.locator('.dialog-title')).toHaveText(
          exactly(fill(m.DetailedFlowchart.history_title, { study: STUDY_UID }))
        )
      }
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      // Reordering the activities of the subgroup: their show/hide state and schedule are named, read only.
      await checkbox(page, EN.DetailedFlowchart.expand_all).check()
      const lab = soaRow(page, 'HbA1c <lab>')
      await openActions(page, lab, EN)
      await menuItems(page)
        .filter({ hasText: exactly(EN.DetailedFlowchart.reorder) })
        .click()
      const card = page.locator('#bottomCard')
      const reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(card).toContainText(
          m.DetailedFlowchart.reordering_help_msg
        )
        await expect(
          button(card, m.DetailedFlowchart.finish_reordering_btn)
        ).toBeVisible()
        const body = soaTable(page, m).locator('tbody')
        for (const [name, hidden] of [
          ['HbA1c <lab>', false],
          ['Glucose <req>', true],
          ['Lipids <pend>', false],
        ])
          await expect(
            body
              .locator('tr')
              .filter({ hasText: name })
              .getByRole('button', {
                name: hidden
                  ? m.DetailedFlowchart.hidden_in_protocol_soa
                  : m.DetailedFlowchart.shown_in_protocol_soa,
                exact: true,
              })
          ).toBeDisabled()
        // Only the planned activity draws its schedule while reordering (as before); its cells are read only.
        for (const [activityName, visit, scheduled] of CELLS.filter(
          ([name]) => name === 'HbA1c <lab>'
        )) {
          const box = checkbox(
            body,
            fill(m.DetailedFlowchart.schedule_cell, {
              activity: activityName,
              visit,
            })
          )
          await expect(box).toBeDisabled()
          if (scheduled) await expect(box).toBeChecked()
          else await expect(box).not.toBeChecked()
        }
        for (const name of ['Glucose <req>', 'Lipids <pend>'])
          await expect(
            body.locator('tr').filter({ hasText: name }).getByRole('checkbox')
          ).toHaveCount(0)
        // The layout spacer is not offered to assistive technology.
        await expect(body.locator('button[aria-hidden="true"]')).toHaveCount(6)
      }
      assert.equal((await o.reads()).length, reads)
      await button(card, EN.DetailedFlowchart.finish_reordering_btn).click()
      await expect(card).toBeHidden()
      await expect.poll(async () => (await o.reads()).length).toBe(reads + 2)

      // Footnote mode for a new footnote, from the footnotes table's add button.
      await o.setLanguage('ja')
      await button(page, JA.StudyFootnoteForm.add_title).click()
      await expect(card).toBeVisible()
      const now = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(card).toContainText(
          m.StudyFootnoteEditForm.select_to_create_footnote_items.trim()
        )
        await expect(button(card, m._global.cancel)).toBeVisible()
        await expect(button(card, m._global.continue)).toBeVisible()
        await expect(
          soaTable(page, m).getByRole('button', {
            name: m.DetailedFlowchart.add_footnote,
            exact: true,
          })
        ).not.toHaveCount(0)
      }
      // Pointing at the visit group warns, in the reading language, that each visit of the group is linked.
      await o.setLanguage('ja')
      await button(
        soaTable(page, JA).locator('thead tr').nth(1).locator('th').last(),
        JA.DetailedFlowchart.add_footnote
      ).click()
      await expect.poll(o.notices).toEqual([
        {
          msg: JA.DetailedFlowchart.footnote_added_to_visit_group,
          type: 'warning',
        },
      ])
      await button(card, JA._global.cancel).click()
      await expect(card).toBeHidden()
      await o.setLanguage('en')

      // Footnote mode for a footnote already linked: its text is named as read and escaped once.
      const footnotes = dataTable(page)
      await openActions(
        page,
        footnotes.locator('tbody tr').filter({ hasText: 'Fasting' }),
        EN
      )
      await menuItems(page)
        .filter({ hasText: exactly(EN.StudyFootnoteTable.link_unlink) })
        .click()
      await expect(card).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(card.locator('strong')).toHaveText(
          exactly('Fasting <fast> required')
        )
        expect(await textOf(card.locator('.v-card-text div').last())).toBe(
          await shownText(
            page,
            fill(m.StudyFootnoteEditForm.select_footnote_items, {
              footnote: esc('Fasting <fast> required'),
            })
          )
        )
        await expect(
          button(card, m.StudyFootnoteEditForm.save_linking)
        ).toBeVisible()
        // The hidden placeholder is already linked: it offers its removal.
        await expect(
          button(
            soaRow(page, 'Glucose <req>'),
            m.DetailedFlowchart.remove_footnote
          )
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, now)
      await button(card, EN.StudyFootnoteEditForm.save_linking).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'updateStudyFootnote:StudySoAFootnote_1',
            data: {
              referenced_items: [
                {
                  item_uid: 'StudyActivity_2',
                  item_name: 'Glucose <req>',
                  item_type: 'StudyActivity',
                  visible_in_protocol_soa: false,
                },
              ],
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([
          JA.DetailedFlowchart.footnote_added_to_visit_group,
          EN.StudyFootnoteEditForm.update_success,
        ])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'SoA footnotes: columns, warnings and row actions follow a language change; the prompts carry the texts as read',
    async () => {
      const o = await open('soa')
      const { page } = o
      const footnotes = dataTable(page)
      await expect(footnotes.getByText('Window <win>')).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page
            .locator('.page-title')
            .filter({ hasText: exactly(m.StudyFootnoteTable.footnotes) })
        ).toBeVisible()
        for (const title of [
          m._global.order_short,
          m.StudyFootnoteTable.footnote,
          m.StudyFootnoteTable.covered_items,
        ])
          await expect(header(footnotes, title), title).toHaveCount(1)
        assert.deepEqual(await column(page, m.StudyFootnoteTable.footnote), [
          'Fasting <fast> required',
          'Window <win>',
          '[Visit] reminder',
        ])
        assert.deepEqual(
          await column(page, m.StudyFootnoteTable.covered_items),
          [
            'Glucose <req>',
            m.StudyFootnoteTable.not_linked_warning,
            m.StudyFootnoteTable.not_linked_warning,
          ]
        )
        await expect(
          footnotes.getByRole('img', {
            name: m.StudyFootnoteTable.hidden_activity_warning,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(button(page, m.StudyFootnoteForm.add_title)).toBeVisible()
        await openActions(
          page,
          footnotes.locator('tbody tr').filter({ hasText: 'Fasting' }),
          m
        )
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m.StudyFootnoteTable.link_unlink,
          m.StudyFootnoteTable.update_footnote_version,
          m.StudyFootnoteTable.remove,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // A newer version of the text: one message around both versions as read, escaped once, one per line.
      await o.setLanguage('ja')
      await openActions(
        page,
        footnotes.locator('tbody tr').filter({ hasText: 'Fasting' }),
        JA
      )
      await menuItems(page)
        .filter({
          hasText: exactly(JA.StudyFootnoteTable.update_footnote_version),
        })
        .click()
      const version = dialog(page)
      await expect(version.locator('.dialogText')).toHaveText(
        exactly(
          fill(JA.StudyFootnoteTable.update_version_message, {
            oldVersion: 'Fasting <fast> required',
            newVersion: 'Fasting <fast> required overnight',
          }).replace(/\n/g, '')
        )
      )
      await expect(version.locator('.dialogText br')).toHaveCount(4)
      await button(version, JA.StudyFootnoteTable.keep_old_version).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['acceptStudyFootnoteVersion:StudySoAFootnote_1'])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyFootnoteTable.footnote_version_accepted])

      // Removing: the footnote's text as read inside the prompt's emphasis; a footnote without text is unnamed.
      for (const [name, shown] of [
        ['Window', 'Window <win>'],
        ['[Visit]', null],
      ]) {
        for (const [language, m] of [
          ['ja', JA],
          ['en', EN],
        ]) {
          await o.setLanguage(language)
          await openActions(
            page,
            footnotes.locator('tbody tr').filter({ hasText: name }),
            m
          )
          await menuItems(page)
            .filter({ hasText: exactly(m.StudyFootnoteTable.remove) })
            .click()
          const prompt = dialog(page)
          await expect(prompt.locator('.v-card-title')).toHaveText(
            exactly(m.StudyFootnoteTable.remove)
          )
          await expect(prompt.locator('.dialogText strong')).toHaveText(
            exactly(shown ?? m.StudyFootnoteTable.unnamed_footnote)
          )
          expect(
            await textOf(prompt.locator('.dialogText .text-body-large'))
          ).toBe(
            await shownText(
              page,
              fill(m.StudyFootnoteTable.confirm_delete, {
                footnote: shown
                  ? esc(shown)
                  : m.StudyFootnoteTable.unnamed_footnote,
              })
            )
          )
          await button(prompt, m.StudyFootnoteTable.keep).click()
          await expect(prompt).toBeHidden()
        }
      }

      // A footnote's history: its title carries the uid as read and follows the language; a switch reads nothing.
      await o.setLanguage('ja')
      await openActions(
        page,
        footnotes.locator('tbody tr').filter({ hasText: 'Fasting' }),
        JA
      )
      await menuItems(page)
        .filter({ hasText: exactly(JA._global.history) })
        .click()
      const history = dialog(page)
      const historyTitle = (m) =>
        exactly(
          fill(m.StudyFootnoteTable.study_footnote_history_title, {
            studyFootnoteUid: 'StudySoAFootnote_1',
          })
        )
      await expect(history.locator('.dialog-title')).toHaveText(
        historyTitle(JA)
      )
      const historyReads = await o.reads()
      assert.equal(
        historyReads.filter((name) => name === 'footnoteAudit').length,
        1
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          historyTitle(m)
        )
        await expect(
          header(history, m.StudyFootnoteTable.footnote),
          m.StudyFootnoteTable.footnote
        ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, historyReads.length)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      assert.deepEqual(
        (await o.writes()).map((w) => w.name),
        ['acceptStudyFootnoteVersion:StudySoAFootnote_1']
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'empty SoA: the empty state and its two ways forward follow a language change',
    async () => {
      const o = await open('soaEmpty')
      const { page } = o
      await expect(
        page.getByText(JA.DetailedFlowchart.empty_soa_title_1, { exact: true })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByText(m.DetailedFlowchart.empty_soa_title_1, { exact: true })
        ).toBeVisible()
        await expect(
          page.getByText(m.DetailedFlowchart.empty_soa_text_1, { exact: true })
        ).toBeVisible()
        await expect(button(page, m.DetailedFlowchart.add_visit)).toBeVisible()
        await expect(
          button(page, m.DetailedFlowchart.add_study_activity)
        ).toBeVisible()
        await expect(
          page.getByRole('img', { name: 'StudyBuilder' })
        ).toBeVisible()
        // The layout choice waits for a schedule.
        await expect(button(page, m.DetailedFlowchart.protocol)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, count)
      await button(page, EN.DetailedFlowchart.add_visit).click()
      await expect.poll(() => o.route()).toBe('StudyStructure')
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'protocol SoA: switches, the named export and the split visits follow a language change; the server table is drawn as read',
    async () => {
      const o = await open('protocol')
      const { page } = o
      await expect(page.getByText('HbA1c <lab>', { exact: true })).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'preference:soaPreferences',
        'soaHtml:protocol',
        'splits',
        'units',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const label of [
          m.ProtocolFlowchart.show_split_menu,
          m.ProtocolFlowchart.show_epochs,
          m.ProtocolFlowchart.show_milestones,
        ])
          await expect(checkbox(page, label), label).toBeVisible()
        await expect(
          checkbox(page, m.ProtocolFlowchart.show_split_menu)
        ).toBeChecked()
        await expect(
          checkbox(page, m.ProtocolFlowchart.show_epochs)
        ).toBeChecked()
        await expect(button(page, m.DataTableExportButton.export)).toBeVisible()
        await expect(
          page.getByText(m.ProtocolFlowchart.split_info_1, { exact: true })
        ).toBeVisible()
        await expect(
          page.getByText(m.ProtocolFlowchart.split_info_2, { exact: true })
        ).toBeVisible()
        const split = page.getByRole('group', {
          name: m.ProtocolFlowchart.show_split_menu,
          exact: true,
        })
        // The visits after the first, named as read; the split one offers a way to its table.
        await expect(button(split, 'V1 <vone>')).toBeVisible()
        await expect(button(split, 'V2')).toBeVisible()
        await expect(
          button(split, fill(m.ProtocolFlowchart.go_to_split, { visit: 'V2' }))
        ).toHaveText(exactly(m._global.go_to))
        await expect(page.locator('#protocolFlowchart th')).toHaveText(
          exactly('Procedure <proc>')
        )
      }
      assert.equal((await o.reads()).length, count)

      // The export menu offers the file formats by their names.
      await button(page, EN.DataTableExportButton.export).click()
      await expect(menuItems(page)).toHaveText(['CSV', 'EXCEL', 'DOCX'])
      await menuItems(page)
        .filter({ hasText: exactly('DOCX') })
        .click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['download:docx:protocol'])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study activities list: columns, status tabs, named buttons and row actions follow a language change; prompts carry the values as read',
    async () => {
      const o = await open('activities')
      const { page } = o
      await expect(dataTable(page).getByText('Lipids <pend>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'activities:null',
        'commentTopics',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of [
          m._global.library,
          m.StudyActivity.flowchart_group,
          m.StudyActivity.activity_group,
          m.StudyActivity.activity_sub_group,
          m.StudyActivity.activity,
          m.StudyActivity.data_collection,
          m._global.modified,
          m._global.modified_by,
        ])
          await expect(header(dataTable(page), title), title).toHaveCount(1)
        assert.deepEqual(await column(page, m.StudyActivity.activity), [
          'HbA1c <lab>',
          'Glucose <req>',
          'Lipids <pend>',
        ])
        assert.deepEqual(await column(page, m.StudyActivity.data_collection), [
          m._global.yes,
          m._global.no,
          m._global.yes,
        ])
        for (const name of [
          m._global.all,
          m.StudyActivityTable.status_updated,
          m.StudyActivityTable.status_reviewed,
          m.StudyActivityTable.status_commented,
          m.StudyActivityTable.review_activities,
          m.StudyActivityForm.add_title,
          m.Comments.active_comments,
        ])
          await expect(button(page, name), name).toBeVisible()
        await openActions(
          page,
          dataTable(page).locator('tbody tr').filter({ hasText: 'HbA1c' }),
          m
        )
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m.DetailedFlowchart.exchange_activity,
          m.StudyActivityTable.remove_activity,
          m._global.history,
          m._global.comments,
        ])
        await closeMenu(page)
        await openActions(
          page,
          dataTable(page).locator('tbody tr').filter({ hasText: 'Lipids' }),
          m
        )
        await expect(menuItems(page)).toHaveText([
          m.StudyActivityTable.update_activity_version,
          m._global.edit,
          m.DetailedFlowchart.exchange_activity,
          m.StudyActivityTable.remove_activity,
          m._global.history,
          m._global.comments,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // A status tab chosen in Japanese stays chosen in English; the filter it reads is the same code.
      await o.setLanguage('ja')
      await button(page, JA.StudyActivityTable.status_reviewed).click()
      await expect
        .poll(o.reads)
        .toContain('activities:{"keep_old_version":{"v":[true]}}')
      const chosen = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          button(page, m.StudyActivityTable.status_reviewed)
        ).toHaveClass(/v-btn--active/)
      }
      assert.equal((await o.reads()).length, chosen)
      await button(page, EN._global.all).click()
      await expect(dataTable(page).getByText('Glucose <req>')).toBeVisible()

      // A rejected request: one message around the activity, the reason and the contact as read, escaped once.
      const values = {
        activity: esc('Glucose <req> v2'),
        reason: esc('Duplicate <dup>'),
        contact: esc('PINE.REVIEWER <REV>'),
      }
      // The English reads as the four parts the screen joined before.
      assert.equal(
        await shownText(
          page,
          fill(EN.StudyActivityTable.rejected_activity_info, values)
        ),
        await shownText(
          page,
          `${EN.StudyActivityTable.rejected_activity_info_part_1}
    <p style="color:orange;"><b>${values.activity}</b></p> ${EN.StudyActivityTable.rejected_activity_info_part_2}
    <p style="color:orange;"><b>${values.reason}.</b></p>${EN.StudyActivityTable.rejected_activity_info_part_3}
    <b style="color:orange;">${values.contact}</b>${EN.StudyActivityTable.rejected_activity_info_part_4}`
        )
      )
      for (const [language, m] of [
        ['en', EN],
        ['ja', JA],
      ]) {
        await o.setLanguage(language)
        const row = dataTable(page)
          .locator('tbody tr')
          .filter({ hasText: 'Glucose' })
        await openActions(page, row, m)
        await expect(menuItems(page)).toHaveText([
          m.StudyActivityTable.remove_and_info,
          m.DetailedFlowchart.exchange_activity,
          m.StudyActivityTable.remove_activity,
          m._global.history,
          m._global.comments,
        ])
        await menuItems(page)
          .filter({ hasText: exactly(m.StudyActivityTable.remove_and_info) })
          .click()
        const info = dialog(page)
        expect(await textOf(info.locator('.dialogText .text-body-large'))).toBe(
          await shownText(
            page,
            fill(m.StudyActivityTable.rejected_activity_info, values)
          )
        )
        await expect(info.locator('.dialogText b')).toHaveText([
          'Glucose <req> v2',
          language === 'en' ? 'Duplicate <dup>.' : 'Duplicate <dup>',
          'PINE.REVIEWER <REV>',
        ])
        if (language === 'en') {
          await button(info, EN._global.cancel).click()
          await expect(info).toBeHidden()
        } else {
          await button(info, JA._global.accept).click()
        }
      }
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['deleteStudyActivity:StudyActivity_2'])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityTable.delete_success])

      // Removing a planned activity: its name as read in the prompt; declining it removes nothing.
      await openActions(
        page,
        dataTable(page).locator('tbody tr').filter({ hasText: 'HbA1c' }),
        JA
      )
      await menuItems(page)
        .filter({ hasText: exactly(JA.StudyActivityTable.remove_activity) })
        .click()
      const prompt = dialog(page)
      await expect(prompt.locator('.dialogText')).toHaveText(
        exactly(
          fill(JA.StudyActivityTable.confirm_delete, {
            activity: 'HbA1c <lab>',
          })
        )
      )
      await button(prompt, JA._global.cancel).click()
      await expect(prompt).toBeHidden()

      // The activity's history: its title carries the uid as read; its columns follow the language.
      await openActions(
        page,
        dataTable(page).locator('tbody tr').filter({ hasText: 'HbA1c' }),
        JA
      )
      await menuItems(page)
        .filter({ hasText: exactly(JA._global.history) })
        .click()
      const history = dialog(page)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          exactly(
            fill(m.StudyActivityTable.study_activity_history_title, {
              studyActivityUid: 'StudyActivity_1',
            })
          )
        )
        await expect(
          header(history, m.StudyActivity.activity),
          m.StudyActivity.activity
        ).toHaveCount(1)
      }
      assert.deepEqual(
        (await o.writes()).map((w) => w.name),
        ['deleteStudyActivity:StudyActivity_2']
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study activities list: the comments dialog opens with the activity as read and nothing fails while it closes',
    async () => {
      const o = await open('activities')
      const { page } = o
      await expect(dataTable(page).getByText('Lipids <pend>')).toBeVisible()
      await o.settled()
      const comments = page.locator('[data-stub="comments"]')
      // From the comment mark of the activity, then from its row actions.
      for (const opening of ['mark', 'menu']) {
        if (opening === 'mark') {
          await button(page, JA.Comments.active_comments).click()
        } else {
          await openActions(
            page,
            dataTable(page).locator('tbody tr').filter({ hasText: 'HbA1c' }),
            JA
          )
          await menuItems(page)
            .filter({ hasText: exactly(JA._global.comments) })
            .click()
        }
        await expect(comments.locator('.stub-title')).toHaveText('HbA1c <lab>')
        await expect(comments.locator('.stub-topic')).toHaveText(
          `studies/${STUDY_UID}/study-activities/StudyActivity_1`
        )
        await comments.getByRole('button').click()
        await expect(comments).toHaveCount(0)
        await page.waitForTimeout(300)
      }
      // Each close reads the commented activities again.
      assert.equal(
        (await o.reads()).filter((name) => name === 'commentTopics').length,
        3
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'SoA settings: the named time unit choice keeps its value across a language change and saves codes as read',
    async () => {
      const o = await open('settings')
      const { page } = o
      const units = page.getByRole('radiogroup', {
        name: JA.ProtocolFlowchart.time_unit,
        exact: true,
      })
      await expect(
        units.getByRole('radio', { name: JA.ProtocolFlowchart.day })
      ).toBeChecked()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), ['soaPreferences', 'units'])
      await units
        .getByRole('radio', { name: JA.ProtocolFlowchart.week })
        .check()
      await checkbox(page, JA.ProtocolFlowchart.baseline_as_time_zero).check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          page.getByText(m.ProtocolFlowchart.soa_settings, { exact: true })
        ).toBeVisible()
        const group = page.getByRole('radiogroup', {
          name: m.ProtocolFlowchart.time_unit,
          exact: true,
        })
        await expect(
          group.getByRole('radio', { name: m.ProtocolFlowchart.week })
        ).toBeChecked()
        await expect(
          group.getByRole('radio', { name: m.ProtocolFlowchart.day })
        ).not.toBeChecked()
        await expect(
          checkbox(page, m.ProtocolFlowchart.baseline_as_time_zero)
        ).toBeChecked()
        await expect(
          page.getByText(m.ProtocolFlowchart.soa_settings_message, {
            exact: true,
          })
        ).toBeVisible()
        await expect(button(page, m._global.cancel)).toBeVisible()
        await expect(button(page, m._global.save)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])
      await button(page, EN._global.save).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'setStudyPreferredTimeUnit',
            data: { timeUnitUid: 'UnitDefinition_week', protocolSoa: true },
          },
          { name: 'setSoaPreferences', data: { baseline_as_time_zero: true } },
        ])
      await expect.poll(() => o.closed()).toBe(1)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'SoA settings: a refused read says so in the reading language and offers a retry',
    async () => {
      const o = await open('settingsFailing')
      const { page } = o
      // The warning holds the message and its retry button.
      const warning = (m) =>
        page
          .locator('.v-alert')
          .filter({ hasText: m.Workspace.settings_unavailable })
      await expect(warning(JA)).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(warning(m)).toBeVisible()
        await expect(button(warning(m), m._global.retry)).toBeVisible()
        await expect(button(page, m._global.save)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, count)
      await button(page, EN._global.retry).click()
      await expect(warning(EN)).toHaveCount(0)
      await expect(
        page
          .getByRole('radiogroup', {
            name: EN.ProtocolFlowchart.time_unit,
            exact: true,
          })
          .getByRole('radio', { name: EN.ProtocolFlowchart.day })
      ).toBeChecked()
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
    }
  )
})

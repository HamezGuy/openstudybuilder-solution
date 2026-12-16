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

// PLAN-42: the panels of the Study page (core attributes, study status, study subparts, protocol versions), the
// forms they open (release, lock and unlock a study; add and edit a study subpart) and the protocol source records
// drawn above the Study and Study Activities pages. Rendered from the shipped English and Japanese catalogs with a
// synthetic PS-PINE-204 study and typed doubles of the study and terminology APIs. Values read from the server are
// drawn exactly as read and escaped once; a language change rewords what is on screen from what was already read:
// no new read, nothing sent, and typed text, choices, open sections and focus stay.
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
const identification = (extra = {}) => ({
  clinical_programme_name: 'PINE <programme>',
  project_number: 'PRJ-204',
  project_name: 'Pine <project>',
  study_id: STUDY_ID,
  study_number: '204',
  study_acronym: 'PINE <acr>',
  description: null,
  ...extra,
})
const STUDY = {
  uid: STUDY_UID,
  study_parent_part: null,
  possible_actions: ['edit', 'delete'],
  current_metadata: {
    identification_metadata: identification(),
    version_metadata: { study_status: 'DRAFT', version_number: null },
  },
}
const LOCKED = {
  ...STUDY,
  current_metadata: {
    ...STUDY.current_metadata,
    version_metadata: { study_status: 'LOCKED', version_number: '2' },
  },
}
// A subpart study: its own subparts table explains that subparts do not nest.
const NESTED = {
  ...STUDY,
  uid: 'Study_PINE_204a',
  study_parent_part: { uid: 'Study_PINE_100', study_id: 'PS-PINE-100' },
  current_metadata: {
    ...STUDY.current_metadata,
    identification_metadata: identification({
      study_id: 'PS-PINE-204A',
      study_number: '204A',
    }),
  },
}
// The study's versions as the snapshot history lists them, newest first.
const SNAPSHOT = {
  reason_for_unlock_name: null,
  other_reason_for_unlocking: null,
  reason_for_lock_name: null,
  other_reason_for_locking_releasing: null,
  description: null,
  protocol_header_major_version: null,
  protocol_header_minor_version: null,
  original_metadata_version: null,
  modified_date: '2026-11-20T10:00:00Z',
  modified_by: AUTHOR,
}
const SNAPSHOTS = [
  { ...SNAPSHOT, study_status: ['DRAFT'], metadata_version: null },
  {
    ...SNAPSHOT,
    study_status: ['RELEASED'],
    metadata_version: '2',
    reason_for_unlock_name: 'Protocol <amendment>',
    other_reason_for_unlocking: 'Site <request>',
    reason_for_lock_name: 'Other',
    other_reason_for_locking_releasing: 'Interim <analysis>',
    description: 'Second <release>',
    protocol_header_major_version: 1,
    protocol_header_minor_version: 1,
    original_metadata_version: '2',
  },
  {
    ...SNAPSHOT,
    study_status: ['LOCKED', 'RELEASED'],
    metadata_version: '1',
    reason_for_lock_name: 'Final protocol <FP>',
    description: 'First <lock>',
    protocol_header_major_version: 1,
    protocol_header_minor_version: 0,
    original_metadata_version: '1',
  },
]
const LOCKED_SNAPSHOTS = [
  { ...SNAPSHOTS[1], study_status: ['LOCKED'], metadata_version: '2' },
  SNAPSHOTS[2],
]
// The reasons the release, lock and unlock forms offer, as the terminology lists them.
const LOCK_REASONS = [
  {
    term_uid: 'C_PINE_FP',
    submission_value: 'FINAL_PROTOCOL',
    sponsor_preferred_name: 'Final protocol <FP>',
  },
  {
    term_uid: 'C_PINE_OTHER',
    submission_value: 'OTHER',
    sponsor_preferred_name: 'Other <reason>',
  },
]
const UNLOCK_REASONS = [
  {
    term_uid: 'C_PINE_AMEND',
    submission_value: 'AMENDMENT',
    sponsor_preferred_name: 'Protocol amendment <PA>',
  },
]
const subpart = (letter, acronym, extra = {}) => ({
  uid: `Study_PINE_204${letter}`,
  id: `PS-PINE-204${letter}`,
  acronym: 'PINE <acr>',
  subpart_id: letter,
  subpart_acronym: acronym,
  description: `Part <${letter.toUpperCase()}> of PINE`,
  version_start_date: '2026-11-02T10:00:00Z',
  version_author: AUTHOR,
  main_id: STUDY_ID,
  ...extra,
})
// The studies list: two subparts of PS-PINE-204 (the second with an acronym that breaks the rule) and a study of
// another project, which the table leaves out.
const STUDIES = [
  subpart('a', 'PINEA'),
  subpart('b', 'pine-b<2>'),
  subpart('x', 'OTHERX', { main_id: 'PS-OAK-101' }),
]
const SUBPART_AUDIT = [
  {
    subpart_uid: 'Study_PINE_204a',
    study_acronym: 'PINE <acr>',
    subpart_id: 'a',
    author_username: AUTHOR,
    start_date: '2026-11-02T10:00:00Z',
    change_type: 'Create',
  },
]
// The protocol source records of the study, two pages, as the working source projection lists them.
const SCHEDULE_PAGES = {
  0: {
    status: 'bound',
    generation: 'g1',
    digest: 'd1',
    total: 27,
    rowsWithWarnings: 2,
    retained: 1,
    withdrawn: 1,
    missing: 3,
    nextOffset: 25,
    items: [
      {
        unitId: 'U1',
        kind: 'STUDY_ACTIVITY_SCHEDULE',
        sourceStatus: 'observed',
        visitId: 'V1',
        fields: { visitLabel: 'Visit <one>' },
        activity: 'HbA1c <lab>',
        warnings: ['SOURCE_REVIEW_REQUIRED', 'PINE_NEW_CODE:a+b'],
        exactQuote: 'Draw <lab>blood</lab> at visit 1',
      },
      {
        unitId: 'U2',
        kind: 'STUDY_VISIT',
        sourceStatus: 'retained',
        label: 'Visit <two>',
        fields: {},
        warnings: [],
      },
      {
        unitId: 'U3',
        kind: 'STUDY_ACTIVITY_SCHEDULE',
        sourceStatus: 'withdrawn',
        visitId: 'V3',
        activityId: 'A3',
        fields: {},
        warnings: ['DEPENDENCY_UNRESOLVED:visit:V3'],
      },
    ],
  },
  25: {
    status: 'bound',
    generation: 'g1',
    digest: 'd1',
    total: 27,
    rowsWithWarnings: 2,
    retained: 1,
    withdrawn: 1,
    missing: 3,
    nextOffset: null,
    items: [
      {
        unitId: 'U26',
        kind: 'STUDY_VISIT',
        sourceStatus: 'retained',
        label: 'Visit <twenty-six>',
        fields: {},
        warnings: [],
      },
    ],
  },
}
const PLACEMENTS = {
  generation: 'g1',
  digest: 'd1',
  items: [
    {
      assignmentUnitId: 'U1',
      visit: {
        state: 'linked',
        candidates: [
          {
            unitId: 'SV1',
            label: 'Visit <one>',
            citation: { sourceLocator: 'p. 12 <tbl>' },
            epoch: {
              state: 'ambiguous',
              candidates: [{ label: 'Screening <epoch>' }, { epochId: 'E2' }],
            },
            prerequisiteStates: { window: 'unresolved' },
          },
        ],
      },
      activity: { state: 'missing', candidates: [] },
    },
  ],
}
const RECORDS_PAGE = {
  status: 'bound',
  generation: 'g7',
  digest: 'd7',
  total: 2,
  rowsWithWarnings: 0,
  retained: 0,
  withdrawn: 0,
  missing: 0,
  nextOffset: null,
  items: [
    {
      unitId: 'R1',
      kind: 'sourceReview',
      sourceStatus: 'withdrawn',
      label: 'Reading <R1>',
      fields: {
        sourceText: 'Reported <wording>',
        sourceReview: { originalPassage: { text: 'Original <passage>' } },
      },
      warnings: ['SOURCE_QUOTATION_MISMATCH'],
    },
    {
      unitId: 'R2',
      kind: 'STUDY_ARM',
      sourceStatus: 'observed',
      label: 'Arm <A>',
      fields: {},
      warnings: [],
      exactQuote: 'Two <arms>',
    },
  ],
}
const AWAITING_PAGE = {
  status: 'awaiting-source',
  generation: 'g0',
  digest: 'd0',
  total: 0,
  items: [],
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
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/studies', name: 'SelectOrAddStudy', component: page },
    ] })
    window.fixture.router = router
    const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, props) {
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
  // Page name: [panel, flags, props]. locked: the study's latest version is locked to a final protocol. nested: the
  // selected study is itself a subpart. failOnce: the first read of the source records is refused. awaiting: the
  // study is linked but its source has not delivered records yet.
  const schedule = { studyUid: STUDY_UID, scheduleOnly: true }
  const pages = {
    core: ['StudyIdentificationSummary', {}],
    status: ['StudyStatusTable', {}],
    locked: ['StudyStatusTable', { locked: true }],
    subparts: ['StudySubpartsTable', {}],
    nested: ['StudySubpartsTable', { nested: true }],
    versions: ['ProtocolVersionsTable', {}],
    schedule: ['WorkingSourceProjection', {}, schedule],
    scheduleFailing: ['WorkingSourceProjection', { failOnce: true }, schedule],
    records: ['WorkingSourceProjection', {}, { studyUid: STUDY_UID }],
    awaiting: [
      'WorkingSourceProjection',
      { awaiting: true },
      { studyUid: STUDY_UID },
    ],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data) })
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
    '@/plugins/notificationHub': `
      export const notificationHub = {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      }`,
    '@/api/study': `${io}
      let refused = false
      const SUBPART = (uid) => ({ uid, study_parent_part: { uid: '${STUDY_UID}' }, current_metadata: {
        identification_metadata: { study_number: '204', study_acronym: 'PINE <acr>', study_subpart_acronym: 'PINEA',
          description: 'Part <A> of PINE', registry_identifiers: {} },
        study_description: { study_title: 'PINE <ttl>' } } })
      export default {
        getStudy: (uid, ignoreErrors, version) => uid === '${STUDY_UID}'
          ? read('study:' + uid + (version ? ':' + version : ''), ${JSON.stringify(STUDY)})
          : read('study:' + uid, SUBPART(uid)),
        deleteStudy: (uid) => write('deleteStudy:' + uid),
        getStudySnapshotHistory: (uid, params) =>
          read('snapshots:' + (params.only_latest_major_protocol_version ? 'major' : 'all'), {
            items: flags().locked ? ${JSON.stringify(LOCKED_SNAPSHOTS)} : ${JSON.stringify(SNAPSHOTS)},
            total: flags().locked ? 2 : 3 }),
        getLatestProtocolVersion: () => read('latestProtocolVersion', {
          has_final_protocol_locked_version: Boolean(flags().locked), protocol_header_version: '1.1' }),
        releaseStudy: (uid, data) => write('releaseStudy:' + uid, data),
        lockStudy: (uid, data) => write('lockStudy:' + uid, data, ${JSON.stringify(LOCKED)}),
        unlockStudy: (uid, data) => write('unlockStudy:' + uid, data, ${JSON.stringify(STUDY)}),
        getAllList: () => read('studies', ${JSON.stringify(STUDIES)}),
        getStudyAuditTrail: (uid, params) => read('audit:' + uid + (params.is_subpart ? ':subpart' : ''),
          { items: ${JSON.stringify(SUBPART_AUDIT)}, total: 1 }),
        updateStudy: (uid, data) => write('updateStudy:' + uid, data),
        reorderStudySubpart: (uid, data) => write('reorderStudySubpart:' + uid, data),
        get: () => read('availableStudies', { items: [], total: 0 }),
        getAll: () => read('allStudies', { items: [] }),
        getStudyFieldsAuditTrail: (uid, section) => read('fieldsAudit:' + section, []),
        getWorkingSourceProjection: (uid, scheduleOnly, params) => {
          const name = 'source:' + (scheduleOnly ? 'schedule' : 'records') + ':' + params.offset +
            (params.generation ? ':' + params.generation : '')
          if (flags().failOnce && !refused) {
            refused = true
            window.fixture.reads.push(name + ':refused')
            return Promise.reject(Object.assign(new Error('refused'), { response: { status: 503 } }))
          }
          if (flags().awaiting) return read(name, ${JSON.stringify(AWAITING_PAGE)})
          if (!scheduleOnly) return read(name, ${JSON.stringify(RECORDS_PAGE)})
          return read(name, ${JSON.stringify(SCHEDULE_PAGES)}[params.offset])
        },
        getWorkingSchedulePlacements: (uid, generation, units) =>
          read('placements:' + generation + ':' + units.join(','), ${JSON.stringify(PLACEMENTS)}),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name, { items: name === 'reasonForUnlock'
          ? ${JSON.stringify(UNLOCK_REASONS)} : ${JSON.stringify(LOCK_REASONS)} }),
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
    // The selected study as the general store keeps it; selecting and unselecting are recorded.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      const studies = { study: ${JSON.stringify(STUDY)}, locked: ${JSON.stringify(LOCKED)},
        nested: ${JSON.stringify(NESTED)} }
      let store
      const meta = (state) => state.selectedStudy?.current_metadata
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: JSON.parse(JSON.stringify(window.fixture.flags.locked ? studies.locked
          : window.fixture.flags.nested ? studies.nested : studies.study)),
        selectedStudyVersion: window.fixture.flags.locked ? '2' : null,
        get studyId() { return meta(this)?.identification_metadata.study_id ?? null },
        get studyAcronym() { return meta(this)?.identification_metadata.study_acronym ?? null },
        get studyStatus() { return meta(this)?.version_metadata?.study_status ?? null },
        get studyVersion() { return meta(this)?.version_metadata?.version_number ?? null },
        get projectNumber() { return meta(this)?.identification_metadata.project_number ?? null },
        get projectName() { return meta(this)?.identification_metadata.project_name ?? null },
        async selectStudy(study) {
          window.fixture.writes.push({ name: 'selectStudy', data: study.current_metadata.version_metadata })
          this.selectedStudy = study
          this.selectedStudyVersion = study.current_metadata.version_metadata?.version_number ?? null
        },
        unselectStudy() { window.fixture.writes.push({ name: 'unselectStudy', data: null }) },
      }))`,
    '@/stores/studies-manage': `${io}
      export const useStudiesManageStore = () => ({ addStudy: (data) => write('createStudy', data) })`,
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
  }
  // The study edit form the core attributes panel opens is checked with the study list's forms.
  const STUBS = ['components/studies/StudyForm.vue']
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-status-test-'))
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
        name: 'study-status-fixture',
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
        name: 'study-status-pages',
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
      focused: () => page.evaluate(() => document.activeElement?.value),
      route: () =>
        page.evaluate(() => window.fixture.router.currentRoute.value.name),
      // No element was made from a value read from the server.
      injected: () =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              'programme, project, acr, amendment, request, analysis, release, lock, fp, reason, pa, v3, ' +
                'one, two, twenty-six, lab, tbl, epoch, r1, wording, passage, arms, ttl'
            ).length
        ),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const dialog = (page) =>
  page.locator('.v-overlay--active[role="dialog"]').last()
const table = (page) => page.locator('[data-cy="data-table"]').first()
// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
// The cells of one column of the panel's table, found by its title, as the reader sees them.
const column = (page, title) =>
  page.evaluate((wanted) => {
    const grid = document.querySelector('[data-cy="data-table"]')
    const titles = [...grid.querySelectorAll('thead th')].map((th) =>
      th.innerText.trim()
    )
    const index = titles.indexOf(wanted)
    if (index < 0) return null
    return [
      ...grid.querySelectorAll('tbody.v-data-table__tbody > tr, tbody > tr'),
    ]
      .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
      .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
  }, title)
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
const hasJapanese = (text) => /[぀-ヿ一-鿿]/.test(text)
const messages = (scope) => scope.locator('.v-messages__message')
// Opens a select by its field (the field's inner layer takes the click) and picks a choice by its text as read.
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

// The row actions: the menu buttons are named, and a menu lists its actions in the interface language.
async function expectActions(page, m, count, labels) {
  const buttons = page.getByRole('button', {
    name: m._global.actions,
    exact: true,
  })
  await expect(buttons).toHaveCount(count)
  await buttons.first().click()
  await expect(menuItems(page)).toHaveText(labels)
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}

const CORE_ROWS = (m) => [
  [m.Study.clinical_programme, 'PINE <programme>'],
  [m.Study.project_number, 'PRJ-204'],
  [m.Study.project_name, 'Pine <project>'],
  [m.Study.study_id, STUDY_ID],
  [m.Study.study_number, '204'],
  [m.Study.study_acronym, 'PINE <acr>'],
]
const coreRows = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#app .v-data-table tbody tr')].map((tr) =>
      [...tr.cells].map((td) => td.innerText.trim())
    )
  )
const STATUS_COLUMNS = (m) => [
  m.Study.status,
  m.Study.reason_for_unlock,
  m.Study.other_reason_for_unlock,
  m.Study.reason_for_release_or_lock,
  m._global.change_description,
  m.Study.protocol_version,
  m.Study.meta_version,
  m._global.modified,
  m._global.modified_by,
]
const VERSION_COLUMNS = (m) => [
  m.Study.status,
  m.Study.reason_for_unlock,
  m.Study.other_reason_for_unlock,
  m.Study.reason_for_release_or_lock,
  m.Study.other_reason_for_locking_releasing,
  m._global.change_description,
  m.Study.protocol_version,
  m.Study.latest_metadata_version,
  m.Study.original_metadata_version,
]
const SUBPART_COLUMNS = (m) => [
  m.StudySubparts.study_id,
  m.StudySubparts.study_acronym,
  m.StudySubparts.subpart_id,
  m.StudySubparts.subpart_acronym,
  m._global.description,
  m._global.modified,
  m._global.modified_by,
]
// The study being changed, as the status forms show it above their fields.
const FORM_COLUMNS = (m) => [
  m.Study.status,
  m.Study.clinical_programme,
  m.Study.project_number,
  m.Study.project_name,
  m.Study.study_number,
  m.Study.acronym,
]

test('the Study page panels, their forms and the protocol source records read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['StudyStatusTable', 'reason_with_other', ['{reason}', '{other}']],
    ['StudyStatusForm', 'change_description_optional', []],
    ['StudyStatusForm', 'other_reason_optional', []],
    ['StudyStatusForm', 'protocol_header_version_required', []],
    ['StudyStatusForm', 'protocol_header_version_optional', []],
    ['StudyStatusForm', 'major_version', []],
    ['StudyStatusForm', 'minor_version', []],
    ['WorkingSourceSchedule', 'summary', ['{title}', '{total}']],
    [
      'WorkingSourceSchedule',
      'summary_with_warnings',
      ['{title}', '{total}', '{warnings}'],
    ],
    [
      'WorkingSourceSchedule',
      'range_of_total',
      ['{first}', '{last}', '{total}'],
    ],
    ['WorkingSourceSchedule', 'link_line', ['{role}', '{state}']],
    ['WorkingSourceSchedule', 'epoch_candidates', ['{epochs}', '{state}']],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const placeholder of placeholders) {
      assert.ok(EN[section][key].includes(placeholder))
      assert.ok(JA[section][key].includes(placeholder))
    }
  }
  // The English the screens showed before stays exactly as it was: each new row is what the code used to join.
  assert.equal(
    EN.StudyStatusForm.change_description_optional,
    EN._global.change_description + EN._global.optional
  )
  assert.equal(
    EN.StudyStatusForm.other_reason_optional,
    EN.StudyStatusForm.other_reason + EN._global.optional
  )
  assert.equal(
    EN.StudyStatusForm.protocol_header_version_required,
    EN.Study.protocol_header_version + EN._global.required
  )
  assert.equal(
    EN.StudyStatusForm.protocol_header_version_optional,
    EN.Study.protocol_header_version + EN._global.optional
  )
  assert.equal(
    fill(EN.StudyStatusTable.reason_with_other, {
      reason: 'Other',
      other: 'X',
    }),
    'Other : X'
  )
  assert.equal(
    fill(EN.WorkingSourceSchedule.summary_with_warnings, {
      title: EN.WorkingSourceSchedule.title,
      total: 27,
      warnings: fill(EN.WorkingSourceSchedule.warning_count, { count: 2 }),
    }),
    'Protocol source schedule · 27 · 2 rows with warnings'
  )
  assert.equal(
    fill(EN.WorkingSourceSchedule.range_of_total, {
      first: 1,
      last: 25,
      total: 40,
    }),
    '1–25 / 40'
  )
  assert.equal(
    fill(EN.WorkingSourceSchedule.epoch_candidates, {
      epochs: 'E1 / E2',
      state: 'S',
    }),
    `${EN.WorkingSourceSchedule.epoch}: E1 / E2 (S)`
  )

  await t.test(
    'core attributes: rows and values as read, the named delete button and its prompt',
    async () => {
      const o = await open('core')
      const { page } = o
      await expect.poll(() => coreRows(page)).toEqual(CORE_ROWS(JA))
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [`study:${STUDY_UID}`])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect.poll(() => coreRows(page)).toEqual(CORE_ROWS(m))
        await expect(
          header(page, m.StudyIdentificationSummary.core_attribute)
        ).toHaveCount(1)
        await expect(
          header(page, m.StudyMetadataSummary.selected_values)
        ).toHaveCount(1)
        await expect(button(page, m._global.delete)).toBeVisible()
        await expect(button(page, m.NNTableTooltips.edit_content)).toBeVisible()
        await expect(button(page, m.NNTableTooltips.history)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // The prompt is worded when it opens; declining it deletes nothing.
      await o.setLanguage('ja')
      await button(page, JA._global.delete).click()
      const prompt = dialog(page)
      await expect(prompt.locator('.dialogText')).toHaveText(
        exactly(fill(JA.StudyStatusTable.confirm_delete, { studyId: STUDY_ID }))
      )
      await button(prompt, JA._global.cancel).click()
      await expect(prompt).toBeHidden()
      assert.deepEqual(await o.writes(), [])

      await o.setLanguage('en')
      await button(page, EN._global.delete).click()
      const confirm = dialog(page)
      await expect(confirm.locator('.dialogText')).toHaveText(
        exactly(fill(EN.StudyStatusTable.confirm_delete, { studyId: STUDY_ID }))
      )
      await button(confirm, EN._global.continue).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([`deleteStudy:${STUDY_UID}`, 'unselectStudy'])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyStatusTable.delete_success])
      await expect.poll(() => o.route()).toBe('SelectOrAddStudy')
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study status: columns, versions as read, the named release and lock buttons and the row actions',
    async () => {
      const o = await open('status')
      const { page } = o
      await expect(table(page).getByText('Second <release>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'latestProtocolVersion',
        'snapshots:all',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of STATUS_COLUMNS(m))
          await expect(header(table(page), title), title).toHaveCount(1)
        // The reason with its other reason is one message around the two values as read.
        assert.deepEqual(
          await column(page, m.Study.reason_for_release_or_lock),
          [
            '',
            fill(m.StudyStatusTable.reason_with_other, {
              reason: 'Other',
              other: 'Interim <analysis>',
            }),
            'Final protocol <FP>',
          ]
        )
        await expect(
          table(page)
            .locator('strong')
            .filter({ hasText: exactly('Other') })
        ).toHaveCount(1)
        assert.deepEqual(await column(page, m.Study.reason_for_unlock), [
          '',
          'Protocol <amendment>',
          '',
        ])
        assert.deepEqual(await column(page, m.Study.other_reason_for_unlock), [
          '',
          'Site <request>',
          '',
        ])
        assert.deepEqual(await column(page, m._global.change_description), [
          '',
          'Second <release>',
          'First <lock>',
        ])
        assert.deepEqual(await column(page, m.Study.protocol_version), [
          '',
          '1.1',
          '1.0',
        ])
        assert.deepEqual(await column(page, m.Study.meta_version), [
          '',
          '2',
          '1',
        ])
        assert.deepEqual(await column(page, m._global.modified_by), [
          AUTHOR,
          AUTHOR,
          AUTHOR,
        ])
        // A status code is worded in Japanese; English draws the code as read.
        for (const [status, times] of [
          [language === 'ja' ? JA.RecordStates.draft : 'DRAFT', 1],
          [language === 'ja' ? JA.RecordStates.released : 'RELEASED', 2],
          [language === 'ja' ? JA.RecordStates.locked : 'LOCKED', 1],
        ])
          await expect(
            table(page).getByRole('button', { name: status, exact: true })
          ).toHaveCount(times)
        await expect(button(page, m.Study.release)).toBeVisible()
        await expect(button(page, m.Study.lock)).toBeVisible()
        await expect(button(page, m.Study.unlock)).toHaveCount(0)
        // The current draft cannot be chosen again; the two older versions can.
        await expectActions(page, m, 2, [m.StudyTable.select])
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'release form: the study as read, named fields, labels, messages and the request',
    async () => {
      const o = await open('status')
      const { page } = o
      await expect(table(page).getByText('Second <release>')).toBeVisible()
      await o.setLanguage('ja')
      await button(page, JA.Study.release).click()
      const form = dialog(page)
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyStatusForm.release_title)
      )
      assert.ok((await o.reads()).includes('terms:reasonForLock'))
      const reason = (m) =>
        form.getByRole('combobox', {
          name: m.StudyStatusForm.release_reason,
          exact: true,
        })
      const major = (m) =>
        form.getByRole('textbox', {
          name: m.StudyStatusForm.major_version,
          exact: true,
        })
      const minor = (m) =>
        form.getByRole('textbox', {
          name: m.StudyStatusForm.minor_version,
          exact: true,
        })
      const description = (m) =>
        form.getByRole('textbox', {
          name: m.StudyStatusForm.change_description_optional,
          exact: true,
        })
      await expect(major(JA)).toHaveValue('1')
      await expect(minor(JA)).toHaveValue('1')
      await description(JA).fill('Release <v3>')
      await description(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          exactly(m.StudyStatusForm.release_title)
        )
        for (const title of FORM_COLUMNS(m))
          await expect(header(form, title), title).toHaveCount(1)
        // The study being changed: its status in the reader's language, the rest as read.
        for (const value of [
          language === 'ja' ? JA.RecordStates.draft : 'DRAFT',
          'PINE <programme>',
          'PRJ-204',
          'Pine <project>',
          '204',
          'PINE <acr>',
        ])
          await expect(
            form.locator('tbody td').filter({ hasText: exactly(value) })
          ).toHaveCount(1)
        await expect(
          form.getByText(m.StudyStatusForm.release_reason, { exact: true })
        ).toBeVisible()
        await expect(reason(m)).toHaveCount(1)
        await expect(
          form.getByText(m.StudyStatusForm.protocol_header_version_optional, {
            exact: true,
          })
        ).toBeVisible()
        await expect(major(m)).toHaveValue('1')
        await expect(minor(m)).toHaveValue('1')
        await expect(description(m)).toHaveValue('Release <v3>')
        await expect(description(m)).toHaveAttribute(
          'placeholder',
          m.StudyStatusForm.description_placeholder
        )
        assert.equal(await o.focused(), 'Release <v3>')
        await expect(button(form, m._global.cancel)).toBeVisible()
        await expect(
          button(form, m.StudyStatusForm.release_title)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // Saving without a reason: the required message follows the language.
      await o.setLanguage('ja')
      await button(form, JA.StudyStatusForm.release_title).click()
      await expect(messages(form)).toHaveText([JA._errors.required])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(messages(form)).toHaveText([m._errors.required])
      }

      // A final protocol needs a major version: the label says it is required and the warning follows the language.
      await o.setLanguage('ja')
      await choose(page, reason(JA), 'Final protocol <FP>')
      await expect(
        form.getByText(JA.StudyStatusForm.protocol_header_version_required, {
          exact: true,
        })
      ).toBeVisible()
      await expect(minor(JA)).toHaveValue('0')
      await expect(minor(JA)).toBeDisabled()
      await major(JA).fill('')
      await expect(
        form.getByText(JA.Study.major_version_warning, { exact: true })
      ).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          form.getByText(m.StudyStatusForm.protocol_header_version_required, {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          form.getByText(m.Study.major_version_warning, { exact: true })
        ).toBeVisible()
        await expect(major(m)).toHaveValue('')
      }

      // Another reason needs its own description.
      await o.setLanguage('ja')
      await choose(page, reason(JA), 'Other <reason>')
      await expect(
        form.getByText(JA.Study.major_version_warning, { exact: true })
      ).toHaveCount(0)
      const otherReason = (m) =>
        form.getByRole('textbox', {
          name: m.Study.other_reason_for_locking_releasing,
          exact: true,
        })
      await expect(otherReason(JA)).toHaveAttribute(
        'placeholder',
        JA.StudyStatusForm.other_reason_lock_desc
      )
      await major(JA).fill('2')
      await otherReason(JA).fill('Interim <analysis 2>')
      await otherReason(JA).focus()
      const beforeSave = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(otherReason(m)).toHaveValue('Interim <analysis 2>')
        assert.equal(await o.focused(), 'Interim <analysis 2>')
        await expect(reason(m)).toHaveCount(1)
        await expect(
          form.locator('.v-select__selection-text').first()
        ).toHaveText('Other <reason>')
      }
      assert.equal((await o.reads()).length, beforeSave)
      assert.deepEqual(await o.writes(), [])

      await o.setLanguage('ja')
      await button(form, JA.StudyStatusForm.release_title).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [sent] = await o.writes()
      assert.equal(sent.name, `releaseStudy:${STUDY_UID}`)
      assert.deepEqual(sent.data, {
        protocol_header_major_version: 2,
        protocol_header_minor_version: 0,
        change_description: 'Release <v3>',
        reason_for_change_uid: 'C_PINE_OTHER',
        other_reason_for_locking_releasing: 'Interim <analysis 2>',
      })
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyStatusForm.release_success])
      assert.ok(
        (
          await page.evaluate(() =>
            [...document.querySelectorAll('[data-cy]')].map((el) =>
              el.getAttribute('data-cy')
            )
          )
        ).every((hook) => !hasJapanese(hook))
      )
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'lock form: title, reason and change description follow the language, and the request',
    async () => {
      const o = await open('status')
      const { page } = o
      await expect(table(page).getByText('Second <release>')).toBeVisible()
      await o.setLanguage('en')
      await button(page, EN.Study.lock).click()
      const form = dialog(page)
      const reason = (m) =>
        form.getByRole('combobox', {
          name: m.StudyStatusForm.lock_reason,
          exact: true,
        })
      const description = (m) =>
        form.getByRole('textbox', {
          name: m.StudyStatusForm.change_description_optional,
          exact: true,
        })
      await description(EN).fill('Lock <v3>')
      await description(EN).focus()
      const before = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          exactly(m.StudyStatusForm.lock_title)
        )
        await expect(
          form.getByText(m.StudyStatusForm.lock_reason, { exact: true })
        ).toBeVisible()
        await expect(reason(m)).toHaveCount(1)
        await expect(description(m)).toHaveValue('Lock <v3>')
        assert.equal(await o.focused(), 'Lock <v3>')
        await expect(button(form, m.StudyStatusForm.lock_title)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      await o.setLanguage('ja')
      await choose(page, reason(JA), 'Final protocol <FP>')
      await button(form, JA.StudyStatusForm.lock_title).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([`lockStudy:${STUDY_UID}`, 'selectStudy'])
      const [sent] = await o.writes()
      assert.deepEqual(sent.data, {
        protocol_header_major_version: 1,
        protocol_header_minor_version: 0,
        change_description: 'Lock <v3>',
        reason_for_change_uid: 'C_PINE_FP',
        other_reason_for_locking_releasing: null,
      })
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyStatusForm.lock_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study status, locked to a final protocol: the named unlock button, its warning and the unlock form',
    async () => {
      const o = await open('locked')
      const { page } = o
      await expect(table(page).getByText('Second <release>')).toBeVisible()
      await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(button(page, m.Study.unlock)).toBeVisible()
        await expect(button(page, m.Study.release)).toHaveCount(0)
        await expect(button(page, m.Study.lock)).toHaveCount(0)
      }

      // The warning is worded when it opens; keeping the study locked changes nothing.
      await o.setLanguage('ja')
      await button(page, JA.Study.unlock).click()
      const warning = dialog(page)
      await expect(warning.locator('.dialogText')).toHaveText(
        exactly(JA.Study.unlock_warning)
      )
      await expect(button(warning, JA.Study.unlock)).toBeVisible()
      await button(warning, JA.Study.keep_locked).click()
      await expect(warning).toBeHidden()
      assert.deepEqual(await o.writes(), [])

      await o.setLanguage('en')
      await button(page, EN.Study.unlock).click()
      const prompt = dialog(page)
      await expect(prompt.locator('.dialogText')).toHaveText(
        exactly(EN.Study.unlock_warning)
      )
      await button(prompt, EN.Study.unlock).click()
      const form = page
        .locator('.v-overlay--active[role="dialog"]')
        .filter({ has: page.locator('.dialog-title') })
      await expect(form.locator('.dialog-title')).toHaveText(
        exactly(EN.StudyStatusForm.unlock_title)
      )
      const reason = (m) =>
        form.getByRole('combobox', {
          name: m.StudyStatusForm.unlock_reason,
          exact: true,
        })
      const other = (m) =>
        form.getByRole('textbox', {
          name: m.StudyStatusForm.other_reason_optional,
          exact: true,
        })
      await other(EN).fill('Site <request> 2')
      await other(EN).focus()
      const before = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          exactly(m.StudyStatusForm.unlock_title)
        )
        await expect(reason(m)).toHaveCount(1)
        await expect(other(m)).toHaveValue('Site <request> 2')
        await expect(other(m)).toHaveAttribute(
          'placeholder',
          m.StudyStatusForm.other_reason_desc
        )
        assert.equal(await o.focused(), 'Site <request> 2')
        // Unlocking sets no protocol version.
        await expect(
          form.getByText(m.StudyStatusForm.protocol_header_version_optional, {
            exact: true,
          })
        ).toHaveCount(0)
        await expect(button(form, m.StudyStatusForm.unlock_title)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      await o.setLanguage('ja')
      await choose(page, reason(JA), 'Protocol amendment <PA>')
      await button(form, JA.StudyStatusForm.unlock_title).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([`unlockStudy:${STUDY_UID}`, 'selectStudy'])
      const [sent] = await o.writes()
      assert.equal(sent.data.reason_for_change_uid, 'C_PINE_AMEND')
      assert.equal(sent.data.other_reason_for_unlocking, 'Site <request> 2')
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyStatusForm.unlock_success])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study subparts: columns, rows as read, named buttons and warnings, row actions, search, reorder and history',
    async () => {
      const o = await open('subparts')
      const { page } = o
      await expect(
        table(page).getByText('Part <A> of PINE').filter({ visible: true })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of SUBPART_COLUMNS(m))
          await expect(header(table(page), title), title).toHaveCount(1)
        assert.deepEqual(await column(page, m.StudySubparts.study_id), [
          'PS-PINE-204a',
          'PS-PINE-204b',
        ])
        assert.deepEqual(await column(page, m.StudySubparts.subpart_acronym), [
          'PINEA',
          'pine-b<2>',
        ])
        assert.deepEqual(await column(page, m._global.description), [
          'Part <A> of PINE',
          'Part <B> of PINE',
        ])
        // The acronym that breaks the rule carries a named warning.
        await expect(
          table(page).getByRole('img', {
            name: m.StudySubparts.invalid_subpart_acronym,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(button(page, m.StudySubparts.add_subpart)).toBeEnabled()
        await expect(
          page.getByRole('textbox', { name: m._global.search, exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('checkbox', {
            name: m.NNTable.reorder_content,
            exact: true,
          })
        ).toBeVisible()
        await expectActions(page, m, 2, [
          m._global.edit,
          m._global.remove,
          m._global.history,
        ])
      }
      assert.equal((await o.reads()).length, count)

      // A search typed by the reader stays across a language change, with no new read.
      await o.setLanguage('ja')
      const search = (m) =>
        page.getByRole('textbox', { name: m._global.search, exact: true })
      await search(JA).fill('PINEA')
      await expect
        .poll(async () => column(page, JA.StudySubparts.study_id))
        .toEqual(['PS-PINE-204a'])
      await search(JA).focus()
      const afterSearch = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(search(m)).toHaveValue('PINEA')
        assert.equal(await o.focused(), 'PINEA')
        assert.deepEqual(await column(page, m.StudySubparts.study_id), [
          'PS-PINE-204a',
        ])
      }
      assert.equal((await o.reads()).length, afterSearch)

      // A subpart's history, opened in English: it stays open and rewords; nothing is read again.
      await o.setLanguage('en')
      await page
        .getByRole('button', { name: EN._global.actions, exact: true })
        .first()
        .click()
      await menuItems(page).filter({ hasText: EN._global.history }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history.locator('.dialog-title')).toHaveText(
        exactly(
          fill(EN.StudySubparts.subpart_history_title, {
            subpartUid: 'Study_PINE_204a',
          })
        )
      )
      assert.ok((await o.reads()).includes('audit:Study_PINE_204a:subpart'))
      const afterHistory = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          exactly(
            fill(m.StudySubparts.subpart_history_title, {
              subpartUid: 'Study_PINE_204a',
            })
          )
        )
        for (const title of [
          m.StudySubparts.study_id,
          m.StudySubparts.study_acronym,
          m.StudySubparts.subpart_id,
        ])
          await expect(header(history, title), title).toHaveCount(1)
        await expect(
          history.getByText('PINE <acr>', { exact: true })
        ).toBeVisible()
        await expect(button(history, m._global.close)).toBeVisible()
      }
      assert.equal((await o.reads()).length, afterHistory)
      await button(history, EN._global.close).click()
      await expect(history).toHaveCount(0)

      // The reorder mode keeps the rows as read and stays on across a language change.
      await o.setLanguage('ja')
      await search(JA).fill('')
      await o.settled()
      const reorder = (m) =>
        page.getByRole('checkbox', {
          name: m.NNTable.reorder_content,
          exact: true,
        })
      await reorder(JA).check()
      const afterReorder = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(reorder(m)).toBeChecked()
        await expect(
          page.locator('tbody:not(.v-data-table__tbody) tr')
        ).toHaveCount(2)
      }
      assert.equal((await o.reads()).length, afterReorder)
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study subparts: the add wizard and the edit dialog keep typed text and word their messages',
    async () => {
      const o = await open('subparts')
      const { page } = o
      await expect(
        table(page).getByText('Part <A> of PINE').filter({ visible: true })
      ).toBeVisible()
      await o.settled()
      await o.setLanguage('ja')
      await button(page, JA.StudySubparts.add_subpart).click()
      const wizard = page.locator('.horizontal-stepper-form')
      await expect(wizard.locator('.dialog-title')).toHaveText(
        exactly(JA.StudySubparts.add_subpart)
      )
      const stepTitles = (m) => [
        m.StudySubparts.select_method,
        m.StudySubparts.create_subpart,
      ]
      await expect(wizard.locator('.v-stepper-item__title')).toHaveText(
        stepTitles(JA)
      )
      await expect(
        wizard.getByRole('radio', {
          name: JA.StudySubparts.create_new,
          exact: true,
        })
      ).toBeChecked()
      await button(wizard, JA._global.continue).click()
      const field = (m, key) =>
        wizard.getByRole('textbox', { name: m.StudyForm[key], exact: true })
      await expect(field(JA, 'project_id')).toHaveValue('PRJ-204')
      await expect(field(JA, 'project_name')).toHaveValue('Pine <project>')
      await expect(field(JA, 'acronym')).toHaveValue('PINE <acr>')
      await field(JA, 'subpart_acronym').fill('pine-c')
      const description = (m) =>
        wizard.getByRole('textbox', {
          name: m._global.description,
          exact: true,
        })
      await description(JA).fill('Part <C> of PINE')
      // The acronym must be upper-case letters and digits: the message follows the language.
      await button(wizard, JA._global.save).click()
      await expect(field(JA, 'subpart_acronym')).toHaveAccessibleDescription(
        JA._errors.uppercase_alphanumeric
      )
      await description(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(wizard.locator('.dialog-title')).toHaveText(
          exactly(m.StudySubparts.add_subpart)
        )
        await expect(wizard.locator('.v-stepper-item__title')).toHaveText(
          stepTitles(m)
        )
        // The wizard stays on its second step.
        await expect(
          wizard
            .locator('.v-window-item--active')
            .getByRole('textbox', { name: m.StudyForm.subpart_acronym })
        ).toBeVisible()
        await expect(field(m, 'subpart_acronym')).toHaveValue('PINE-C')
        await expect(field(m, 'subpart_acronym')).toHaveAccessibleDescription(
          m._errors.uppercase_alphanumeric
        )
        await expect(field(m, 'brand_name')).toBeDisabled()
        await expect(description(m)).toHaveValue('Part <C> of PINE')
        assert.equal(await o.focused(), 'Part <C> of PINE')
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await field(JA, 'subpart_acronym').fill('pinec')
      await button(wizard, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [created] = await o.writes()
      assert.equal(created.name, 'createStudy')
      assert.deepEqual(created.data, {
        study_acronym: 'PINE <acr>',
        study_subpart_acronym: 'PINEC',
        description: 'Part <C> of PINE',
        project_number: 'PRJ-204',
        study_parent_part_uid: STUDY_UID,
      })
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudySubparts.subpart_created])
      await expect(wizard).toBeHidden()

      // Opened again, the wizard offers the same two steps.
      await button(page, JA.StudySubparts.add_subpart).click()
      await expect(wizard.locator('.v-stepper-item__title')).toHaveText(
        stepTitles(JA)
      )
      await button(wizard, JA._global.cancel).click()
      await button(dialog(page), JA._global.continue).click()
      await expect(wizard).toBeHidden()

      // The edit dialog: values as read, named fields, the required message and the request.
      await page
        .getByRole('button', { name: JA._global.actions, exact: true })
        .first()
        .click()
      await menuItems(page).filter({ hasText: JA._global.edit }).click()
      const edit = dialog(page)
      await expect(edit.locator('.dialog-title')).toHaveText(
        exactly(JA.StudySubparts.edit_subpart)
      )
      const editField = (m, key) =>
        edit.getByRole('textbox', { name: m.StudySubparts[key], exact: true })
      await expect(editField(JA, 'derived_subpart_id')).toHaveValue('204')
      await expect(editField(JA, 'study_acronym')).toHaveValue('PINE <acr>')
      await expect(editField(JA, 'study_subpart_acronym')).toHaveValue('PINEA')
      await editField(JA, 'study_subpart_acronym').fill('')
      await button(edit, JA._global.save).click()
      await expect(
        editField(JA, 'study_subpart_acronym')
      ).toHaveAccessibleDescription(JA._errors.required)
      const editDescription = (m) =>
        edit.getByRole('textbox', { name: m._global.description, exact: true })
      await editDescription(JA).fill('Part <A> of PINE, revised')
      await editDescription(JA).focus()
      const beforeEdit = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(edit.locator('.dialog-title')).toHaveText(
          exactly(m.StudySubparts.edit_subpart)
        )
        await expect(
          editField(m, 'study_subpart_acronym')
        ).toHaveAccessibleDescription(m._errors.required)
        await expect(editField(m, 'derived_subpart_id')).toHaveValue('204')
        await expect(editDescription(m)).toHaveValue(
          'Part <A> of PINE, revised'
        )
        assert.equal(await o.focused(), 'Part <A> of PINE, revised')
      }
      assert.equal((await o.reads()).length, beforeEdit)
      await o.setLanguage('ja')
      await editField(JA, 'study_subpart_acronym').fill('pinez')
      await button(edit, JA._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const sent = (await o.writes())[1]
      assert.equal(sent.name, 'updateStudy:Study_PINE_204a')
      assert.equal(
        sent.data.current_metadata.identification_metadata
          .study_subpart_acronym,
        'PINEZ'
      )
      assert.equal(
        sent.data.current_metadata.identification_metadata.description,
        'Part <A> of PINE, revised'
      )
      assert.equal(sent.data.study_parent_part_uid, STUDY_UID)
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg).at(-1))
        .toBe(JA.StudySubparts.subpart_edited)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study subparts of a subpart study: the empty table says why, with both study IDs as read',
    async () => {
      const o = await open('nested')
      const { page } = o
      const text = (m) =>
        fill(m.StudySubparts.nested_subparts_warning, {
          subpartStudyId: 'PS-PINE-204A',
          parentStudyId: 'PS-PINE-100',
        })
      await expect(
        table(page).getByText(text(JA), { exact: true })
      ).toBeVisible()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          table(page).getByText(text(m), { exact: true })
        ).toBeVisible()
        await expect(button(page, m.StudySubparts.add_subpart)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'protocol versions: columns and versions as read, latest major versions only',
    async () => {
      const o = await open('versions')
      const { page } = o
      await expect(table(page).getByText('Second <release>')).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['snapshots:major'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        for (const title of VERSION_COLUMNS(m))
          await expect(header(table(page), title), title).toHaveCount(1)
        assert.deepEqual(
          await column(page, m.Study.other_reason_for_locking_releasing),
          ['', 'Interim <analysis>', '']
        )
        assert.deepEqual(
          await column(page, m.Study.reason_for_release_or_lock),
          ['', 'Other', 'Final protocol <FP>']
        )
        assert.deepEqual(await column(page, m.Study.protocol_version), [
          '',
          '1.1',
          '1.0',
        ])
        assert.deepEqual(
          await column(page, m.Study.original_metadata_version),
          ['', '2', '1']
        )
      }
      assert.equal((await o.reads()).length, count)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'protocol source schedule: summary, coverage, warnings, draft links and paging, with values as read',
    async () => {
      const o = await open('schedule')
      const { page } = o
      const panel = page.locator('details').first()
      const summary = panel.locator('summary').first()
      const summaryText = (m) =>
        fill(m.WorkingSourceSchedule.summary_with_warnings, {
          title: m.WorkingSourceSchedule.title,
          total: 27,
          warnings: fill(m.WorkingSourceSchedule.warning_count, { count: 2 }),
        })
      await expect(summary).toHaveText(summaryText(JA))
      await summary.click()
      await panel
        .locator('summary', { hasText: JA.WorkingSourceSchedule.draft_links })
        .click()
      await panel
        .locator('summary', { hasText: JA.WorkingSourceSchedule.view_evidence })
        .first()
        .click()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'source:schedule:0',
        'placements:g1:U1',
      ])
      const openSections = () => page.locator('details[open]').count()
      assert.equal(await openSections(), 3)
      const rows = panel.locator('tbody tr')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const w = m.WorkingSourceSchedule
        await expect(summary).toHaveText(summaryText(m))
        await expect(summary.locator('.text-warning')).toHaveText(
          exactly(fill(w.warning_count, { count: 2 }))
        )
        await expect(
          panel.getByText(
            fill(w.coverage, { retained: 1, withdrawn: 1, missing: 3 }),
            {
              exact: true,
            }
          )
        ).toBeVisible()
        await expect(panel.locator('thead th')).toHaveText([
          w.visit,
          w.activity,
          w.evidence,
        ])
        await expect(rows.nth(0).locator('td').nth(0)).toHaveText(
          exactly('Visit <one>')
        )
        await expect(rows.nth(0).locator('td').nth(1)).toHaveText(
          exactly('HbA1c <lab>')
        )
        await expect(rows.nth(1).locator('td').nth(0)).toHaveText(
          exactly('Visit <two>')
        )
        await expect(rows.nth(1).locator('td').nth(1)).toHaveText(exactly('—'))
        await expect(rows.nth(2).locator('td').nth(0)).toHaveText(exactly('V3'))
        await expect(rows.nth(2).locator('td').nth(1)).toHaveText(exactly('A3'))
        const evidence = rows.nth(0).locator('td').nth(2)
        await expect(
          evidence.getByText(w.review_required, { exact: true })
        ).toBeVisible()
        // A code the screen does not know is shown as read.
        await expect(
          evidence.getByText('PINE NEW CODE · a, b', { exact: true })
        ).toBeVisible()
        await expect(
          evidence.getByText(
            exactly(fill(w.link_line, { role: w.visit, state: w.link_linked }))
          )
        ).toHaveCount(1)
        await expect(
          evidence.getByText(
            exactly(
              fill(w.link_line, { role: w.activity, state: w.link_missing })
            )
          )
        ).toHaveCount(1)
        await expect(evidence.locator('li')).toHaveText([
          `Visit <one> · p. 12 <tbl> · ${fill(w.epoch_candidates, {
            epochs: 'Screening <epoch> / E2',
            state: w.link_ambiguous,
          })} · window (unresolved)`,
        ])
        await expect(evidence.locator('blockquote')).toHaveText(
          exactly('Draw <lab>blood</lab> at visit 1')
        )
        await expect(
          rows.nth(1).getByText(w.retained, { exact: true })
        ).toBeVisible()
        await expect(
          rows.nth(2).getByText(w.withdrawn, { exact: true })
        ).toBeVisible()
        await expect(
          rows.nth(2).getByText(w.unplaced_visit, { exact: true })
        ).toBeVisible()
        await expect(
          panel.getByText(
            fill(w.range_of_total, { first: 1, last: 3, total: 27 }),
            {
              exact: true,
            }
          )
        ).toBeVisible()
        await expect(button(panel, w.previous)).toBeDisabled()
        await expect(button(panel, w.next)).toBeEnabled()
        assert.equal(await openSections(), 3)
      }
      assert.equal((await o.reads()).length, count)

      // The next page: read with the same source edition, the range follows the language.
      await o.setLanguage('ja')
      await button(panel, JA.WorkingSourceSchedule.next).click()
      await expect(rows).toHaveCount(1)
      assert.ok((await o.reads()).includes('source:schedule:25:g1'))
      const afterNext = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          panel.getByText(
            fill(m.WorkingSourceSchedule.range_of_total, {
              first: 26,
              last: 26,
              total: 27,
            }),
            { exact: true }
          )
        ).toBeVisible()
        await expect(button(panel, m.WorkingSourceSchedule.next)).toBeDisabled()
        await expect(
          button(panel, m.WorkingSourceSchedule.previous)
        ).toBeEnabled()
      }
      assert.equal((await o.reads()).length, afterNext)
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'protocol source schedule: a refused read says so, and the retry reads again',
    async () => {
      const o = await open('scheduleFailing')
      const { page } = o
      const alert = page.locator('.v-alert')
      await expect(alert).toContainText(JA.WorkingSourceSchedule.read_failed)
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['source:schedule:0:refused'])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(alert).toContainText(m.WorkingSourceSchedule.read_failed)
        await expect(button(alert, m.WorkingSourceSchedule.retry)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      await button(alert, EN.WorkingSourceSchedule.retry).click()
      await expect(alert).toHaveCount(0)
      await expect(page.locator('details > summary').first()).toHaveText(
        fill(EN.WorkingSourceSchedule.summary_with_warnings, {
          title: EN.WorkingSourceSchedule.title,
          total: 27,
          warnings: fill(EN.WorkingSourceSchedule.warning_count, {
            count: 2,
          }),
        })
      )
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study source records: record types, readings under review and the evidence, with values as read',
    async () => {
      const o = await open('records')
      const { page } = o
      const panel = page.locator('details').first()
      const summary = panel.locator('summary').first()
      const summaryText = (m) =>
        fill(m.WorkingSourceSchedule.summary, {
          title: m.WorkingSourceSchedule.all_title,
          total: 2,
        })
      await expect(summary).toHaveText(summaryText(JA))
      await summary.click()
      for (const evidence of await panel
        .locator('summary', { hasText: JA.WorkingSourceSchedule.view_evidence })
        .all())
        await evidence.click()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['source:records:0'])
      const rows = panel.locator('tbody tr')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const w = m.WorkingSourceSchedule
        await expect(summary).toHaveText(summaryText(m))
        await expect(panel.locator('thead th')).toHaveText([
          w.family,
          w.record,
          w.evidence,
        ])
        await expect(rows.nth(0).locator('td').nth(0)).toHaveText(
          exactly(w.review_record)
        )
        await expect(rows.nth(0).locator('td').nth(1)).toHaveText(
          exactly('Reading <R1>')
        )
        // A record type the screen does not word is shown as read.
        await expect(rows.nth(1).locator('td').nth(0)).toHaveText(
          exactly('STUDY_ARM')
        )
        await expect(rows.nth(1).locator('td').nth(1)).toHaveText(
          exactly('Arm <A>')
        )
        const review = rows.nth(0)
        await expect(
          review.getByText(w.historical_review, { exact: true })
        ).toBeVisible()
        await expect(
          review.getByText(w.mismatched_quote, { exact: true })
        ).toBeVisible()
        await expect(
          review.getByText(w.reported_reading, { exact: true })
        ).toBeVisible()
        await expect(
          review.getByText('Reported <wording>', { exact: true })
        ).toBeVisible()
        await expect(
          review.getByText(w.cited_passage, { exact: true })
        ).toBeVisible()
        await expect(review.locator('blockquote')).toHaveText(
          exactly('Original <passage>')
        )
        await expect(rows.nth(1).locator('blockquote')).toHaveText(
          exactly('Two <arms>')
        )
        // Two records: no paging and no coverage line.
        await expect(button(panel, w.next)).toHaveCount(0)
        await expect(panel.getByRole('status')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'study source records, awaiting the source: the summary and the explanation follow the language',
    async () => {
      const o = await open('awaiting')
      const { page } = o
      const panel = page.locator('details').first()
      const summary = panel.locator('summary').first()
      await expect(summary).toHaveText(
        fill(JA.WorkingSourceSchedule.summary, {
          title: JA.WorkingSourceSchedule.all_title,
          total: 0,
        })
      )
      await summary.click()
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(summary).toHaveText(
          fill(m.WorkingSourceSchedule.summary, {
            title: m.WorkingSourceSchedule.all_title,
            total: 0,
          })
        )
        await expect(
          panel.getByText(m.WorkingSourceSchedule.awaiting, { exact: true })
        ).toBeVisible()
        await expect(panel.locator('table')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(o.errors, [])
    }
  )
})

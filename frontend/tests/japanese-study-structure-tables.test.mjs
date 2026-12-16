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

// PLAN-42: the study builder's first screens, rendered as the pages the router opens, from the shipped English and
// Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the study API: the study list (active and
// deleted studies, its filter bar and search) and the study structure page with its arms, branches, cohorts,
// epochs and elements tables (headers, row actions, history, reorder mode, empty and read-only states). Values read
// from the server are drawn exactly as read and escaped once; a language change rewords the open page from what it
// already read: no new read, and the chosen tab, typed search, filter bar, reorder mode, open history and focus stay.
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
const STUDIES = [
  {
    uid: STUDY_UID,
    clinical_programme_name: 'PINE programme',
    project_number: 'P-204',
    project_name: 'PINE <project> & "dose"',
    number: '204',
    id: STUDY_ID,
    main_id: null,
    subpart_id: null,
    acronym: 'PINE',
    subpart_acronym: null,
    title: 'A study of <b>PINE</b> & "dose"',
    version_status: 'DRAFT',
    version_number: '0.3',
    latest_locked_version: {
      version_number: '0.2',
      change_description: 'Locked <for> review',
    },
    latest_released_version: null,
    data_completeness_tags: ['Arms'],
    version_start_date: MODIFIED,
    version_author: AUTHOR,
  },
  {
    // The study already selected: its row shows a check mark instead of the select button.
    uid: 'Study_OAK_101',
    clinical_programme_name: 'OAK programme',
    project_number: 'P-101',
    project_name: 'OAK',
    number: '101',
    id: 'PS-OAK-101',
    main_id: null,
    subpart_id: null,
    acronym: 'OAK',
    subpart_acronym: null,
    title: 'An OAK study',
    version_status: 'LOCKED',
    version_number: '1.0',
    latest_locked_version: null,
    latest_released_version: null,
    data_completeness_tags: [],
    version_start_date: MODIFIED,
    version_author: AUTHOR,
  },
]
const ARM_NAME = 'PINE <b>low</b> dose & "A"'
const ARMS = [
  {
    arm_uid: 'StudyArm_PINE_1',
    order: 1,
    arm_type: {
      term_uid: 'CTTerm_ARMTYPE_1',
      term_name: 'Investigational <Arm>',
    },
    name: ARM_NAME,
    label: 'Low <label>',
    short_name: 'LOW',
    number_of_subjects: 40,
    randomization_group: 'R1',
    code: '01',
    arm_connected_branch_arms: [{ branch_arm_uid: 'StudyBranchArm_PINE_1' }],
    description: 'Arm <desc> & "notes"',
    data_origin_type_uid: null,
    data_origin_description: null,
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
  {
    arm_uid: 'StudyArm_PINE_2',
    order: 2,
    arm_type: { term_uid: 'CTTerm_ARMTYPE_2', term_name: 'Placebo Arm' },
    name: 'Placebo',
    label: 'Placebo',
    short_name: 'PBO',
    number_of_subjects: 20,
    randomization_group: 'R2',
    code: '02',
    arm_connected_branch_arms: [],
    description: '',
    data_origin_type_uid: null,
    data_origin_description: null,
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
]
const COHORT_NAME = 'Cohort <1> & "early"'
const BRANCH_NAME = 'Branch <i>A</i>'
const BRANCHES = [
  {
    branch_arm_uid: 'StudyBranchArm_PINE_1',
    order: 1,
    name: BRANCH_NAME,
    short_name: 'BA',
    number_of_subjects: 20,
    arm_root: { arm_uid: 'StudyArm_PINE_1', name: ARM_NAME },
    study_cohorts: [
      { study_cohort_name: COHORT_NAME, study_cohort_code: 'C1' },
    ],
    randomization_group: 'RB1',
    code: 'B01',
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
]
const COHORTS = [
  {
    cohort_uid: 'StudyCohort_PINE_1',
    order: 1,
    name: COHORT_NAME,
    short_name: 'C1',
    code: '01',
    number_of_subjects: 20,
    arm_roots: [{ arm_uid: 'StudyArm_PINE_1', name: ARM_NAME }],
    branch_arm_roots: [
      { branch_arm_uid: 'StudyBranchArm_PINE_1', name: BRANCH_NAME },
    ],
    description: 'Cohort <desc>',
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
]
const EPOCHS = [
  {
    uid: 'StudyEpoch_PINE_1',
    order: 1,
    epoch_name: 'Screening',
    epoch_ctterm: {
      term_uid: 'C48262',
      sponsor_preferred_name: 'Screening <S>',
    },
    epoch_type_ctterm: {
      term_uid: 'C98779',
      sponsor_preferred_name: 'Pre Treatment',
    },
    // A term whose name the server did not send: it keeps its identity, worded in the interface language.
    epoch_subtype_ctterm: {
      term_uid: 'CTTerm_PINE_SUB',
      sponsor_preferred_name: null,
    },
    start_rule: 'Informed <consent>',
    end_rule: 'Randomisation',
    description: 'Screening & "baseline"',
    study_visit_count: 2,
    color_hash: '#80DEEA',
    possible_actions: ['edit', 'delete'],
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
  {
    uid: 'StudyEpoch_PINE_2',
    order: 2,
    epoch_name: 'Treatment',
    epoch_ctterm: { term_uid: 'C101526', sponsor_preferred_name: 'Treatment' },
    epoch_type_ctterm: {
      term_uid: 'C101526',
      sponsor_preferred_name: 'Treatment',
    },
    // No subtype term configured.
    epoch_subtype_ctterm: { term_uid: null, sponsor_preferred_name: null },
    start_rule: '',
    end_rule: '',
    description: '',
    study_visit_count: 0,
    color_hash: '#FFAB91',
    possible_actions: ['edit', 'delete'],
    start_date: MODIFIED,
    author_username: AUTHOR,
  },
]
const ELEMENT_NAME = 'Dose <b>A</b> & "run-in"'
const ELEMENTS = [
  {
    element_uid: 'StudyElement_PINE_1',
    order: 1,
    element_type: { term_uid: 'CTTerm_ET_1', term_name: 'Treatment <type>' },
    element_subtype: { term_uid: 'CTTerm_EST_1', term_name: 'Run-in' },
    name: ELEMENT_NAME,
    short_name: 'DA',
    start_rule: 'Day 1',
    end_rule: 'Day 28',
    element_colour: '#C5E1A5',
    description: 'Element <desc>',
    study_compound_dosing_count: 0,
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
    import filters from '@/filters'
    window.fixture = { i18n, reads: [], notices: [], crumbs: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/studies/:tab?', name: 'SelectOrAddStudy', component: page },
      { path: '/studies/:study_id/study_structure/:tab?', name: 'StudyStructure', component: page },
      ...['StudyArmOverview', 'StudyBranchArmOverview', 'StudyCohortOverview', 'StudyEpochOverview',
        'StudyElementOverview'].map((name) => ({ path: '/studies/:study_id/' + name + '/:id', component: page, name })),
      { path: '/terms/:term_id', name: 'CodelistTermDetail', component: page },
    ] })
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, path) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component)) })
      app.use(createPinia()).use(router).use(i18n).use(vuetify)
      app.provide('notificationHub', { add: (n) => window.fixture.notices.push(n) })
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
  // Page name: [view, route, flags]. readOnly: the account may read studies but not write them. version: a locked
  // study version is shown. empty: the study has no arms and no branches yet.
  const pages = {
    studies: ['views/studies/SelectOrAddStudy.vue', '/studies/active', {}],
    readOnlyStudies: [
      'views/studies/SelectOrAddStudy.vue',
      '/studies/active',
      { readOnly: true },
    ],
    arms: ['views/studies/StudyStructure.vue', structure('arms'), {}],
    readOnlyArms: [
      'views/studies/StudyStructure.vue',
      structure('arms'),
      { readOnly: true },
    ],
    branches: ['views/studies/StudyStructure.vue', structure('branches'), {}],
    emptyBranches: [
      'views/studies/StudyStructure.vue',
      structure('branches'),
      { empty: true },
    ],
    cohorts: ['views/studies/StudyStructure.vue', structure('cohorts'), {}],
    epochs: ['views/studies/StudyStructure.vue', structure('epochs'), {}],
    lockedEpochs: [
      'views/studies/StudyStructure.vue',
      structure('epochs'),
      { version: '1.0' },
    ],
    elements: ['views/studies/StudyStructure.vue', structure('elements'), {}],
  }
  const read = `
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: JSON.parse(JSON.stringify(data)) })
    }
    const flags = () => window.fixture.flags`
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
    '@/api/study': `${read}
      export default {
        getAllList: (query) => read('studies:' + (query.deleted ? 'deleted' : 'active'),
          query.deleted ? [] : ${JSON.stringify(STUDIES)}),
        getStudy: (uid) => read('getStudy', { uid }),
      }`,
    '@/api/arms': `${read}
      const ARMS = ${JSON.stringify(ARMS)}
      const BRANCHES = ${JSON.stringify(BRANCHES)}
      const page = (items) => ({ items: flags().empty ? [] : items, total: flags().empty ? 0 : items.length })
      export default {
        getAllForStudy: () => read('arms', page(ARMS)),
        getAllBranchArms: () => read('branches', page(BRANCHES)),
        getAllCohorts: () => read('cohorts', page(${JSON.stringify(COHORTS)})),
        getStudyElements: () => read('elements', page(${JSON.stringify(ELEMENTS)})),
        getStudyCohortsVersions: () => read('cohortsVersions', []),
        getStudyCohortVersions: () => read('cohortVersions', [${JSON.stringify(COHORTS[0])}]),
        getStudyElementsVersions: () => read('elementsVersions', []),
        getStudyElementVersions: () => read('elementVersions', [${JSON.stringify(ELEMENTS[0])}]),
      }`,
    '@/api/cohorts': `${read}
      export default {
        // The design class may still change and is set by hand: the tables offer their add buttons.
        checkDesignClassEditable: () => read('designClassEditable', false),
        getStudyDesignClass: () => read('designClass', { value: 'Manual' }),
      }`,
    '@/api/studyEpochs': `${read}
      export default {
        getStudyArmsVersions: () => read('armsVersions', []),
        getStudyArmVersions: () => read('armVersions', [${JSON.stringify(ARMS[0])}]),
        getStudyBranchesVersions: () => read('branchesVersions', []),
        getStudyBranchVersions: () => read('branchVersions', [${JSON.stringify(BRANCHES[0])}]),
        getFilteredEpochs: () => read('epochs', { items: ${JSON.stringify(EPOCHS)}, total: 2 }),
        getStudyEpochsVersions: () => read('epochsVersions', []),
        getStudyEpochVersions: () => read('epochVersions', [${JSON.stringify(EPOCHS[0])}]),
      }`,
    '@/api/controlledTerminology/terms': `${read}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: [] }) }`,
    '@/api/columnData': `${read}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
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
        selectedStudyUid: 'Study_OAK_101',
        studyId: '${STUDY_ID}',
        selectedStudyVersion: window.fixture.flags.version ?? null,
        fetchUnits() {},
        async selectStudy() {},
      }))`,
    // No lag time flag is on in these pages, so the epochs table shows no lag time column.
    '@/stores/studies-epochs':
      'export const useEpochsStore = () => ({ visibleLagTimeFields: [], deleteStudyEpoch: () => Promise.resolve() })',
    '@/stores/units':
      'export const useUnitsStore = () => ({ fetchUnits() {} })',
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({
      checkPermission: (role) => !(window.fixture.flags.readOnly && role === 'Study.Write') })`,
  }
  // Forms, wizards and the other structure panels are not part of this check.
  const STUBS = [
    'components/studies/StudyForm.vue',
    'components/studies/StudyCreationForm.vue',
    'components/studies/StudyArmsForm.vue',
    'components/studies/StudyBranchesForm.vue',
    'components/studies/StudyCohortsForm.vue',
    'components/studies/StudyEpochForm.vue',
    'components/studies/StudyElementsForm.vue',
    'components/studies/CohortsStepper.vue',
    'components/studies/StudyStructureOverview.vue',
    'components/studies/visits/StudyVisitTable.vue',
    'components/studies/DesignMatrixTable.vue',
    'components/studies/DiseaseMilestoneTable.vue',
  ]
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-study-structure-test-'))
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
        name: 'study-structure-fixture',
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
          for (const [name, [, , flags]] of Object.entries(pages))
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
        name: 'study-structure-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [view, path] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import View from '@/${view}'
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
    return { page, errors, setLanguage, reads, sections, settled }
  }
}

const table = (page) => page.locator('[data-cy="data-table"]').first()
// The table's own body (the reorder mode draws a second, hidden one).
const body = (page) => table(page).locator('tbody.v-data-table__tbody')
// A header cell whose whole text is the title.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
const picker = (page) => page.locator('.section-picker')
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
// Vuetify makes an opened menu the top overlay in a timer queued when it opens, and ignores Escape until that timer
// has run (composables/stack.js). Queue a timer after it and wait for it: timers of equal delay run in order.
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))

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
// The study structure frame: title with the study ID as one message, the section picker and its choices, and the
// open panel named by its tab.
async function expectFrame(context, m, tabName) {
  const { page, sections } = context
  await expect(page.locator('.page-title')).toHaveText(
    exactly(fill(m.StudyStructure.title_with_study, { study: STUDY_ID }))
  )
  await expect(picker(page).locator('.v-label').first()).toHaveText(
    m.Workspace.sections
  )
  await expect(picker(page).locator('.v-select__selection-text')).toHaveText(
    tabName
  )
  await expect(page.getByRole('region', { name: tabName })).toBeVisible()
  assert.deepEqual(await sections(), structureTabs(m))
  await expect(
    page.getByRole('button', { name: m._global.online_help, exact: true })
  ).toBeVisible()
}
// Every column header of a table, matched whole.
async function expectHeaders(page, titles) {
  for (const title of titles)
    await expect(header(table(page), title), title).toHaveCount(1)
}
// The row actions: the menu button is named, and the menu lists the actions in the interface language.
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

test('the study list and the study structure tables read in Japanese and English and keep server values as read', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['StudyStructure', 'title_with_study', ['{study}']],
    ['CTTermDisplay', 'term_unavailable', ['{uid}']],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    for (const placeholder of placeholders) {
      assert.ok(EN[section][key].includes(placeholder))
      assert.ok(JA[section][key].includes(placeholder))
    }
  }
  // The English the screens showed before stays exactly as it was.
  assert.equal(
    fill(EN.StudyStructure.title_with_study, { study: STUDY_ID }),
    `${EN.Sidebar.study.study_structure} (${STUDY_ID})`
  )
  assert.equal(
    fill(EN.CTTermDisplay.term_unavailable, { uid: 'CT_1' }),
    'Term unavailable (CT_1)'
  )
  assert.equal(EN.Workspace.not_configured, 'Not configured')

  await t.test(
    'study list: tabs, columns, filter bar, search, row actions and the deleted studies',
    async () => {
      const context = await open('studies')
      const { page, errors, setLanguage, reads, sections, settled } = context
      const rows = body(page).locator('tr')
      await expect(rows).toHaveCount(2)
      const before = await settled()
      assert.deepEqual(await reads(), ['studies:active'])

      const columns = (m) => [
        m.StudyTable.clinical_programme,
        m.StudyTable.project_id,
        m.StudyTable.project_name,
        m.StudyTable.number,
        m.StudyTable.id,
        m.StudyTable.main_id,
        m.StudyTable.subpart_id,
        m.StudyTable.acronym,
        m.StudyTable.subpart_acronym,
        m.StudyTable.title,
        m.StudyTable.lts_version,
        m.StudyTable.lts_locked_ver,
        m.StudyTable.lts_released_ver,
        m.StudyTable.data_completeness,
        m._global.status,
        m._global.modified,
        m._global.modified_by,
      ]
      // The filter bar lists the list's own columns (the list leaves out the main study ID).
      const filterColumns = (m) => [
        m.StudyTable.clinical_programme,
        m.StudyTable.project_id,
        m.StudyTable.project_name,
        m.StudyTable.number,
        m.StudyTable.id,
        m.StudyTable.subpart_id,
        m.StudyTable.acronym,
        m.StudyTable.subpart_acronym,
        m.StudyTable.title,
        m._global.status,
        m.StudyTable.lts_version,
        m.StudyTable.lts_locked_ver,
        m.StudyTable.lts_released_ver,
        m.StudyTable.data_completeness,
        m._global.modified,
        m._global.modified_by,
      ]
      const expectWords = async (m) => {
        await expect(page.locator('.page-title')).toHaveText(
          m.StudyManageView.title
        )
        await expect(
          picker(page).locator('.v-select__selection-text')
        ).toHaveText(m.SelectOrAddStudyTable.tab1_title)
        assert.deepEqual(await sections(), [
          m.SelectOrAddStudyTable.tab1_title,
          m.SelectOrAddStudyTable.tab2_title,
        ])
        await expectHeaders(page, columns(m))
        for (const name of [
          m.StudyForm.add_title,
          m.NNTableTooltips.filters,
          m._global.select_study,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
      }

      // Japanese, and the values read from the server drawn as read and escaped once.
      await expectWords(JA)
      await expect(
        rows.first().getByText(STUDIES[0].title, { exact: true })
      ).toBeVisible()
      assert.equal(await rows.first().locator('b').count(), 0)
      await expect(
        rows.first().getByText(STUDIES[0].project_name, { exact: true })
      ).toBeVisible()
      // The locked version as read: its number in a chip, then its change description.
      await expect(rows.first().locator('.version-chip').first()).toHaveText(
        '0.2'
      )
      await expect(rows.first()).toContainText('Locked <for> review')
      await expect(
        rows.first().getByText(JA.RecordStates.draft, { exact: true })
      ).toBeVisible()
      // The selected study shows a check mark; the other study offers the select button.
      await expect(
        rows.nth(1).getByRole('button', { name: JA._global.select_study })
      ).toHaveCount(0)

      // Open the filter bar and type a search: only the PINE study stays.
      await page
        .getByRole('button', { name: JA.NNTableTooltips.filters })
        .click()
      const filterBar = page.locator('.filteringBar')
      const filterLabels = filterBar.locator(
        '.v-field-label:not(.v-field-label--floating)'
      )
      await expect(filterLabels).toHaveText(filterColumns(JA))
      await expect(
        filterBar.getByRole('button', {
          name: JA.NNTableTooltips.clear_filters_content,
        })
      ).toBeVisible()
      const search = page.getByRole('textbox', { name: JA._global.search })
      await search.fill('P-204')
      await expect(rows).toHaveCount(1)
      await search.focus()

      // en -> ja -> en: everything rewords; nothing is read again; search, focus, filter bar and rows stay.
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectWords(m)
        await expect(filterLabels).toHaveText(filterColumns(m))
        await expect(
          page.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('P-204')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'P-204'
        )
        await expect(rows).toHaveCount(1)
        await expect(
          rows.first().getByText(STUDIES[0].title, { exact: true })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, before)

      // The deleted studies, chosen in English: one read with the same query, then the empty table rewords.
      await picker(page).locator('.v-field').click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: EN.SelectOrAddStudyTable.tab2_title })
        .click()
      await expect.poll(reads).toContain('studies:deleted')
      const deleted = (await reads()).length
      const empty = body(page)
      for (const [language, m] of [
        ['en', EN],
        ['ja', JA],
      ]) {
        await setLanguage(language)
        await expect(
          picker(page).locator('.v-select__selection-text')
        ).toHaveText(m.SelectOrAddStudyTable.tab2_title)
        await expect(empty).toHaveText(m.NNTable.no_data)
        // Deleted studies cannot be added to.
        await expect(
          page.getByRole('button', { name: m.StudyForm.add_title })
        ).toHaveCount(0)
      }
      assert.equal((await reads()).length, deleted)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('study list: an account that cannot write studies', async () => {
    const { page, errors, setLanguage } = await open('readOnlyStudies')
    await expect(body(page).locator('tr')).toHaveCount(2)
    for (const [language, m] of LANGUAGES) {
      await setLanguage(language)
      await expect(header(table(page), m.StudyTable.title)).toHaveCount(1)
      await expect(
        page.getByRole('button', { name: m.StudyForm.add_title })
      ).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: m.NNTableTooltips.filters })
      ).toBeVisible()
    }
    assert.deepEqual(errors, [])
    await page.close()
  })

  await t.test(
    'study arms: frame, columns, row actions, reorder mode and history',
    async () => {
      const context = await open('arms')
      const { page, errors, setLanguage, reads, settled } = context
      const rows = body(page).locator('tr')
      const link = page.getByRole('link', { name: ARM_NAME, exact: true })
      await expect(link).toBeVisible()
      await expect(rows).toHaveCount(2)
      const before = await settled()

      const columns = (m) => [
        '#',
        m.StudyArmsTable.type,
        m.StudyArmsTable.name,
        m.StudyArmsTable.label,
        m.StudyArmsTable.short_name,
        m.StudyArmsTable.number_of_participants,
        m.StudyArmsTable.randomisation_group,
        m.StudyArmsTable.code,
        m.StudyArmsTable.connected_branches,
        m.StudyArmsTable.description,
        m.StudyArmsForm.data_origin_type,
        m.StudyArmsForm.data_origin_description,
        m._global.modified,
        m._global.modified_by,
      ]
      const actions = (m) => [
        m._global.edit,
        m.StudyArmsForm.edit_data_origin,
        m._global.delete,
        m._global.history,
      ]
      const expectWords = async (m) => {
        await expectFrame(context, m, m.Sidebar.study.study_arms)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.Workspace.configure_arms,
            exact: true,
          })
        ).toBeEnabled()
        await expect(
          page.getByRole('checkbox', { name: m.NNTable.reorder_content })
        ).toBeEnabled()
      }

      // Japanese, with the values as read and escaped once.
      await expectWords(JA)
      assert.equal(await link.locator('b').count(), 0)
      await expect(
        table(page).getByRole('link', {
          name: 'Investigational <Arm>',
          exact: true,
        })
      ).toBeVisible()
      await expect(
        table(page).getByRole('cell', {
          name: 'Arm <desc> & "notes"',
          exact: true,
        })
      ).toBeVisible()
      await expectActions(page, JA, 2, actions(JA))
      // The tab's breadcrumb, in the language the tab opened in (breadcrumbs follow at the next navigation).
      assert.equal(
        await page.evaluate(() => window.fixture.crumbs[3]),
        JA.Sidebar.study.study_arms
      )

      // Reorder mode: the rows are drawn for dragging, from the same data.
      const reorder = page.getByRole('checkbox', {
        name: JA.NNTable.reorder_content,
      })
      await reorder.check()
      const sortBody = table(page).locator('tbody:not(.v-data-table__tbody)')
      await expect(sortBody.locator('tr')).toHaveCount(2)
      await expect(
        sortBody.getByRole('cell', { name: ARM_NAME, exact: true })
      ).toBeVisible()

      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectWords(m)
        await expect(
          page.getByRole('checkbox', { name: m.NNTable.reorder_content })
        ).toBeChecked()
        await expect(
          sortBody.getByRole('cell', { name: ARM_NAME, exact: true })
        ).toBeVisible()
      }
      await page
        .getByRole('checkbox', { name: EN.NNTable.reorder_content })
        .uncheck()
      await expect(link).toBeVisible()
      await expectActions(page, EN, 2, actions(EN))
      assert.equal((await reads()).length, before)

      // An arm's history, opened in English: it stays open and rewords; nothing is read again.
      await page
        .getByRole('button', { name: EN._global.actions, exact: true })
        .first()
        .click()
      await menuItems(page).filter({ hasText: EN._global.history }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const opened = (await reads()).length
      assert.equal((await reads()).at(-1), 'armVersions')
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.StudyArmsTable.study_arm_history_title, {
            armUid: ARMS[0].arm_uid,
          })
        )
        for (const column of [
          m.StudyArmsTable.name,
          m.StudyArmsTable.description,
          // The history table's own column for who made the change.
          m._global.user,
        ])
          await expect(header(history, column)).toHaveCount(1)
        await expect(history.getByText(ARM_NAME, { exact: true })).toBeVisible()
        await expect(
          history.getByRole('button', { name: m._global.close })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, opened)
      await history.getByRole('button', { name: JA._global.close }).click()
      await expect(history).toHaveCount(0)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('study arms: an account that cannot write studies', async () => {
    const context = await open('readOnlyArms')
    const { page, errors, setLanguage } = context
    await expect(
      page.getByRole('link', { name: ARM_NAME, exact: true })
    ).toBeVisible()
    for (const [language, m] of LANGUAGES) {
      await setLanguage(language)
      await expectFrame(context, m, m.Sidebar.study.study_arms)
      await expect(
        page.getByRole('button', { name: m.Workspace.configure_arms })
      ).toBeDisabled()
      await expect(
        page.getByRole('checkbox', { name: m.NNTable.reorder_content })
      ).toBeDisabled()
      // Writing actions are listed but disabled; the history stays open to read.
      await page
        .getByRole('button', { name: m._global.actions, exact: true })
        .first()
        .click()
      const items = page.locator('.v-overlay--active .v-list-item')
      await expect(items).toHaveCount(4)
      for (const label of [
        m._global.edit,
        m.StudyArmsForm.edit_data_origin,
        m._global.delete,
      ])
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
  })

  await t.test(
    'study branches: columns, cohorts as read, row actions and history',
    async () => {
      const context = await open('branches')
      const { page, errors, setLanguage, reads, settled } = context
      const link = page.getByRole('link', { name: BRANCH_NAME, exact: true })
      await expect(link).toBeVisible()
      const before = await settled()
      const columns = (m) => [
        '#',
        m.StudyBranchArms.name,
        m.StudyBranchArms.short_name,
        m.StudyBranchArms.number_of_participants,
        m.StudyBranchArms.arm_name,
        m.StudyBranchArms.cohort_name,
        m.StudyBranchArms.cohort_code,
        m.StudyBranchArms.randomisation_group,
        m.StudyBranchArms.code,
        m._global.modified,
        m._global.modified_by,
      ]
      // The study's design is set by hand: an edit, a delete and the history.
      const actions = (m) => [
        m._global.edit,
        m._global.delete,
        m._global.history,
      ]
      assert.equal(await link.locator('i').count(), 0)
      // The cohort list is built as markup from values escaped once.
      await expect(
        table(page).getByRole('cell', { name: `● ${COHORT_NAME}`, exact: true })
      ).toBeVisible()
      await expect(
        table(page).getByRole('link', { name: ARM_NAME, exact: true })
      ).toBeVisible()
      await expectActions(page, JA, 1, actions(JA))
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_branches)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.StudyBranchArms.add_branch,
            exact: true,
          })
        ).toBeEnabled()
        await expect(
          table(page).getByRole('cell', {
            name: `● ${COHORT_NAME}`,
            exact: true,
          })
        ).toBeVisible()
      }
      await expectActions(page, EN, 1, actions(EN))
      assert.equal((await reads()).length, before)

      await page
        .getByRole('button', { name: EN._global.actions, exact: true })
        .click()
      await menuItems(page).filter({ hasText: EN._global.history }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const opened = (await reads()).length
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.StudyBranchArms.study_branch_history_title, {
            branchUid: BRANCHES[0].branch_arm_uid,
          })
        )
        await expect(header(history, m.StudyBranchArms.name)).toHaveCount(1)
      }
      assert.equal((await reads()).length, opened)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study branches: a study without arms shows why the table is empty',
    async () => {
      const context = await open('emptyBranches')
      const { page, errors, setLanguage, reads, settled } = context
      const empty = body(page)
      await expect(empty).toHaveText(JA.StudyBranchArms.no_data)
      const before = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_branches)
        await expect(empty).toHaveText(m.StudyBranchArms.no_data)
        await expect(page.locator('.v-data-table-footer__info')).toHaveText(
          fill(m.NNTable.page_range, { start: 1, end: 0, total: 0 })
        )
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study cohorts: columns, arms and branches as read, row actions',
    async () => {
      const context = await open('cohorts')
      const { page, errors, setLanguage, reads, settled } = context
      const link = page.getByRole('link', { name: COHORT_NAME, exact: true })
      await expect(link).toBeVisible()
      const before = await settled()
      const columns = (m) => [
        '#',
        m.StudyCohorts.cohort_name,
        m.StudyCohorts.cohort_short_name,
        m.StudyCohorts.cohort_code,
        m.StudyCohorts.number_of_participants,
        m.StudyCohorts.arm_name,
        m.StudyCohorts.branch_arm_name,
        m._global.description,
        m._global.modified,
        m._global.modified_by,
      ]
      const actions = (m) => [
        m._global.edit,
        m._global.delete,
        m._global.history,
      ]
      await expect(
        table(page).getByRole('cell', { name: `● ${ARM_NAME}`, exact: true })
      ).toBeVisible()
      await expect(
        table(page).getByRole('cell', { name: `● ${BRANCH_NAME}`, exact: true })
      ).toBeVisible()
      await expectActions(page, JA, 1, actions(JA))
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_cohorts)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.StudyCohorts.add_study_cohort,
            exact: true,
          })
        ).toBeEnabled()
        await expect(
          table(page).getByRole('cell', { name: 'Cohort <desc>', exact: true })
        ).toBeVisible()
      }
      await expectActions(page, EN, 1, actions(EN))
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study epochs: columns, terms without a name, row actions and history',
    async () => {
      const context = await open('epochs')
      const { page, errors, setLanguage, reads, settled } = context
      const rows = body(page).locator('tr')
      const link = page.getByRole('link', {
        name: 'Screening <S>',
        exact: true,
      })
      await expect(link).toBeVisible()
      const before = await settled()
      const columns = (m) => [
        m.StudyEpochTable.number,
        m.StudyEpochTable.name,
        m.StudyEpochTable.type,
        m.StudyEpochTable.sub_type,
        m.StudyEpochTable.start_rule,
        m.StudyEpochTable.end_rule,
        m.StudyEpochTable.description,
        m.StudyEpochTable.visit_count,
        m.StudyEpochTable.colour,
      ]
      const actions = (m) => [
        m._global.edit,
        m._global.delete,
        m._global.history,
      ]
      await expectActions(page, JA, 2, actions(JA))
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_epochs)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.StudyEpochForm.add_title,
            exact: true,
          })
        ).toBeEnabled()
        // A term the server sent without a name is named by its uid; a missing term is "not configured".
        await expect(
          rows.first().getByText(
            fill(m.CTTermDisplay.term_unavailable, {
              uid: 'CTTerm_PINE_SUB',
            }),
            { exact: true }
          )
        ).toBeVisible()
        await expect(
          rows.nth(1).getByText(m.Workspace.not_configured, { exact: true })
        ).toBeVisible()
        await expect(
          rows.first().getByText('Informed <consent>', { exact: true })
        ).toBeVisible()
      }
      await expectActions(page, EN, 2, actions(EN))
      assert.equal((await reads()).length, before)

      // The epoch's history, opened in Japanese.
      await setLanguage('ja')
      await page
        .getByRole('button', { name: JA._global.actions, exact: true })
        .first()
        .click()
      await menuItems(page).filter({ hasText: JA._global.history }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const opened = (await reads()).length
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.StudyEpochTable.study_epoch_history_title, {
            epochUid: EPOCHS[0].uid,
          })
        )
        await expect(header(history, m.StudyEpochTable.name)).toHaveCount(1)
      }
      assert.equal((await reads()).length, opened)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study epochs: a locked study version offers no changes',
    async () => {
      const context = await open('lockedEpochs')
      const { page, errors, setLanguage } = context
      await expect(
        page.getByRole('link', { name: 'Screening <S>', exact: true })
      ).toBeVisible()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_epochs)
        await expect(
          page.getByRole('button', { name: m.StudyEpochForm.add_title })
        ).toBeDisabled()
        await expectActions(page, m, 2, [m._global.history])
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'study elements: columns, values as read and row actions',
    async () => {
      const context = await open('elements')
      const { page, errors, setLanguage, reads, settled } = context
      const link = page.getByRole('link', { name: ELEMENT_NAME, exact: true })
      await expect(link).toBeVisible()
      assert.equal(await link.locator('b').count(), 0)
      const before = await settled()
      const columns = (m) => [
        '#',
        m.StudyElements.el_type,
        m.StudyElements.el_sub_type,
        m.StudyElements.el_name,
        m.StudyElements.el_short_name,
        m.StudyElements.el_start_rule,
        m.StudyElements.el_end_rule,
        m.StudyElements.colour,
        m._global.description,
        m._global.modified,
        m._global.modified_by,
      ]
      const actions = (m) => [
        m._global.edit,
        m._global.delete,
        m._global.history,
      ]
      await expect(
        table(page).getByRole('link', { name: 'Treatment <type>', exact: true })
      ).toBeVisible()
      await expectActions(page, JA, 1, actions(JA))
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await setLanguage(language)
        await expectFrame(context, m, m.Sidebar.study.study_elements)
        await expectHeaders(page, columns(m))
        await expect(
          page.getByRole('button', {
            name: m.StudyElements.add_element,
            exact: true,
          })
        ).toBeEnabled()
        await expect(
          table(page).getByRole('cell', { name: 'Element <desc>', exact: true })
        ).toBeVisible()
      }
      await expectActions(page, EN, 1, actions(EN))
      assert.equal((await reads()).length, before)

      // The element's history, opened in English, rewords.
      await page
        .getByRole('button', { name: EN._global.actions, exact: true })
        .click()
      await menuItems(page).filter({ hasText: EN._global.history }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const opened = (await reads()).length
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.StudyElements.study_element_history_title, {
            elementUid: ELEMENTS[0].element_uid,
          })
        )
        await expect(header(history, m.StudyElements.el_name)).toHaveCount(1)
      }
      assert.equal((await reads()).length, opened)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )
})

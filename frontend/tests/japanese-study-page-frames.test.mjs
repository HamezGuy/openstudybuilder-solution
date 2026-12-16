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

// PLAN-42: the frames of the study pages whose title carries the study ID (activities, interventions, population,
// protocol elements, registry identifiers, criteria, data specifications, properties, purpose, status and title),
// rendered as the router opens them from the shipped English and Japanese catalogs with a synthetic PS-PINE-204
// study and typed doubles: the title with the study ID as one message, the page sections, the help and settings
// buttons, and the study title page with the form that defines it. The panels inside the frames are their own
// screens and are not part of this check. Values read from the server are drawn exactly as read and escaped once;
// a language change rewords the open page from what it already read: no new read, nothing sent, and the open
// section, typed text and focus stay.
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
const DESCRIPTION = {
  study_title: 'PINE <b>trial</b> of "pinetide" & placebo',
  study_short_title: 'PINE <short>',
}
const STUDIES = [
  {
    uid: 'Study_PINE_101',
    current_metadata: {
      identification_metadata: {
        project_number: 'PINE',
        project_name: 'Pine <programme>',
        study_id: 'PS-PINE-101',
      },
      study_description: {
        study_title: 'Earlier <i>PINE</i> study',
        study_short_title: 'PINE 101',
      },
    },
  },
]
const term = (uid, name, order) => ({
  term_uid: uid,
  sponsor_preferred_name: name,
  order,
})
const CRITERIA_TYPES = [
  term('C_PINE_CT_1', 'Inclusion <criteria>', 1),
  term('C_PINE_CT_2', 'Exclusion criteria', 2),
]

// The panels drawn inside the frames: each is its own screen.
const PANELS = [
  'components/studies/ScheduleOfActivities/ScheduleOfActivities.vue',
  'components/studies/WorkingSourceProjection.vue',
  'components/studies/StudyActivityTable.vue',
  'components/studies/SoaSettingsForm.vue',
  'components/studies/CompoundDosingTable.vue',
  'components/studies/CompoundTable.vue',
  'components/studies/InterventionOverview.vue',
  'components/studies/StudyStructureOverview.vue',
  'components/studies/StudyPopulationSummary.vue',
  'components/studies/StudyDesignPopulationTable.vue',
  'components/studies/ProtocolElementsObjectiveTable.vue',
  'components/studies/ProtocolElementsStudyPopulationSummary.vue',
  'components/studies/ProtocolElementsStudyDesign.vue',
  'components/studies/ProtocolElementsStudyIntervention.vue',
  'components/studies/ProtocolElementsProceduresAndActivities.vue',
  'components/studies/ProtocolFlowchart.vue',
  'components/studies/ProtocolTitlePage.vue',
  'components/studies/RegistryIdentifiersSummary.vue',
  'components/studies/EligibilityCriteriaTable.vue',
  'components/studies/StudyActivityInstancesTable.vue',
  'components/studies/StudyAuxiliaryDeviceTable.vue',
  'components/studies/OperationalSoa.vue',
  'components/studies/StudyTypeSummary.vue',
  'components/studies/InterventionTypeSummary.vue',
  'components/studies/OtherStudyAttributesTable.vue',
  'components/studies/StudyAgeRulesSummary.vue',
  'components/studies/ObjectiveTable.vue',
  'components/studies/EndpointTable.vue',
  'components/layout/UnderConstruction.vue',
  'components/studies/StudyIdentificationSummary.vue',
  'components/studies/StudyStatusTable.vue',
  'components/studies/StudySubpartsTable.vue',
  'components/studies/ProtocolVersionsTable.vue',
]
const panel = (file) => file.split('/').pop().replace('.vue', '')

// Each frame: the view, its route name, the open section, its title key, its section names and its first panel.
const FRAMES = {
  activities: {
    open: 1,
    help: 'panels',
    view: 'ActivitiesPage',
    route: 'StudyActivities',
    tab: 'list',
    title: (m) => m.ActivitiesView.title_with_study,
    sections: (m) => [m.ActivitiesView.tab1_title, m.ActivitiesView.tab2_title],
    panel: 'StudyActivityTable',
    settings: true,
  },
  interventions: {
    open: 0,
    help: 'dialog',
    view: 'InterventionsPage',
    route: 'StudyInterventions',
    tab: 'overview',
    title: (m) => m.StudyInterventionsView.title_with_study,
    sections: (m) => [
      m.Sidebar.study.study_intervention_overview,
      m.Sidebar.study.compounds,
      m.Sidebar.study.compound_dosings,
      m.Sidebar.study.other_interventions,
    ],
    panel: 'InterventionOverview',
  },
  population: {
    help: 'dialog',
    view: 'PopulationPage',
    route: 'StudyPopulation',
    title: (m) => m.StudyPopulationView.title_with_study,
    panel: 'StudyPopulationSummary',
  },
  protocol: {
    open: 1,
    help: 'dialog',
    view: 'ProtocolElements',
    route: 'ProtocolElements',
    tab: 'tab-1',
    title: (m) => m.StudyProtocolElementsView.title_with_study,
    sections: (m) => [
      m.Sidebar.study.protocol_title,
      m.StudyProtocolElementsView.protocol_soa,
      m.Sidebar.study.objective_endpoints_estimands,
      m.Sidebar.study.study_design,
      m.Sidebar.study.study_population,
      m.Sidebar.study.study_interventions_and_therapy,
      m.Sidebar.study.study_activities,
    ],
    panel: 'ProtocolFlowchart',
    settings: true,
  },
  registry: {
    help: 'dialog',
    view: 'RegistryIdentifiers',
    route: 'StudyRegistryIdentifiers',
    title: (m) => m.StudyRegistryIdentifiersView.title_with_study,
    panel: 'RegistryIdentifiersSummary',
  },
  specifications: {
    open: 1,
    help: 'panels',
    view: 'StudyDataSpecifications',
    route: 'StudyDataSpecifications',
    tab: 'operational',
    title: (m) => m.StudyDataSpecifications.title_with_study,
    sections: (m) => [
      m.StudyDataSpecifications.tab1_title,
      m.StudyDataSpecifications.tab2_title,
    ],
    panel: 'OperationalSoa',
    settings: true,
  },
  properties: {
    open: 1,
    help: 'panels',
    view: 'StudyProperties',
    route: 'StudyProperties',
    tab: 'attributes',
    title: (m) => m.StudyProperties.title_with_study,
    sections: (m) => [
      m.Sidebar.study.study_type,
      m.Sidebar.study.study_attributes,
      m.Sidebar.study.other_study_attributes,
      m.Sidebar.study.age_rules,
    ],
    panel: 'InterventionTypeSummary',
  },
  purpose: {
    open: 1,
    help: 'panels',
    view: 'StudyPurpose',
    route: 'StudyPurpose',
    tab: 'endpoints',
    title: (m) => m.StudyPurposeView.title_with_study,
    sections: (m) => [
      m.StudyPurposeView.study_objectives,
      m.StudyPurposeView.study_endpoints,
    ],
    panel: 'EndpointTable',
  },
  status: {
    open: 2,
    help: 'dialog',
    view: 'StudyStatus',
    route: 'StudyStatus',
    tab: 'subparts',
    title: (m) => m.StudyStatusView.title_with_study,
    sections: (m) => [
      m.StudyStatusView.tab1_title,
      m.StudyStatusView.tab2_title,
      m.StudyStatusView.tab3_title,
      m.StudyStatusView.tab4_title,
    ],
    panel: 'StudySubpartsTable',
  },
}

async function startServer(t) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const routes = [
    ...Object.values(FRAMES).map((f) => f.route),
    'StudySelectionCriteria',
    'StudyTitle',
  ]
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], crumbs: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      ...${JSON.stringify(routes)}.map((name) => ({ path: '/studies/:study_id/' + name + '/:tab?', name, component: page })),
    ] })
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export async function mount(component, path) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component)) })
      app.use(createPinia()).use(router).use(i18n).use(vuetify).use(formRules)
      app.provide('notificationHub', {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      })
      app.provide('roles', roles)
      app.config.globalProperties.$roles = roles
      await router.replace(path)
      app.mount('#app')
    }
  `
  const at = (route, tab) =>
    `/studies/${STUDY_UID}/${route}${tab ? '/' + tab : ''}`
  // Page name: [view, path, flags]. readOnly: the account may read studies but not write them. version: a locked
  // study version is shown. subStudy: the study is a sub-study that inherits its title. noId: the study ID has not
  // been read yet.
  const pages = {
    ...Object.fromEntries(
      Object.entries(FRAMES).map(([name, f]) => [
        name,
        [f.view, at(f.route, f.tab), {}],
      ])
    ),
    activitiesReadOnly: [
      'ActivitiesPage',
      at('StudyActivities', 'list'),
      { readOnly: true },
    ],
    statusNoId: ['StudyStatus', at('StudyStatus', 'subparts'), { noId: true }],
    criteria: ['StudyCriteria', at('StudySelectionCriteria'), {}],
    title: ['StudyTitle', at('StudyTitle'), {}],
    titleLocked: ['StudyTitle', at('StudyTitle'), { version: '1.0' }],
    titleSubStudy: ['StudyTitle', at('StudyTitle'), { subStudy: true }],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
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
    '@/api/study': `${io}
      export default {
        getStudyDescriptionMetadata: (uid) => read('description:' + uid,
          { current_metadata: { study_description: ${JSON.stringify(DESCRIPTION)} } }),
        getAll: () => read('studies', { items: ${JSON.stringify(STUDIES)} }),
        updateStudyDescription: (uid, data) => write('updateDescription:' + uid, data),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name, { items: ${JSON.stringify(CRITERIA_TYPES)} }),
      }`,
    // The protocol elements frame reads the study's visits for its SoA tab.
    '@/api/studyEpochs': `${io}
      export default {
        getStudyVisits: (uid, params) => read('visits:' + uid + ':' + JSON.stringify(params), { items: [] }),
      }`,
    '@/api/repository': 'export default {}',
    // The data specifications frame shows its auxiliary devices section behind a feature flag; none is switched on.
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => false })',
    // The shell's store: no side bar, so a frame draws its own section picker; breadcrumbs are recorded.
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ drawer: false, sidebarAutoMinimize: false, screenNavigation: null,
        addBreadcrumbsLevel: (title, to, index) => { window.fixture.crumbs[index] = title } })
      export const useAppStore = () => { window.fixture.store = store; return store }`,
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      const flags = window.fixture.flags
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}',
          study_parent_part: flags.subStudy ? { uid: 'Study_PINE_PARENT' } : null },
        studyId: flags.noId ? null : '${STUDY_ID}',
        selectedStudyVersion: flags.version ?? null,
        getSoaPreferences() { window.fixture.reads.push('soaPreferences') },
      }))`,
    '@/composables/accessGuard': `export const useAccessGuard = () => ({
      checkPermission: (role) => !(window.fixture.flags.readOnly && role === 'Study.Write') })`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-page-frames-test-'))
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
        name: 'page-frames-fixture',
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
          if (file && PANELS.includes(file)) return '\0panel:' + file
          return resolved
        },
        load(id) {
          if (id.startsWith('\0fixture:'))
            return doubles[id.slice('\0fixture:'.length)]
          if (id.startsWith('\0panel:'))
            return `import { h } from 'vue'
              export default { name: 'Panel', render: () => h('div', { 'data-panel': ${JSON.stringify(
                panel(id.slice('\0panel:'.length))
              )} }) }`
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
        name: 'page-frames-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [view, path] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import View from '@/views/studies/${view}.vue'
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
      reads,
      settled,
      writes: () => state('writes'),
      notices: () => state('notices'),
      sections: () =>
        page.evaluate(
          () =>
            window.fixture.store.screenNavigation?.choices.map(
              (choice) => choice.title
            ) ?? null
        ),
      focused: () => page.evaluate(() => document.activeElement?.value),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const title = (m, message, study = STUDY_ID) => fill(message(m), { study })

test('the study page frames read in Japanese and English, with the study ID in one title message', async (t) => {
  const open = await startServer(t)

  // Every new title differs between the languages, keeps its placeholder, and reads in English exactly as the
  // screen read before: the page name, a space and the study ID in brackets.
  const before = {
    ActivitiesView: EN.ActivitiesView.title,
    StudyInterventionsView: EN.Sidebar.study.study_interventions,
    StudyPopulationView: EN.StudyPopulationView.title,
    StudyProtocolElementsView: EN.StudyProtocolElementsView.title,
    StudyRegistryIdentifiersView: EN.StudyRegistryIdentifiersView.title,
    StudyCriteriaTable: EN.Sidebar.study.study_criteria,
    StudyDataSpecifications: EN.StudyDataSpecifications.title,
    StudyProperties: EN.Sidebar.study.study_properties,
    StudyPurposeView: EN.Sidebar.study.purpose,
    StudyStatusView: EN.StudyStatusView.title,
    StudyTitleView: EN.StudyTitleView.title,
    StudyTitleForm: EN.StudyTitleForm.title,
  }
  for (const [section, name] of Object.entries(before)) {
    assert.equal(
      fill(EN[section].title_with_study, { study: STUDY_ID }),
      `${name} (${STUDY_ID})`,
      section
    )
    assert.notEqual(JA[section].title_with_study, EN[section].title_with_study)
    assert.ok(JA[section].title_with_study.endsWith('（{study}）'), section)
  }

  await t.test(
    'each frame: the title, the sections, the open panel and the named buttons follow the language with no new read',
    async () => {
      for (const [name, frame] of Object.entries(FRAMES)) {
        const o = await open(name)
        const { page } = o
        const heading = page.locator('.page-title')
        await expect(heading, name).toHaveText(exactly(title(JA, frame.title)))
        await expect(
          page.locator(`[data-panel="${frame.panel}"]`),
          name
        ).toHaveCount(1)
        const count = await o.settled()
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect(heading, name).toHaveText(exactly(title(m, frame.title)))
          if (frame.sections) {
            await expect
              .poll(() => o.sections(), { message: name })
              .toEqual(frame.sections(m))
            await expect(
              page.locator('.section-picker .v-select__selection-text'),
              name
            ).toHaveText(frame.sections(m)[frame.open])
            await expect(
              page.getByLabel(m.Workspace.sections, { exact: true })
            ).toBeAttached()
          }
          await expect(
            // A help dialog is titled "Online help", a help menu "Online Help".
            heading.getByRole('button', {
              name:
                frame.help === 'dialog'
                  ? m._global.online_help_title
                  : m._global.online_help,
              exact: true,
            }),
            name
          ).toBeVisible()
          if (frame.settings)
            await expect(
              button(heading, m.ProtocolFlowchart.soa_settings),
              name
            ).toBeEnabled()
          await expect(
            page.locator(`[data-panel="${frame.panel}"]`),
            name
          ).toHaveCount(1)
        }
        assert.equal((await o.reads()).length, count, name)
        assert.deepEqual(await o.writes(), [], name)
        assert.deepEqual(o.errors, [], name)
        await page.close()
      }
    }
  )

  await t.test(
    'an account that may only read, a study ID not yet read, and the criteria types as read',
    async () => {
      const readOnly = await open('activitiesReadOnly')
      for (const [language, m] of LANGUAGES) {
        await readOnly.setLanguage(language)
        await expect(
          button(
            readOnly.page.locator('.page-title'),
            m.ProtocolFlowchart.soa_settings
          )
        ).toBeDisabled()
      }
      assert.deepEqual(readOnly.errors, [])
      await readOnly.page.close()

      // Before the study ID arrives the title reads as before: the page name and empty brackets.
      const noId = await open('statusNoId')
      for (const [language, m] of LANGUAGES) {
        await noId.setLanguage(language)
        await expect(noId.page.locator('.page-title')).toHaveText(
          exactly(fill(m.StudyStatusView.title_with_study, { study: '' }))
        )
      }
      assert.equal(
        fill(EN.StudyStatusView.title_with_study, { study: '' }),
        `${EN.StudyStatusView.title} ()`
      )
      assert.deepEqual(noId.errors, [])
      await noId.page.close()

      const o = await open('criteria')
      const { page } = o
      const tabs = page.getByRole('tab')
      await expect(tabs).toHaveText(
        CRITERIA_TYPES.map((c) => c.sponsor_preferred_name)
      )
      await expect(
        page.locator('[data-panel="EligibilityCriteriaTable"]')
      ).toHaveCount(1)
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(title(m, (c) => c.StudyCriteriaTable.title_with_study))
        )
        // The criteria types are terms as read, in every language.
        await expect(tabs).toHaveText(
          CRITERIA_TYPES.map((c) => c.sponsor_preferred_name)
        )
        await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
        await expect(
          button(page.locator('.page-title'), m._global.online_help)
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'study title page and its form: values as read, named buttons and fields, a cancel prompt and a save',
    async () => {
      const o = await open('title')
      const { page } = o
      const heading = page.locator('.page-title')
      const values = page.locator('[data-cy="study-title-field"]')
      await expect(values).toHaveText([
        DESCRIPTION.study_title,
        DESCRIPTION.study_short_title,
      ])
      await expect(values.locator('b')).toHaveCount(0)
      const edit = (m) => button(heading, m.StudyTitleView.edit_title)
      const count = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(heading).toHaveText(
          exactly(title(m, (c) => c.StudyTitleView.title_with_study))
        )
        for (const text of [
          m.StudyTitleView.title,
          m.StudyTitleView.short_title,
          m._help.StudyTitleView.general,
        ])
          await expect(
            page.locator('.v-sheet').getByText(text, { exact: true })
          ).toBeVisible()
        await expect(edit(m)).toBeEnabled()
        // The test hook stays the same in every language.
        await expect(edit(m)).toHaveAttribute('data-cy', 'Edit study title')
        await expect(page.getByRole('alert')).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)

      // The form, opened in Japanese: its title, fields, hints, the studies to copy from as read.
      await o.setLanguage('ja')
      await edit(JA).click()
      const form = page.locator('.v-overlay--active .v-card').first()
      const field = (m, key) =>
        form.getByRole('textbox', { name: m.StudyTitleForm[key], exact: true })
      await expect(field(JA, 'title_label')).toHaveValue(
        DESCRIPTION.study_title
      )
      await expect(field(JA, 'short_title')).toHaveValue(
        DESCRIPTION.study_short_title
      )
      await expect(form.locator('tbody tr').first()).toContainText(
        'Earlier <i>PINE</i> study'
      )
      // The title is text: no markup is drawn from it (the copy buttons' icons are the only <i>).
      await expect(form.locator('tbody i:not(.v-icon)')).toHaveCount(0)
      // A required message already on screen follows the language: the title cleared and left, with no new read and
      // nothing sent.
      await field(JA, 'title_label').fill('')
      await field(JA, 'title_label').blur()
      await expect(field(JA, 'title_label')).toHaveAccessibleDescription(
        JA._errors.required
      )
      const emptyCount = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(field(m, 'title_label')).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(field(m, 'short_title')).toHaveAccessibleDescription(
          m.StudyTitleForm.short_title_hint
        )
      }
      assert.equal((await o.reads()).length, emptyCount)
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await field(JA, 'title_label').fill('PINE <revised> title')
      await field(JA, 'title_label').focus()
      const formCount = await o.settled()
      const headers = (m) => [
        m.StudyTitleForm.project_id,
        m.StudyTitleForm.project_name,
        m.StudyTitleForm.study_id,
        m.StudyTitleForm.study_title,
        m.StudyTitleForm.short_title,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.page-title')).toHaveText(
          exactly(title(m, (c) => c.StudyTitleForm.title_with_study))
        )
        await expect(field(m, 'title_label')).toHaveAccessibleDescription(
          m.StudyTitleForm.title_hint
        )
        await expect(field(m, 'short_title')).toHaveAccessibleDescription(
          m.StudyTitleForm.short_title_hint
        )
        for (const text of [
          m.StudyTitleForm.global_help,
          m.StudyTitleForm.copy_title,
        ])
          await expect(
            form.getByText(text, { exact: true }).first()
          ).toBeVisible()
        for (const header of headers(m))
          await expect(
            form.locator('thead th').filter({ hasText: exactly(header) })
          ).toHaveCount(1)
        await expect(button(form, m.StudyTitleForm.copy_title)).toHaveCount(
          STUDIES.length
        )
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(form, name)).toBeVisible()
        await expect(field(m, 'title_label')).toHaveValue(
          'PINE <revised> title'
        )
        assert.equal(await o.focused(), 'PINE <revised> title')
      }
      assert.equal((await o.reads()).length, formCount)
      assert.deepEqual(await o.writes(), [])

      // Cancel with a change asks first, in the language shown; staying keeps the typed title.
      await o.setLanguage('ja')
      await button(form, JA._global.cancel).click()
      const prompt = page.locator('.v-overlay--active', {
        hasText: JA._global.cancel_changes,
      })
      await expect(prompt.getByText(JA._global.cancel_changes)).toBeVisible()
      await expect(button(prompt.last(), JA._global.continue)).toBeVisible()
      await button(prompt.last(), JA._global.cancel).click()
      await expect(field(JA, 'title_label')).toHaveValue('PINE <revised> title')

      // Copy a title from the earlier study, then save in English: the description as typed and copied, and the
      // notice in English.
      await button(form, JA.StudyTitleForm.copy_title).click()
      await expect(field(JA, 'title_label')).toHaveValue(
        'Earlier <i>PINE</i> study'
      )
      await o.setLanguage('en')
      await button(form, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'updateDescription:' + STUDY_UID,
          data: {
            study_title: 'Earlier <i>PINE</i> study',
            study_short_title: 'PINE 101',
          },
        },
      ])
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: EN.StudyTitleForm.update_success }])
      assert.deepEqual(o.errors, [])
      await page.close()

      // A locked study version, and a sub-study that inherits its title: the edit button stays named and is off.
      for (const name of ['titleLocked', 'titleSubStudy']) {
        const view = await open(name)
        for (const [language, m] of LANGUAGES) {
          await view.setLanguage(language)
          await expect(
            button(
              view.page.locator('.page-title'),
              m.StudyTitleView.edit_title
            )
          ).toBeDisabled()
          if (name === 'titleSubStudy')
            await expect(
              view.page.getByText(m._global.sub_study_edit_warning, {
                exact: true,
              })
            ).toBeVisible()
        }
        assert.deepEqual(view.errors, [])
        await view.page.close()
      }
    }
  )
})

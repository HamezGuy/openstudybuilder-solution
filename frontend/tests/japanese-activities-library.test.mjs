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

// PLAN-42: the activities library (activities, groups, instances, instance and item classes, non-standard
// variables and the activity instance overview), the table frame every library and study table draws with
// (column menus and chooser, filter bar, footer, dates, history and export confirmation) and the page help
// buttons, rendered from the shipped English and Japanese catalogs with synthetic PS-PINE-204 library rows and
// typed doubles of the library API. Values read from the server are drawn exactly as read and escaped once; the
// status a tab sends stays the same code in every language; a language change rewords the open screen from
// what it already read: no new read, and the chosen tab, typed search, hidden column, filter bar, open
// dialog and focus stay.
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

const ACTIVITY = {
  uid: 'Activity_PINE_101',
  name: 'Haemoglobin <b>A1c</b> & "PINE"',
  name_sentence_case: 'haemoglobin a1c',
  library_name: 'Sponsor',
  activity_groupings: [
    {
      activity_group_uid: 'ActivityGroup_PINE_1',
      activity_group_name: 'Laboratory 検査',
      activity_subgroup_uid: 'ActivitySubGroup_PINE_1',
      activity_subgroup_name: 'Haematology <i>panel</i>',
    },
  ],
  synonyms: ['HbA1c'],
  definition: 'Glycated haemoglobin',
  nci_concept_id: 'C64849',
  nci_concept_name: 'Hemoglobin A1C Measurement',
  abbreviation: 'HbA1c',
  is_data_collected: true,
  is_used_by_legacy_instances: false,
  start_date: '2025-06-02T09:30:00Z',
  author_username: 'pine.librarian@example.org',
  status: 'Final',
  version: '1.0',
  possible_actions: ['inactivate', 'new_version'],
}
const INSTANCE = {
  uid: 'ActivityInstance_PINE_7',
  name: 'HbA1c <V01> blood',
  library_name: 'Sponsor',
  activity_instance_class: { name: 'NumericFinding' },
  activity_groupings: [
    {
      activity_group: { uid: 'ActivityGroup_PINE_1', name: 'Laboratory 検査' },
      activity_subgroup: {
        uid: 'ActivitySubGroup_PINE_1',
        name: 'Haematology',
      },
      activity: { uid: 'Activity_PINE_101', name: ACTIVITY.name },
    },
  ],
  nci_concept_id: 'C64849',
  topic_code: 'HBA1C_BLD',
  adam_param_code: 'HBA1C',
  is_research_lab: false,
  is_required_for_activity: true,
  is_default_selected_for_activity: false,
  is_data_sharing: true,
  is_legacy_usage: false,
  start_date: '2025-06-02T09:30:00Z',
  author_username: 'pine.librarian@example.org',
  status: 'Draft',
  version: '0.2',
  // A date-only value: the calendar day must not move in either language.
  groupings_start_date: '2026-03-31',
  groupings_status: 'Final',
  groupings_version: '1.0',
  possible_actions: ['approve', 'edit', 'delete'],
  groupings_possible_actions: ['new_version'],
}
const NSV = {
  uid: 'ActivityItemClass_PINE_NSV1',
  name: 'Fasting <status>',
  label: 'Fasting & "fed"',
  non_standard_variable: {
    code: 'LBFAST',
    is_multiple: false,
    is_cdisc_defined: true,
  },
  valid_codelists: [{ submission_value: 'NY' }],
  start_date: '2025-06-02T09:30:00Z',
  author_username: 'pine.librarian@example.org',
  version: '1.0',
  status: 'Final',
  possible_actions: ['new_version'],
}
const ITEM_CLASS = {
  uid: 'ActivityItemClass_PINE_2',
  name: 'unit_dimension',
  label: 'Unit <dimension>',
  definition: 'The dimension of a unit & "scale"',
  nci_concept_id: 'C70834',
  start_date: '2025-06-02T09:30:00Z',
  author_username: 'pine.librarian@example.org',
  version: '1.0',
  status: 'Final',
}
const INSTANCE_CLASS = {
  uid: 'ActivityInstanceClass_PINE_1',
  name: 'Finding <root>',
  definition: 'Root class',
  is_domain_specific: false,
  library_name: 'Sponsor',
  start_date: '2025-06-02T09:30:00Z',
  version: '1.0',
  status: 'Final',
  level: 0,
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
    import filters from '@/filters'
    window.fixture = { i18n, reads: [], notices: [] }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/instances/:id/:version?', component: page, name: 'ActivityInstanceOverview' },
      ...['ActivityOverview', 'GroupOverview', 'SubgroupOverview', 'ActivityItemClassOverview',
        'ActivityInstanceClassOverview', 'ActivityInstanceParentClassOverview', 'Activities']
        .map((name) => ({ path: '/' + name + '/:id?/:version?/:tab?', component: page, name })),
    ] })
    const roles = { LIBRARY_READ: 'Library.Read', LIBRARY_WRITE: 'Library.Write' }
    export async function mount(component, props = {}, path = '/') {
      const app = createApp({ render: () => h(Suspense, null, () => h(component, props)) })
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
  const pages = {
    activities: `import { mount } from '/prelude.js'
      import Table from '@/components/library/ActivitiesTable.vue'
      await mount(Table, { source: 'activities' })`,
    groups: `import { mount } from '/prelude.js'
      import Table from '@/components/library/ActivitiesTable.vue'
      await mount(Table, { source: 'activity-groups' })`,
    instances: `import { mount } from '/prelude.js'
      import Table from '@/components/library/ActivitiesTable.vue'
      await mount(Table, { source: 'activity-instances' })`,
    nsv: `import { mount } from '/prelude.js'
      import Table from '@/components/library/NonStandardVariablesTable.vue'
      await mount(Table)`,
    classes: `import { mount } from '/prelude.js'
      import { h } from 'vue'
      import ItemClasses from '@/components/library/ActivityItemClassTable.vue'
      import InstanceClasses from '@/components/library/ActivityInstanceClassTable.vue'
      await mount({ render: () => h('div', [
        h('section', { 'data-cy': 'item-classes' }, [h(ItemClasses)]),
        h('section', { 'data-cy': 'instance-classes' }, [h(InstanceClasses)]),
      ]) })`,
    overview: `import { mount } from '/prelude.js'
      import Overview from '@/components/library/ActivityInstanceOverview.vue'
      await mount(Overview, {
        source: 'activity-instances',
        itemUid: '${INSTANCE.uid}',
        itemOverview: {
          activity_instance: window.fixture.overviewInstance,
          activity_groupings_versions: ['2.0', '1.0'],
        },
      }, '/instances/${INSTANCE.uid}/0.2')`,
    help: `import { mount } from '/prelude.js'
      import { h } from 'vue'
      import HelpButton from '@/components/tools/HelpButton.vue'
      import HelpButtonWithPanels from '@/components/tools/HelpButtonWithPanels.vue'
      await mount({ render: () => h('div', [
        h('section', { 'data-cy': 'plain-help' }, [h(HelpButton, { helpText: '<p>PINE help</p>' })]),
        h('section', { 'data-cy': 'titled-help' }, [h(HelpButton, { title: 'PS-PINE-204 <help> & "notes"' })]),
        h('section', { 'data-cy': 'panel-help' }, [h(HelpButtonWithPanels, { items: ['ActivityTable.activities'] })]),
      ]) })`,
  }
  const read = `
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: JSON.parse(JSON.stringify(data)) })
    }`
  const ROWS = {
    activities: [ACTIVITY],
    'activity-groups': [],
    'activity-instances': [INSTANCE],
  }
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
    '@/api/activities': `${read}
      const rows = ${JSON.stringify(ROWS)}
      window.fixture.overviewInstance = ${JSON.stringify({ ...INSTANCE, activity_name: ACTIVITY.name })}
      export default {
        get(params, source) {
          window.fixture.reads.push({ source, filters: params.filters ?? null,
            search: (params.filters && JSON.parse(params.filters)['*']?.v) || null, status: params.status ?? null })
          return Promise.resolve({ data: { items: JSON.parse(JSON.stringify(rows[source])), total: rows[source].length } })
        },
        getAuditTrail: () => read('getAuditTrail', { items: [], total: 0 }),
        getVersions: () => read('getVersions', [${JSON.stringify(INSTANCE)}]),
        getObject: () => read('getObject', ${JSON.stringify(INSTANCE)}),
        getActivityInstanceGroupings: (uid, version) => read('getActivityInstanceGroupings:' + version, {
          start_date: '2026-03-31', end_date: null, status: 'Final',
          change_description: 'Moved to <b>Haematology</b> & "PINE"', author_username: 'pine.librarian@example.org',
          possible_actions: ['new_version'],
          activity_groupings: [
            { activity_group: { uid: 'ActivityGroup_PINE_1', name: 'Laboratory 検査', version: '1.0', status: 'Final' },
              activity_subgroup: { uid: 'ActivitySubGroup_PINE_1', name: 'Haematology', version: '2.0', status: 'Draft' },
              activity: { uid: 'Activity_PINE_101', name: ${JSON.stringify(ACTIVITY.name)}, version: '1.0', status: 'Final' } },
          ],
        }),
        getActivityInstanceItems: () => read('getActivityInstanceItems', [
          { activity_item_class: { name: 'test_code', data_type_name: 'Character' },
            ct_terms: [{ name: 'HbA1c <glycated>', submission_value: 'HBA1C' }] },
        ]),
        getSubGroups: () => read('getSubGroups', { items: [] }),
      }`,
    '@/api/activityItemClasses': `${read}
      export default {
        getAll(params) {
          window.fixture.reads.push({ source: params.is_nsv ? 'nsv' : 'item-classes', filters: params.filters ?? null })
          const items = params.is_nsv ? [${JSON.stringify(NSV)}] : [${JSON.stringify(ITEM_CLASS)}]
          return Promise.resolve({ data: { items: JSON.parse(JSON.stringify(items)), total: 1 } })
        },
        getVersions: () => read('getVersions', { items: [], total: 0 }),
        getActivityItemClassVersions: () => read('getActivityItemClassVersions', [${JSON.stringify(ITEM_CLASS)}]),
      }`,
    '@/api/activityInstanceClasses': `${read}
      export default {
        getAll: () => read('instance-classes', { items: [${JSON.stringify(INSTANCE_CLASS)}] }),
        getVersions: () => read('getVersions', { items: [], total: 0 }),
        getActivityInstanceClassVersions: () => read('getActivityInstanceClassVersions', [${JSON.stringify(INSTANCE_CLASS)}]),
      }`,
    '@/api/columnData': `${read}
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
  // Forms and dialogs these screens open are not part of this check.
  const STUBS = [
    'components/library/ActivitiesForm.vue',
    'components/library/RequestedActivitiesForm.vue',
    'components/library/ActivitiesGroupsForm.vue',
    'components/library/ActivityInstanceForm.vue',
    'components/library/ActivityInstanceLinkingForm.vue',
    'components/library/ActivitiesCreateSponsorFromRequestedForm.vue',
    'components/library/NonStandardVariableForm.vue',
    'components/library/ActivityItemClassForm.vue',
    'components/library/ActivityInstanceClassForm.vue',
    'components/tools/FeatureDisabledDialog.vue',
    'components/tools/YamlViewer.vue',
  ]
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-activities-library-test-'))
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
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'activities-library-fixture',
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
        name: 'activities-library-pages',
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
      // The date checks read a fixed instant's day and minute: pin the zone so they hold on any machine.
      timezoneId: 'UTC',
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
    return { page, errors, setLanguage, reads }
  }
}

test('the activities library and its tables read in Japanese and English and keep server values as read', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages.
  for (const [section, key] of [
    ['_global', 'online_help_title'],
    ['_global', 'final'],
    ['_global', 'retired'],
    ['NNTable', 'page_range'],
    ['NNTable', 'page_range_unknown_total'],
    ['NNTable', 'rows_per_page_label'],
    ['NNTable', 'first_page'],
    ['NNTable', 'previous_page'],
    ['NNTable', 'next_page'],
    ['NNTable', 'last_page'],
    ['ActivityInstanceOverview', 'grouping_item_version'],
  ])
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)

  await t.test(
    'activities: tabs, columns, frame, menus, dates and values',
    async () => {
      const { page, errors, setLanguage, reads } = await open('activities')
      const table = page.locator('[data-cy="data-table"]')
      const link = page.getByRole('link', { name: ACTIVITY.name, exact: true })
      await expect(link).toBeVisible()
      const tabs = page.locator('.layoutSelector .v-btn')
      const header = (title) =>
        table.locator('thead th').filter({ hasText: title }).first()

      const expectWords = async (m) => {
        await expect(tabs).toHaveText([
          m._global.all,
          m._global.final,
          m._global.retired,
          m._global.draft,
        ])
        for (const title of [
          m._global.library,
          m.ActivityTable.activity_group,
          m.ActivityTable.activity_name,
          m.ActivityTable.nci_concept_id,
          m.ActivityTable.is_data_collected,
          m._global.modified,
          m._global.status,
          m._global.version,
        ])
          await expect(header(title)).toBeVisible()
        await expect(page.locator('.v-data-table-footer__info')).toHaveText(
          fill(m.NNTable.page_range, { start: 1, end: 1, total: 1 })
        )
        await expect(
          page.locator('.v-data-table-footer__items-per-page > span')
        ).toHaveText(m.NNTable.rows_per_page_label)
        for (const name of [
          m.NNTable.first_page,
          m.NNTable.previous_page,
          m.NNTable.next_page,
          m.NNTable.last_page,
          m.NNTableTooltips.filters,
          m.NNTableTooltips.select_columns,
          m.NNTableTooltips.history,
          m.ActivityForms.add_activity,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toBeAttached()
        await expect(
          page.getByRole('textbox', { name: m._global.search })
        ).toBeVisible()
        // Yes and No of a boolean column, worded by the shared formatter.
        await expect(
          table.getByRole('cell', { name: m._global.yes, exact: true })
        ).toHaveCount(1)
        await expect(
          table.getByRole('cell', { name: m._global.no, exact: true })
        ).toHaveCount(1)
      }

      // Japanese, and the values read from the server drawn as read and escaped once.
      await expectWords(JA)
      await expect(header(JA.ActivityTable.activity_subgroup)).toBeVisible()
      assert.equal(await link.locator('b').count(), 0)
      await expect(
        table.getByRole('link', { name: 'Laboratory 検査', exact: true })
      ).toBeVisible()
      await expect(
        table.getByText('Haematology <i>panel</i>', { exact: true })
      ).toBeVisible()
      await expect(table.getByText(JA.RecordStates.final, { exact: true })).toBeVisible()
      await expect(table.getByText('C64849', { exact: true })).toBeVisible()
      // A relative date and its full date in the interface language.
      const modified = table.locator('tbody td span').filter({ hasText: /前$/ })
      await expect(modified).toHaveCount(1)
      await modified.hover()
      await expect(
        page.locator('.v-overlay--active .v-overlay__content')
      ).toHaveText(/^\s*2025年6月2日 \d{1,2}:30\s*$/)
      await page.mouse.move(0, 0)

      // The first read asked for the Final tab with its status code.
      const first = (await reads()).at(-1)
      assert.deepEqual(JSON.parse(first.filters).status, { v: ['Final'] })

      // Choose the Retired tab: the code sent is the same in every language.
      await tabs.filter({ hasText: JA._global.retired }).click()
      await expect.poll(async () => (await reads()).length).toBe(2)
      assert.deepEqual(JSON.parse((await reads()).at(-1).filters).status, {
        v: ['Retired'],
      })

      // Row actions.
      await page.locator('[data-cy="table-item-action-button"]').click()
      await expect(
        page.locator('.v-overlay--active .v-list-item-title')
      ).toHaveText([
        JA._global.new_version,
        JA._global.inactivate,
        JA._global.history,
      ])
      await page.keyboard.press('Escape')

      // A column menu offers the column actions; every filterable column is already in the filter bar.
      const groupColumn = header(JA.ActivityTable.activity_group)
      await groupColumn.hover()
      await groupColumn.getByRole('button').click()
      const menu = page.locator('.v-overlay--active .v-list')
      await expect(menu.getByRole('button')).toHaveText([
        JA.NNTable.sort_asc,
        JA.NNTable.sort_desc,
        JA.NNTable.remove_from_filter,
        JA.NNTable.hide_column,
      ])
      await page.keyboard.press('Escape')

      // Hide the subgroup column through its menu.
      const subgroupColumn = header(JA.ActivityTable.activity_subgroup)
      await subgroupColumn.hover()
      await subgroupColumn.getByRole('button').click()
      await menu.getByRole('button', { name: JA.NNTable.hide_column }).click()
      await expect(header(JA.ActivityTable.activity_subgroup)).toHaveCount(0)

      // Open the filter bar and type a search.
      await page
        .getByRole('button', { name: JA.NNTableTooltips.filters })
        .click()
      const filterBar = page.locator('[data-cy="filter-field"]')
      await expect(
        filterBar.filter({ hasText: JA.ActivityTable.activity_group })
      ).toBeVisible()
      const search = page.getByRole('textbox', { name: JA._global.search })
      await search.fill('Haemo')
      await expect.poll(async () => (await reads()).length).toBe(3)
      assert.equal((await reads()).at(-1).search?.[0], 'Haemo')
      await search.focus()

      // ja -> en -> ja: everything rewords; nothing is read again; tab, search, hidden column, filter bar and
      // focus stay.
      const before = (await reads()).length
      for (const [language, m] of [
        ['en', EN],
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        await expect(tabs).toHaveText([
          m._global.all,
          m._global.final,
          m._global.retired,
          m._global.draft,
        ])
        await expect(tabs.filter({ hasText: m._global.retired })).toHaveClass(
          /v-btn--active/
        )
        await expect(header(m.ActivityTable.activity_group)).toBeVisible()
        await expect(header(m.ActivityTable.activity_subgroup)).toHaveCount(0)
        await expect(
          filterBar.filter({ hasText: m.ActivityTable.activity_group })
        ).toBeVisible()
        await expect(
          filterBar.filter({ hasText: m.ActivityTable.activity_subgroup })
        ).toBeVisible()
        await expect(
          page.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('Haemo')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'Haemo'
        )
        await expect(page.locator('.v-data-table-footer__info')).toHaveText(
          fill(m.NNTable.page_range, { start: 1, end: 1, total: 1 })
        )
      }
      assert.equal((await reads()).length, before)
      // English, the shipped English wording.
      await expectWords(EN)
      await expect(
        table.locator('tbody td span').filter({ hasText: /ago$/ })
      ).toHaveCount(1)
      await expect(link).toBeVisible()

      // The open column chooser rewords its switches and keeps the hidden column off.
      await page
        .getByRole('button', { name: EN.NNTableTooltips.select_columns })
        .click()
      const chooser = page.locator('[data-cy="show-columns-form"]')
      for (const [language, m] of [
        ['en', EN],
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        await expect(
          chooser.getByText(m.NNTable.select_columns, { exact: true })
        ).toBeVisible()
        await expect(
          chooser.getByRole('checkbox', {
            name: m.ActivityTable.activity_group,
            exact: true,
          })
        ).toBeChecked()
        await expect(
          chooser.getByRole('checkbox', {
            name: m.ActivityTable.activity_subgroup,
            exact: true,
          })
        ).not.toBeChecked()
      }
      await page.keyboard.press('Escape')
      await expect(chooser).toHaveCount(0)
      assert.equal((await reads()).length, before)

      // The column menu tells the filter action apart by what it does, not by comparing translated text.
      const englishGroup = header(EN.ActivityTable.activity_group)
      await englishGroup.hover()
      await englishGroup.getByRole('button').click()
      await expect(menu.getByRole('button')).toHaveText([
        EN.NNTable.sort_asc,
        EN.NNTable.sort_desc,
        EN.NNTable.remove_from_filter,
        EN.NNTable.hide_column,
      ])
      await menu
        .getByRole('button', { name: EN.NNTable.remove_from_filter })
        .click()
      await expect(
        filterBar.filter({ hasText: EN.ActivityTable.activity_group })
      ).toHaveCount(0)
      await englishGroup.hover()
      await englishGroup.getByRole('button').click()
      await expect(menu.getByRole('button').nth(2)).toHaveText(
        EN.NNTable.add_to_filter
      )
      await page.keyboard.press('Escape')
      await setLanguage('ja')
      const japaneseGroup = header(JA.ActivityTable.activity_group)
      await japaneseGroup.hover()
      await japaneseGroup.getByRole('button').click()
      await expect(menu.getByRole('button').nth(2)).toHaveText(
        JA.NNTable.add_to_filter
      )
      await menu.getByRole('button', { name: JA.NNTable.add_to_filter }).click()
      await expect(
        filterBar.filter({ hasText: JA.ActivityTable.activity_group })
      ).toBeVisible()

      // The Final tab in English sends the same code as before.
      await setLanguage('en')
      await tabs.filter({ hasText: EN._global.final }).click()
      await expect.poll(async () => (await reads()).length).toBe(before + 1)
      assert.deepEqual(JSON.parse((await reads()).at(-1).filters).status, {
        v: ['Final'],
      })

      // The table's export confirmation, opened after the language changed, is worded in the current
      // language; cancelling it exports and reads nothing.
      for (const m of [EN, JA]) {
        await setLanguage(m === EN ? 'en' : 'ja')
        await page
          .getByRole('button', { name: m.DataTableExportButton.export })
          .click()
        await page
          .locator('.v-overlay--active .v-list-item')
          .filter({ hasText: 'CSV' })
          .click()
        const dialog = page.locator('.v-overlay--active .v-card').filter({
          hasText: m.NNTable.export_confirmation,
        })
        await expect(dialog.locator('[data-cy="continue-popup"]')).toHaveText(
          m._global.continue
        )
        await expect(dialog.locator('[data-cy="cancel-popup"]')).toHaveText(
          m._global.cancel
        )
        await dialog.locator('[data-cy="cancel-popup"]').click()
        await expect(dialog).toHaveCount(0)
      }
      assert.equal((await reads()).length, before + 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('activity groups: the empty table', async () => {
    const { page, errors, setLanguage, reads } = await open('groups')
    const empty = page.locator('[data-cy="data-table"] tbody')
    await expect(empty).toHaveText(JA.NNTable.no_data)
    await expect(page.locator('.v-data-table-footer__info')).toHaveText(
      fill(JA.NNTable.page_range, { start: 1, end: 0, total: 0 })
    )
    const count = (await reads()).length
    await setLanguage('en')
    await expect(empty).toHaveText(EN.NNTable.no_data)
    await expect(page.locator('.v-data-table-footer__info')).toHaveText(
      fill(EN.NNTable.page_range, { start: 1, end: 0, total: 0 })
    )
    assert.equal((await reads()).length, count)
    assert.deepEqual(errors, [])
    await page.close()
  })

  await t.test(
    'activity instances: instance actions, groupings columns, rows per page',
    async () => {
      const { page, errors, setLanguage, reads } = await open('instances')
      const table = page.locator('[data-cy="data-table"]')
      await expect(
        table.getByRole('link', { name: INSTANCE.name, exact: true })
      ).toBeVisible()
      // The tab is sent as the status parameter of the instances read.
      assert.equal((await reads()).at(-1).status, 'Final')
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await setLanguage(language)
        for (const title of [
          m.ActivityTable.type,
          m.ActivityTable.instance,
          m.ActivityTable.groupings_modified,
          m.ActivityTable.groupings_status,
          m.ActivityTable.groupings_version,
        ])
          await expect(
            table.locator('thead th').filter({ hasText: title }).first()
          ).toBeVisible()
        // The date-only groupings date keeps its calendar day.
        await expect(
          table.getByText(
            language === 'ja'
              ? /^2026年3月31日 0:00$/
              : /^Mar 31, 2026, 12:00 AM$/
          )
        ).toBeVisible()
        await page.locator('[data-cy="table-item-action-button"]').click()
        await expect(
          page.locator('.v-overlay--active .v-list-item-title')
        ).toHaveText([
          m.ActivitiesTable.approve_attributes,
          m.ActivitiesTable.edit_attributes,
          m.ActivitiesTable.new_version_groupings,
          m._global.delete,
          m.ActivitiesTable.history_attributes,
          m.ActivitiesTable.history_groupings,
        ])
        await page.keyboard.press('Escape')
        // The "All" choice of rows per page.
        await expect(
          page.getByRole('combobox', { name: m.Settings.rows })
        ).toHaveValue('10')
        await page
          .locator('.v-data-table-footer__items-per-page .v-field')
          .click()
        await expect(
          page.locator('.v-overlay--active .v-list-item-title').last()
        ).toHaveText(m._global.all)
        await page.keyboard.press('Escape')
      }
      assert.equal((await reads()).length, 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('non-standard variables: tabs and columns', async () => {
    const { page, errors, setLanguage, reads } = await open('nsv')
    const table = page.locator('[data-cy="data-table"]')
    await expect(
      table.getByRole('link', { name: NSV.name, exact: true })
    ).toBeVisible()
    await expect(
      table.getByText(NSV.label, { exact: true })
    ).toBeVisible()
    const tabs = page.locator('.layoutSelector .v-btn')
    await tabs.filter({ hasText: JA._global.final }).click()
    await expect.poll(async () => (await reads()).length).toBe(2)
    assert.deepEqual(JSON.parse((await reads()).at(-1).filters).status, {
      v: ['Final'],
    })
    for (const [language, m] of [
      ['ja', JA],
      ['en', EN],
    ]) {
      await setLanguage(language)
      await expect(tabs).toHaveText([
        m._global.all,
        m._global.final,
        m._global.draft,
        m._global.retired,
      ])
      await expect(tabs.filter({ hasText: m._global.final })).toHaveClass(
        /v-btn--active/
      )
      for (const title of [
        m.NonStandardVariablesTable.nsv_code,
        m.NonStandardVariablesTable.nsv_label,
        m.NonStandardVariablesTable.codelist_codes,
        m._global.modified_by,
      ])
        await expect(
          table.locator('thead th').filter({ hasText: title }).first()
        ).toBeVisible()
      await expect(
        page.getByRole('button', {
          name: m.NonStandardVariablesTable.add_nsv,
          exact: true,
        })
      ).toBeVisible()
    }
    assert.equal((await reads()).length, 2)
    assert.deepEqual(errors, [])
    await page.close()
  })

  await t.test(
    'instance and item classes: columns, actions and an open history',
    async () => {
      const { page, errors, setLanguage, reads } = await open('classes')
      const items = page.locator('[data-cy="item-classes"]')
      const classes = page.locator('[data-cy="instance-classes"]')
      await expect(
        items.getByRole('link', { name: ITEM_CLASS.name, exact: true })
      ).toBeVisible()
      await expect(
        classes.getByRole('link', { name: INSTANCE_CLASS.name, exact: true })
      ).toBeVisible()
      await expect(
        items.getByText(ITEM_CLASS.label, { exact: true })
      ).toBeVisible()
      // Open the history of the item class from its row actions.
      await items.locator('[data-cy="table-item-action-button"]').click()
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: JA._global.history })
        .click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const count = (await reads()).length
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await setLanguage(language)
        for (const title of [
          m.ActivityItemClassTable.label,
          m.ActivityItemClassTable.nci_concept_id,
          m._global.modified_by,
        ])
          await expect(
            items.locator('thead th').filter({ hasText: title }).first()
          ).toBeAttached()
        for (const title of [
          m.ActivityInstanceClassTable.domain_specific,
          m._global.library,
          m._global.definition,
        ])
          await expect(
            classes.locator('thead th').filter({ hasText: title }).first()
          ).toBeAttached()
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.ActivityItemClassTable.history_title, {
            name: ITEM_CLASS.name,
          })
        )
        await expect(
          history
            .locator('thead th')
            .filter({ hasText: m.ActivityItemClassForm.label })
            .first()
        ).toBeVisible()
        await expect(
          history.getByText(ITEM_CLASS.label, { exact: true })
        ).toBeVisible()
        // The history's dates use the application's date format in the interface language.
        await expect(
          history.getByRole('cell', {
            name:
              language === 'ja'
                ? /^2025年6月2日 \d{1,2}:30$/
                : /^Jun 2, 2025, \d{1,2}:30 [AP]M$/,
          })
        ).toHaveCount(1)
      }
      assert.equal((await reads()).length, count)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity instance overview: groupings, summaries and items',
    async () => {
      const { page, errors, setLanguage, reads } = await open('overview')
      const groupings = page.locator('.groupings-table')
      await expect(
        groupings.getByRole('link', { name: 'Laboratory 検査', exact: true })
      ).toBeVisible()
      const count = (await reads()).length
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await setLanguage(language)
        const o = m.ActivityInstanceOverview
        for (const title of [o.activity_group, o.activity_subgroup, o.activity])
          await expect(
            groupings.getByRole('columnheader', { name: title, exact: true })
          ).toHaveCount(1)
        // "Version 1.0", then the status as read.
        await expect(
          groupings.locator('td .text-body-small').first()
        ).toHaveText(
          `${fill(o.grouping_item_version, { version: '1.0' })} - ${m.RecordStates.final}`
        )
        await expect(
          groupings.locator('td .text-body-small').nth(1)
        ).toHaveText(
          `${fill(o.grouping_item_version, { version: '2.0' })} - ${m.RecordStates.draft}`
        )
        await expect(
          page.getByText(m._global.change_description, { exact: true })
        ).toBeVisible()
        await expect(
          page.getByText('Moved to <b>Haematology</b> & "PINE"', {
            exact: true,
          })
        ).toBeVisible()
        // The groupings start date is date-only; the end date is missing.
        await expect(
          page
            .getByText(
              language === 'ja'
                ? /^2026年3月31日 0:00$/
                : /^Mar 31, 2026, 12:00 AM$/
            )
            .first()
        ).toBeVisible()
        await expect(
          page
            .locator('.summary-value')
            .filter({ hasText: m._global.date_null })
            .first()
        ).toBeVisible()
        await expect(
          page.getByRole('combobox', { name: o.groupings_version })
        ).toBeVisible()
        // The attributes and groupings action buttons are named by their action.
        for (const [name, count] of [
          [m._global.approve, 1],
          [m._global.edit, 1],
          [m._global.new_version, 1],
          [m._global.history, 2],
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(count)
        for (const title of [
          m.activityItemsTable.headerActivityItemClass,
          m.activityItemsTable.headerSubmissionValue,
        ])
          await expect(
            page.locator('thead th').filter({ hasText: title }).first()
          ).toBeVisible()
        await expect(
          page.getByText('HbA1c <glycated>', { exact: true })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, count)

      // The groupings search matches the version line as the page words it.
      const search = page
        .locator('.groupings-table')
        .getByRole('textbox', { name: JA._global.search })
      await search.fill(
        fill(JA.ActivityInstanceOverview.grouping_item_version, {
          version: '2.0',
        })
      )
      await expect(groupings.locator('tbody tr')).toHaveCount(1)
      await search.fill('Version 2.0')
      await expect(groupings.locator('tbody td').first()).toHaveText(
        JA.NNTable.no_data
      )
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'page help: the default title, a given title and the help panels',
    async () => {
      const { page, errors, setLanguage, reads } = await open('help')
      const plain = page.locator('[data-cy="plain-help"]')
      const titled = page.locator('[data-cy="titled-help"]')
      const panels = page.locator('[data-cy="panel-help"]')
      const given = 'PS-PINE-204 <help> & "notes"'
      // A title given by the page is drawn as given.
      await expect(
        titled.getByRole('button', { name: given, exact: true })
      ).toBeVisible()

      await panels
        .getByRole('button', { name: JA._global.online_help, exact: true })
        .click()
      const panel = page.locator('.v-overlay--active .v-card').filter({
        has: page.locator('.v-expansion-panel'),
      })
      await expect(panel).toBeVisible()
      await plain
        .getByRole('button', {
          name: JA._global.online_help_title,
          exact: true,
        })
        .click()
      const dialog = page
        .locator('.v-overlay--active .v-card')
        .filter({ hasText: 'PINE help' })
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
        ['ja', JA],
      ]) {
        await setLanguage(language)
        // The open help dialog and panel reword; they stay open.
        await expect(dialog.locator('.dialog-title')).toHaveText(
          m._global.online_help_title
        )
        await expect(
          dialog.getByRole('button', { name: m._global.close, exact: true })
        ).toBeVisible()
        await expect(panel.locator('.dialog-title')).toHaveText(
          m._global.online_help
        )
        await expect(
          panel.getByRole('button', { name: m._global.close, exact: true })
        ).toBeVisible()
        await expect(panel.locator('.v-expansion-panel-title')).toHaveText(
          m.ActivityTable.activities
        )
        await expect(
          plain.getByRole('button', {
            name: m._global.online_help_title,
            exact: true,
          })
        ).toBeAttached()
        await expect(
          titled.getByRole('button', { name: given, exact: true })
        ).toBeAttached()
      }
      await dialog
        .getByRole('button', { name: JA._global.close, exact: true })
        .click()
      await expect(dialog).toHaveCount(0)
      assert.deepEqual(await reads(), [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  )
})

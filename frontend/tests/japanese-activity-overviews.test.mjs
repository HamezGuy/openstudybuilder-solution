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

// PLAN-42: the library's activity, activity group and activity subgroup overviews and the activity item class,
// instance class and parent class overviews, rendered as the pages the router opens, from the shipped English and
// Japanese catalogs with synthetic PS-PINE-204 library rows and typed doubles of the library API. Values read from
// the server are drawn exactly as read and escaped once; a language change rewords the open page from what it
// already read: no new read, and the typed search, the open history dialog and the expanded row stay.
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
  ['ja', JA],
  ['en', EN],
  ['ja', JA],
]
const fill = (message, values) =>
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exactly = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)

const AUTHOR = 'pine.librarian@example.org'
const ACTIVITY_NAME = 'Haemoglobin <b>A1c</b> & "PINE"'
const GROUP = {
  uid: 'ActivityGroup_PINE_1',
  name: 'Laboratory 検査 <lab>',
  name_sentence_case: 'laboratory',
  library_name: 'Sponsor',
  definition: 'Laboratory <tests> & "panels"',
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Final',
  version: '1.0',
  author_username: AUTHOR,
  possible_actions: ['inactivate', 'new_version'],
}
const SUBGROUP = {
  uid: 'ActivitySubGroup_PINE_1',
  name: 'Haematology <i>panel</i>',
  name_sentence_case: 'haematology panel',
  library_name: 'Sponsor',
  definition: 'Blood & "cells"',
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Draft',
  version: '2.0',
  author_username: AUTHOR,
  possible_actions: ['approve', 'edit', 'delete'],
}
const ACTIVITY = {
  uid: 'Activity_PINE_101',
  name: ACTIVITY_NAME,
  name_sentence_case: 'haemoglobin a1c',
  library_name: 'Sponsor',
  definition: 'Glycated haemoglobin',
  abbreviation: 'HbA1c',
  synonyms: ['HbA1c'],
  nci_concept_id: 'C64849',
  nci_concept_name: 'Hemoglobin A1C Measurement',
  is_data_collected: true,
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Final',
  version: '1.0',
  author_username: AUTHOR,
  possible_actions: ['inactivate', 'new_version'],
  used_by_studies: ['PS-PINE-204'],
  activity_groupings: [
    {
      activity_group_uid: GROUP.uid,
      activity_group_name: GROUP.name,
      activity_subgroup_uid: SUBGROUP.uid,
      activity_subgroup_name: SUBGROUP.name,
    },
  ],
}
const INSTANCE = {
  uid: 'ActivityInstance_PINE_7',
  name: 'HbA1c <V01> blood',
  version: '0.2',
  status: 'Draft',
  activity_instance_class: { name: 'NumericFinding' },
  topic_code: 'HBA1C_BLD',
  adam_param_code: 'HBA1C',
}
const ITEM_CLASS = {
  uid: 'ActivityItemClass_PINE_3',
  // The overview lists applicable codelists for this item class only.
  name: 'categoric_finding_original_result',
  display_name: 'Original <result>',
  definition: 'The result as collected & "coded"',
  nci_code: 'C70856',
  nci_concept_name: 'Original result',
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Final',
  version: '1.0',
  author_username: AUTHOR,
}
const INSTANCE_CLASS = {
  uid: 'ActivityInstanceClass_PINE_2',
  name: 'CategoricFinding <coded>',
  definition: 'A finding with a coded result',
  is_domain_specific: true,
  hierarchy: 'Finding > CategoricFinding',
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Final',
  version: '1.0',
  author_username: AUTHOR,
}
const PARENT_CLASS = {
  uid: 'ActivityInstanceClass_PINE_ROOT',
  name: 'Finding <root>',
  definition: 'Root class & "parent"',
  is_domain_specific: false,
  hierarchy: 'Finding',
  start_date: '2025-06-02T09:30:00Z',
  end_date: null,
  status: 'Final',
  version: '1.0',
  author_username: AUTHOR,
}
// Rows of the class tables. A full timestamp and a date-only value, whose calendar day must not move.
const INSTANCE_CLASS_ROWS = [
  {
    uid: INSTANCE_CLASS.uid,
    name: INSTANCE_CLASS.name,
    parent_class: PARENT_CLASS.name,
    adam_param_specific_enabled: true,
    mandatory: false,
    modified_date: '2025-06-02T09:30:00Z',
    modified_by: AUTHOR,
    version: '1.0',
    status: 'Final',
  },
  {
    uid: 'ActivityInstanceClass_PINE_4',
    name: 'NumericFinding',
    parent_class: PARENT_CLASS.name,
    adam_param_specific_enabled: false,
    mandatory: true,
    modified_date: '2026-03-31',
    modified_by: 'pine.reviewer@example.org',
    version: '0.1',
    status: 'Draft',
  },
]
const ITEM_CLASS_ROWS = [
  {
    uid: ITEM_CLASS.uid,
    name: ITEM_CLASS.name,
    parent_name: PARENT_CLASS.name,
    parent_uid: PARENT_CLASS.uid,
    definition: 'The result & "coded"',
    modified_date: '2025-06-02T09:30:00Z',
    modified_by: AUTHOR,
    version: '1.0',
    status: 'Final',
  },
]
const CHILD_CLASS_ROWS = [
  {
    uid: INSTANCE_CLASS.uid,
    name: INSTANCE_CLASS.name,
    definition: 'Coded <finding>',
    is_domain_specific: true,
    library_name: 'Sponsor',
    modified_date: '2025-06-02T09:30:00Z',
    modified_by: AUTHOR,
    version: '1.0',
    status: 'Final',
  },
  {
    uid: 'ActivityInstanceClass_PINE_4',
    name: 'NumericFinding',
    definition: 'Numeric finding',
    is_domain_specific: false,
    library_name: 'Sponsor',
    modified_date: '2026-03-31',
    modified_by: 'pine.reviewer@example.org',
    version: '0.1',
    status: 'Draft',
  },
]
// An ordinal codelist: the API nests is_ordinal under name, as the column key name.is_ordinal says.
const CODELIST = {
  uid: 'CTCodelist_PINE_1',
  name: { name: 'PINE original result', is_ordinal: true },
  attributes: {
    submission_value: 'PINEORRES',
    nci_preferred_name: 'PINE Original Result <coded>',
    definition: 'Codelist & "terms" for PINE',
  },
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
    window.fixture = { i18n, reads: [], notices: [], crumbs: [] }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      ...['ActivityOverview', 'GroupOverview', 'SubgroupOverview', 'ActivityInstanceOverview',
        'ActivityItemClassOverview', 'ActivityInstanceClassOverview', 'ActivityInstanceParentClassOverview',
        'Activities', 'Library']
        .map((name) => ({ path: '/' + name + '/:id?/:version?/:tab?', component: page, name })),
    ] })
    const roles = { LIBRARY_READ: 'Library.Read', LIBRARY_WRITE: 'Library.Write' }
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
  // Page name: [view, route, read only (the account may read the library but not write it)].
  const pages = {
    activity: [
      'views/library/ActivityOverview.vue',
      `/ActivityOverview/${ACTIVITY.uid}/1.0`,
    ],
    readOnlyActivity: [
      'views/library/ActivityOverview.vue',
      `/ActivityOverview/${ACTIVITY.uid}/1.0`,
      true,
    ],
    group: [
      'views/library/GroupOverview.vue',
      `/GroupOverview/${GROUP.uid}/1.0`,
    ],
    emptyGroup: [
      'views/library/GroupOverview.vue',
      '/GroupOverview/ActivityGroup_PINE_EMPTY/1.0',
    ],
    subgroup: [
      'views/library/SubgroupOverview.vue',
      `/SubgroupOverview/${SUBGROUP.uid}/2.0`,
    ],
    itemClass: [
      'views/library/ActivityItemClassOverview.vue',
      `/ActivityItemClassOverview/${ITEM_CLASS.uid}/1.0`,
    ],
    instanceClass: [
      'views/library/ActivityInstanceClassOverview.vue',
      `/ActivityInstanceClassOverview/${INSTANCE_CLASS.uid}/1.0`,
    ],
    parentClass: [
      'views/library/ActivityInstanceParentClassOverview.vue',
      `/ActivityInstanceParentClassOverview/${PARENT_CLASS.uid}/1.0`,
    ],
  }
  const read = `
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: JSON.parse(JSON.stringify(data)) })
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
    '@/api/activities': `${read}
      const ACTIVITY = ${JSON.stringify(ACTIVITY)}
      const GROUP = ${JSON.stringify(GROUP)}
      const SUBGROUP = ${JSON.stringify(SUBGROUP)}
      const INSTANCE = ${JSON.stringify(INSTANCE)}
      const objects = { activities: ACTIVITY, 'activity-groups': GROUP, 'activity-sub-groups': SUBGROUP }
      export default {
        getObject: (source, uid) => read('getObject:' + source, { ...objects[source], uid }),
        getObjectOverview(source, uid, version, format) {
          if (format === 'yaml') return read('yaml:' + source, 'name: PINE')
          if (source === 'activities')
            return read('overview:activities', { activity: ACTIVITY, all_versions: ['1.0', '0.1'] })
          return read('overview:' + source, { activity_subgroup: SUBGROUP, activities: [],
            all_versions: ['2.0', '1.0'] })
        },
        getCOSMoSOverview: (source) => read('cosmos:' + source, 'cosmos: PINE'),
        getVersions: (source) => read('versions:' + source, [{ ...objects[source] }]),
        getVersionDetail: () => read('getVersionDetail', { total: 2, items: [
          { group: { uid: GROUP.uid, name: GROUP.name, version: '1.0', status: 'Final' },
            subgroup: { uid: SUBGROUP.uid, name: SUBGROUP.name, version: '2.0', status: 'Draft' },
            activity_instances: [{ uid: INSTANCE.uid, name: INSTANCE.name, version: '0.2' }] },
          // A grouping with no instance yet.
          { group: { uid: 'ActivityGroup_PINE_2', name: 'Vital signs', version: '1.0', status: 'Final' },
            subgroup: { uid: 'ActivitySubGroup_PINE_2', name: 'Blood pressure', version: '1.0', status: 'Final' },
            activity_instances: [] },
        ] }),
        getVersionInstances: () => read('getVersionInstances', { total: 1, items: [
          { ...INSTANCE, children: [{ ...INSTANCE, version: '0.1', status: 'Retired' }] },
        ] }),
        getActivityGroupDetails: (uid) => read('getActivityGroupDetails',
          { group: { ...GROUP, uid }, all_versions: ['1.0'] }),
        getActivityGroupSubgroups: (uid) => read('getActivityGroupSubgroups', uid === GROUP.uid
          ? { total: 2, items: [
              { uid: SUBGROUP.uid, name: SUBGROUP.name, definition: SUBGROUP.definition, version: '2.0', status: 'Draft' },
              { uid: 'ActivitySubGroup_PINE_3', name: 'Chemistry', definition: 'Serum', version: '1.0', status: 'Final' },
            ] }
          : { total: 0, items: [] }),
        getSubgroupActivities: (uid, params) => read('getSubgroupActivities:' + (params.search_string || ''),
          { total: 2, items: [
            { uid: ACTIVITY.uid, name: ACTIVITY.name, library_name: 'Requested', version: '1.0', status: 'Final' },
            { uid: 'Activity_PINE_102', name: 'Platelets', library_name: 'Sponsor', version: '1.0', status: 'Final' },
          ] }),
        // The subgroup belongs to no group yet: the empty table.
        getSubgroupGroups: () => read('getSubgroupGroups', { total: 0, items: [] }),
      }`,
    '@/api/activityItemClasses': `${read}
      export default {
        get: () => read('itemClass:get', ${JSON.stringify(ITEM_CLASS)}),
        getOverview: () => read('itemClass:overview',
          { activity_item_class: ${JSON.stringify(ITEM_CLASS)}, all_versions: ['1.0'] }),
        getActivityInstanceClasses: () => read('itemClass:instanceClasses',
          { items: ${JSON.stringify(INSTANCE_CLASS_ROWS)}, total: 2 }),
        getDatasetCodelists: () => read('itemClass:codelists', { items: [${JSON.stringify(CODELIST)}], total: 1 }),
      }`,
    '@/api/activityInstanceClasses': `${read}
      export default {
        getOverview: () => read('instanceClass:overview',
          { activity_instance_class: ${JSON.stringify(INSTANCE_CLASS)}, all_versions: ['1.0'] }),
        getParentClassOverview: () => read('parentClass:overview',
          { parent_activity_instance_class: ${JSON.stringify(PARENT_CLASS)}, all_versions: ['1.0'] }),
        getItemClasses: () => read('instanceClass:itemClasses', { items: ${JSON.stringify(ITEM_CLASS_ROWS)}, total: 1 }),
        getChildClasses: () => read('parentClass:childClasses', { items: ${JSON.stringify(CHILD_CLASS_ROWS)}, total: 2 }),
      }`,
    '@/api/columnData': `${read}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    // Breadcrumbs are recorded as the page sets them.
    '@/stores/app': `
      const store = { rowsPerPage: 10,
        addBreadcrumbsLevel: (title, to, index) => { window.fixture.crumbs[index] = title } }
      export const useAppStore = () => store`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => true })',
    '@/stores/studies-general':
      'export const useStudiesGeneralStore = () => ({ selectedStudy: null })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({
      checkPermission: (role) => !(window.fixture.readOnly && role === 'Library.Write') })`,
  }
  // Forms and dialogs these pages open, and the YAML viewer, are not part of this check.
  const STUBS = [
    'components/library/ActivitiesForm.vue',
    'components/library/ActivityInstanceForm.vue',
    'components/library/ActivityInstanceLinkingForm.vue',
    'components/library/ActivitiesGroupsForm.vue',
    'components/tools/YamlViewer.vue',
  ]
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-activity-overviews-test-'))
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
        name: 'activity-overviews-fixture',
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
        name: 'activity-overviews-pages',
        resolveId(id) {
          const name = id.match(/^\/(\w+)\.js$/)?.[1]
          if (name && Object.hasOwn(pages, name)) return '\0page:' + name
        },
        load(id) {
          if (!id.startsWith('\0page:')) return
          const [view, path, readOnly] = pages[id.slice('\0page:'.length)]
          return `import { mount } from '/prelude.js'
            import View from '@/${view}'
            window.fixture.readOnly = ${Boolean(readOnly)}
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
  return async (name, timezoneId = 'UTC') => {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 1000 },
      // The date checks read a fixed instant's day and minute in the browser's own format: pin both.
      timezoneId,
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
    const crumbs = () =>
      page.evaluate(() => JSON.parse(JSON.stringify(window.fixture.crumbs)))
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
    return { page, errors, setLanguage, reads, crumbs, settled }
  }
}

// A header cell whose whole text is the title, case included.
const header = (scope, title) =>
  scope.locator('thead th').filter({ hasText: exactly(title) })
// The value under a label of the summary at the top of an overview.
const summaryValue = (page, label) =>
  page
    .locator('.activity-summary-table td')
    .filter({
      has: page.locator('.summary-label', { hasText: exactly(label) }),
    })
    .locator('.summary-value')

test('the activity overviews read in Japanese and English and keep server values as read', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages.
  for (const [section, key] of [
    ['_global', 'loading'],
    ['GroupOverview', 'history_title'],
    ['SubgroupOverview', 'history_title'],
    ['activityInstancesTable', 'older_versions'],
    ['ActivityInstanceClassOverview', 'column_name'],
    ['ActivityInstanceClassOverview', 'column_additional_parent_class'],
    ['ActivityInstanceClassOverview', 'column_definition'],
    ['ActivityInstanceClassOverview', 'column_domain_specific'],
    ['ActivityInstanceClassOverview', 'column_library'],
    ['ActivityInstanceClassOverview', 'column_modified'],
    ['ActivityInstanceClassOverview', 'column_modified_by'],
    ['ActivityInstanceClassOverview', 'column_version'],
    ['ActivityInstanceClassOverview', 'column_status'],
    ['ActivityItemClassOverview', 'column_adam_param_specific_enabled'],
    ['ActivityItemClassOverview', 'column_mandatory'],
  ]) {
    assert.ok(EN[section][key], `${section}.${key} has English`)
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
  }

  await t.test(
    'activity overview: actions, groupings, instances, history and YAML',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('activity')
      const title = page.locator('.page-title')
      await expect(title).toHaveText(ACTIVITY_NAME)
      assert.equal(await title.locator('b').count(), 0)
      const groupings = page.locator('.table-container').first()
      const instances = page.locator('.activities-row')
      await expect(
        groupings.getByRole('link', { name: GROUP.name, exact: true })
      ).toBeVisible()
      await expect(
        instances.getByRole('link', { name: INSTANCE.name, exact: true })
      ).toBeVisible()
      const before = await settled()

      // The breadcrumbs the page set, in the interface language it opened in; the name is drawn as read.
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.Sidebar.library.activities,
        ACTIVITY_NAME,
      ])

      const expander = instances.getByRole('button', {
        name: JA.activityInstancesTable.older_versions,
      })
      await expect(expander).toHaveAttribute('aria-expanded', 'false')
      await expander.click()
      await expect(
        instances.getByRole('button', {
          name: JA.activityInstancesTable.older_versions,
        })
      ).toHaveAttribute('aria-expanded', 'true')
      await expect(instances.locator('.child-row')).toHaveCount(1)

      // Search the groupings and keep the focus in the search box.
      const search = groupings.getByRole('textbox', { name: JA._global.search })
      await search.fill('Vital')
      await expect(groupings.locator('tbody tr')).toHaveCount(1)
      await search.focus()

      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(page.getByRole('tab')).toHaveText([
          m._global.overview,
          m.ActivityOverview.osb_yaml,
          m.ActivityOverview.cosmos_yaml,
        ])
        // The page actions are named by what they do; the status is Final, so instances can be linked.
        for (const name of [
          m.ActivityInstanceLinking.title,
          m._global.new_version,
          m._global.inactivate,
          m._global.history,
          m._global.close,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
        for (const name of [
          m._global.approve,
          m._global.edit,
          m._global.delete,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(0)
        // Groupings: headers, the version line under each name as one message, the status as read.
        for (const column of [
          m.ActivityOverview.activity_group,
          m.ActivityOverview.activity_subgroup,
          m.ActivityOverview.instances,
        ])
          await expect(header(groupings, column)).toHaveCount(1)
        await expect(groupings.locator('tbody tr')).toHaveCount(1)
        await expect(
          groupings.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('Vital')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'Vital'
        )
        await expect(
          groupings.locator('td .text-body-small').first()
        ).toHaveText(
          `${fill(m.ActivityInstanceOverview.grouping_item_version, { version: '1.0' })} - ${m.RecordStates.final}`
        )
        await expect(groupings.locator('tbody')).toContainText(
          m.ActivityOverview.no_instances
        )
        await expect(
          groupings.getByRole('button', {
            name: m.ActivityOverview.create_instance,
          })
        ).toBeVisible()
        // Instances: headers, the expanded older version stays open.
        for (const column of [
          m.activityInstancesTable.headerName,
          m.activityInstancesTable.headerVersion,
          m.activityInstancesTable.headerStatus,
          m.activityInstancesTable.headerActivityInstanceClass,
          m.activityInstancesTable.headerTopicCode,
          m.activityInstancesTable.headerAdamParamCode,
        ])
          await expect(header(instances, column)).toHaveCount(1)
        await expect(
          instances.getByRole('button', {
            name: m.activityInstancesTable.older_versions,
          })
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(instances.locator('.child-row')).toHaveCount(1)
        await expect(
          instances.getByText('HBA1C_BLD', { exact: true })
        ).toHaveCount(2)
      }
      assert.equal((await reads()).length, before)

      // An unfiltered search shows the instance line of the first grouping, worded as one message.
      await search.fill('')
      await expect(groupings.locator('tbody tr')).toHaveCount(2)
      await expect(
        groupings.getByText(
          fill(JA.ActivityInstanceOverview.grouping_item_version, {
            version: '0.2',
          }),
          { exact: true }
        )
      ).toBeVisible()

      // The history: title, headers and rows as read; it stays open and rewords.
      await page
        .getByRole('button', { name: JA._global.history, exact: true })
        .click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const opened = (await reads()).length
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.ActivityOverview.history_title, { uid: ACTIVITY.uid })
        )
        // The page's columns, then those the history table adds (it drops the page's start date).
        for (const column of [
          m._global.library,
          m.ActivityTable.activity_group,
          m.ActivityTable.activity_name,
          m.ActivityTable.is_data_collected,
          m._global.status,
          m.HistoryTable.change_type,
          m.HistoryTable.start_date,
        ])
          await expect(header(history, column)).toHaveCount(1)
        await expect(
          history.getByText(ACTIVITY_NAME, { exact: true })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, opened)
      await history.getByRole('button', { name: JA._global.close }).click()
      await expect(history).toHaveCount(0)

      // The YAML tab: the download and close buttons are named and follow the language.
      await page
        .getByRole('tab', { name: JA.ActivityOverview.osb_yaml })
        .click()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(
          page.getByRole('button', { name: m.YamlViewer.download })
        ).toBeVisible()
        await expect(
          page.getByRole('button', { name: m.YamlViewer.close_tab })
        ).toBeVisible()
      }
      await page.getByRole('button', { name: JA.YamlViewer.close_tab }).click()
      await expect(
        page.getByRole('button', { name: JA._global.history, exact: true })
      ).toBeVisible()
      assert.equal((await reads()).length, opened)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity overview for an account that may not write the library',
    async () => {
      const { page, errors, setLanguage, reads, settled } =
        await open('readOnlyActivity')
      await expect(page.locator('.page-title')).toHaveText(ACTIVITY_NAME)
      const before = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        // Reading stays possible; the actions that change the library are not offered.
        for (const name of [m._global.history, m._global.close])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
        for (const name of [
          m._global.approve,
          m._global.edit,
          m._global.new_version,
          m._global.inactivate,
          m._global.reactivate,
          m._global.delete,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(0)
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity group overview: subgroups, search and the history title',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('group')
      await expect(page.locator('.page-title')).toHaveText(GROUP.name)
      const subgroups = page.locator('.subgroups-table')
      await expect(
        subgroups.getByRole('link', { name: SUBGROUP.name, exact: true })
      ).toBeVisible()
      await expect(
        subgroups.getByText(SUBGROUP.definition, { exact: true })
      ).toBeVisible()
      await settled()
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.Sidebar.library.activities_groups,
        GROUP.name,
      ])
      const search = subgroups.getByRole('textbox', { name: JA._global.search })
      await search.fill('chem')
      await expect(subgroups.locator('tbody tr')).toHaveCount(1)
      await search.focus()
      await page
        .getByRole('button', { name: JA._global.history, exact: true })
        .click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const before = await settled()
      // Wherever the open dialog put the focus, it stays there through the language changes.
      const focused = () =>
        page.evaluate(() => {
          const element = document.activeElement
          element.dataset.focusMark ??= 'focused'
          return element === document.querySelector('[data-focus-mark]')
        })
      assert.equal(await focused(), true)
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(
          page.getByText(m.ActivityOverview.activity_subgroups, { exact: true })
        ).toBeVisible()
        for (const column of [
          m._global.name,
          m._global.definition,
          m._global.version,
          m._global.status,
        ])
          await expect(header(subgroups, column)).toHaveCount(1)
        await expect(subgroups.locator('tbody tr')).toHaveCount(1)
        await expect(
          subgroups.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('chem')
        // The history title was a raw key before this batch in both languages.
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.GroupOverview.history_title, { uid: GROUP.uid })
        )
        for (const column of [
          m._global.library,
          m._global.name,
          m._global.definition,
          m._global.end_date,
          m.HistoryTable.start_date,
        ])
          await expect(header(history, column)).toHaveCount(1)
        await expect(
          history.getByText(GROUP.definition, { exact: true })
        ).toBeVisible()
        for (const name of [m._global.new_version, m._global.inactivate])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
      }
      assert.equal((await reads()).length, before)
      assert.equal(await focused(), true)
      // Closing the history returns to the page as it was.
      await history
        .getByRole('button', { name: JA._global.close, exact: true })
        .click()
      await expect(history).toHaveCount(0)
      await expect(
        subgroups.getByRole('textbox', { name: JA._global.search })
      ).toHaveValue('chem')
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test('activity group overview: no subgroups', async () => {
    const { page, errors, setLanguage, reads, settled } =
      await open('emptyGroup')
    const subgroups = page.locator('.subgroups-table')
    await expect(subgroups.locator('tbody')).toHaveText(
      JA.ActivityOverview.no_subgroups
    )
    const before = await settled()
    await setLanguage('en')
    await expect(subgroups.locator('tbody')).toHaveText(
      EN.ActivityOverview.no_subgroups
    )
    assert.equal((await reads()).length, before)
    assert.deepEqual(errors, [])
    await page.close()
  })

  await t.test(
    'activity subgroup overview: groups, activities and the history title',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('subgroup')
      await expect(page.locator('.page-title')).toHaveText(SUBGROUP.name)
      const groups = page.locator('.groups-table')
      const activities = page.locator('.activities-table')
      await expect(
        activities.getByRole('link', { name: ACTIVITY_NAME, exact: true })
      ).toBeVisible()
      await settled()
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.Sidebar.library.activities_subgroups,
        SUBGROUP.name,
      ])
      // The search is sent to the server as typed.
      const search = activities.getByRole('textbox', {
        name: JA._global.search,
      })
      await search.fill('Haem')
      await expect
        .poll(async () =>
          (await reads()).includes('getSubgroupActivities:haem')
        )
        .toBe(true)
      await page
        .getByRole('button', { name: JA._global.history, exact: true })
        .click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history).toBeVisible()
      const before = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        for (const column of [
          m._global.name,
          m._global.version,
          m._global.status,
        ])
          await expect(header(groups, column)).toHaveCount(1)
        await expect(groups.locator('tbody')).toHaveText(
          m.SubgroupOverview.noItemsAvailable
        )
        for (const column of [
          m._global.name,
          m.SubgroupOverview.requested,
          m._global.version,
          m._global.status,
        ])
          await expect(header(activities, column)).toHaveCount(1)
        // Requested: the activity from the Requested library, then a sponsor activity.
        await expect(activities.locator('tbody tr td:nth-child(2)')).toHaveText(
          [m._global.yes, m._global.no]
        )
        await expect(
          activities.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('Haem')
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.SubgroupOverview.history_title, { uid: SUBGROUP.uid })
        )
        // A draft subgroup can be approved, edited and deleted.
        for (const name of [
          m._global.approve,
          m._global.edit,
          m._global.delete,
        ])
          await expect(
            page.getByRole('button', { name, exact: true })
          ).toHaveCount(1)
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity item class overview: instance classes, codelists, dates and search',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('itemClass')
      await expect(page.locator('.page-title')).toHaveText(ITEM_CLASS.name)
      const [instanceClasses, codelists] = [
        page.locator('.activity-section').nth(0),
        page.locator('.activity-section').nth(1),
      ]
      await expect(
        instanceClasses.getByRole('link', {
          name: INSTANCE_CLASS.name,
          exact: true,
        })
      ).toBeVisible()
      await expect(
        codelists.getByText(CODELIST.attributes.nci_preferred_name, {
          exact: true,
        })
      ).toBeVisible()
      await settled()
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.ActivityTable.activity_item_classes,
        ITEM_CLASS.name,
      ])
      // Yes and No are matched as the table words them: はい in Japanese.
      const search = instanceClasses.getByRole('textbox', {
        name: JA._global.search,
      })
      await search.fill(JA._global.yes)
      await expect(instanceClasses.locator('tbody tr')).toHaveCount(2)
      await search.fill(`${JA._global.yes} pine.reviewer`)
      await expect(instanceClasses.locator('tbody td')).toHaveText([
        JA.NNTable.no_data,
      ])
      await search.fill('pine.reviewer')
      await expect(instanceClasses.locator('tbody tr')).toHaveCount(1)
      await search.focus()
      const before = await settled()
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(
          page.getByRole('button', { name: m._global.close, exact: true })
        ).toBeVisible()
        // The English stays as the page always showed it: in capitals.
        for (const column of [
          m.ActivityInstanceClassOverview.column_name,
          m.ActivityItemClassOverview.column_adam_param_specific_enabled,
          m.ActivityItemClassOverview.column_mandatory,
          m.ActivityInstanceClassOverview.column_modified,
          m.ActivityInstanceClassOverview.column_modified_by,
          m.ActivityInstanceClassOverview.column_version,
          m.ActivityInstanceClassOverview.column_status,
        ])
          await expect(header(instanceClasses, column)).toHaveCount(1)
        const row = instanceClasses.locator('tbody tr').first()
        await expect(row.locator('td')).toHaveText([
          'NumericFinding',
          m._global.no,
          m._global.yes,
          language === 'ja' ? '2026/3/31 00:00' : '3/31/2026, 12:00 AM',
          'pine.reviewer@example.org',
          '0.1',
          m.RecordStates.draft,
        ])
        await expect(
          instanceClasses.getByRole('textbox', { name: m._global.search })
        ).toHaveValue('pine.reviewer')
        assert.equal(
          await page.evaluate(() => document.activeElement?.value),
          'pine.reviewer'
        )
        for (const column of [
          m._global.name,
          m._global.submission_value,
          m.CodeListDetail.nci_pref_name,
          m.CodeListDetail.is_ordinal,
          m._global.definition,
        ])
          await expect(header(codelists, column)).toHaveCount(1)
        await expect(codelists.locator('tbody tr td')).toHaveText([
          CODELIST.name.name,
          CODELIST.attributes.submission_value,
          CODELIST.attributes.nci_preferred_name,
          m._global.yes,
          CODELIST.attributes.definition,
        ])
      }
      assert.equal((await reads()).length, before)

      // The full timestamp, and English Yes and No matched as English.
      await setLanguage('en')
      const englishSearch = instanceClasses.getByRole('textbox', {
        name: EN._global.search,
      })
      await englishSearch.fill('yes')
      await expect(instanceClasses.locator('tbody tr')).toHaveCount(2)
      await englishSearch.fill(JA._global.yes)
      await expect(instanceClasses.locator('tbody td')).toHaveText([
        EN.NNTable.no_data,
      ])
      await englishSearch.fill('')
      await expect(
        instanceClasses
          .locator('tbody tr')
          .filter({ hasText: INSTANCE_CLASS.name })
          .locator('td')
          .nth(3)
      ).toHaveText('6/2/2025, 09:30 AM')
      await setLanguage('ja')
      await expect(
        instanceClasses
          .locator('tbody tr')
          .filter({ hasText: INSTANCE_CLASS.name })
          .locator('td')
          .nth(3)
      ).toHaveText('2025/6/2 09:30')
      // Known and not drawn: the page passes _help.ActivityItemClassOverview.general, which has no English
      // source, to a help button that takes no help text.
      assert.deepEqual(
        errors.filter(
          (e) => !e.includes("'_help.ActivityItemClassOverview.general'")
        ),
        []
      )
      await page.close()
    }
  )

  await t.test(
    'activity instance class overview: summary and item classes',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('instanceClass')
      await expect(page.locator('.page-title')).toHaveText(INSTANCE_CLASS.name)
      const itemClasses = page.locator('.item-classes-table')
      await expect(
        itemClasses.getByRole('link', { name: PARENT_CLASS.name, exact: true })
      ).toBeVisible()
      const before = await settled()
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.ActivityTable.activity_instance_classes,
        INSTANCE_CLASS.name,
      ])
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(
          summaryValue(page, m.ActivityInstanceClassOverview.domain_specific)
        ).toHaveText(m._global.yes)
        await expect(
          summaryValue(page, m.ActivityInstanceClassOverview.hierarchy)
        ).toHaveText(INSTANCE_CLASS.hierarchy)
        await expect(
          page.getByText(
            m.ActivityInstanceClassOverview.activity_item_classes,
            {
              exact: true,
            }
          )
        ).toBeVisible()
        await expect(itemClasses.locator('thead th')).toHaveText([
          m.ActivityInstanceClassOverview.column_name,
          m.ActivityInstanceClassOverview.column_additional_parent_class,
          m.ActivityInstanceClassOverview.column_definition,
          m.ActivityInstanceClassOverview.column_modified,
          m.ActivityInstanceClassOverview.column_modified_by,
          m.ActivityInstanceClassOverview.column_version,
          m.ActivityInstanceClassOverview.column_status,
        ])
        await expect(itemClasses.locator('tbody tr td')).toHaveText([
          ITEM_CLASS.name,
          PARENT_CLASS.name,
          ITEM_CLASS_ROWS[0].definition,
          language === 'ja' ? '2025/6/2 09:30' : '6/2/2025, 09:30 AM',
          AUTHOR,
          '1.0',
          m.RecordStates.final,
        ])
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity instance parent class overview: child classes and item classes',
    async () => {
      const { page, errors, setLanguage, reads, crumbs, settled } =
        await open('parentClass')
      await expect(page.locator('.page-title')).toHaveText(PARENT_CLASS.name)
      const childClasses = page.locator('.instance-classes-table')
      const itemClasses = page.locator('.item-classes-table')
      await expect(
        childClasses.getByRole('link', {
          name: INSTANCE_CLASS.name,
          exact: true,
        })
      ).toBeVisible()
      await expect(
        itemClasses.getByRole('link', { name: ITEM_CLASS.name, exact: true })
      ).toBeVisible()
      const before = await settled()
      assert.deepEqual((await crumbs()).slice(1), [
        JA.Sidebar.library.concepts,
        JA.Sidebar.library.activities,
        JA.ActivityTable.activity_instance_classes,
        PARENT_CLASS.name,
      ])
      for (const [language, m] of LANGUAGES) {
        await setLanguage(language)
        await expect(
          summaryValue(page, m.ActivityInstanceClassOverview.domain_specific)
        ).toHaveText(m._global.no)
        await expect(
          page.getByText(
            m.ActivityInstanceClassOverview.activity_instance_classes,
            { exact: true }
          )
        ).toBeVisible()
        await expect(childClasses.locator('thead th')).toHaveText([
          m.ActivityInstanceClassOverview.column_name,
          m.ActivityInstanceClassOverview.column_definition,
          m.ActivityInstanceClassOverview.column_domain_specific,
          m.ActivityInstanceClassOverview.column_library,
          m.ActivityInstanceClassOverview.column_modified,
          m.ActivityInstanceClassOverview.column_modified_by,
          m.ActivityInstanceClassOverview.column_version,
          m.ActivityInstanceClassOverview.column_status,
        ])
        await expect(
          childClasses.locator('tbody tr td:nth-child(3)')
        ).toHaveText([m._global.yes, m._global.no])
        await expect(
          childClasses.locator('tbody tr td:nth-child(5)')
        ).toHaveText(
          language === 'ja'
            ? ['2025/6/2 09:30', '2026/3/31 00:00']
            : ['6/2/2025, 09:30 AM', '3/31/2026, 12:00 AM']
        )
        await expect(itemClasses.locator('thead th')).toHaveText([
          m.ActivityInstanceClassOverview.column_name,
          m.ActivityInstanceClassOverview.column_additional_parent_class,
          m.ActivityInstanceClassOverview.column_definition,
          m.ActivityInstanceClassOverview.column_modified,
          m.ActivityInstanceClassOverview.column_modified_by,
          m.ActivityInstanceClassOverview.column_version,
          m.ActivityInstanceClassOverview.column_status,
        ])
        await expect(
          childClasses.getByText(CHILD_CLASS_ROWS[0].definition, {
            exact: true,
          })
        ).toBeVisible()
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )

  await t.test(
    'a date-only modification date keeps its calendar day west of UTC',
    async () => {
      // In Chicago the full timestamp shows the local time, and the date-only value stays on its day (read as
      // UTC midnight it fell on the evening before).
      const { page, errors, setLanguage, reads, settled } = await open(
        'parentClass',
        'America/Chicago'
      )
      const modified = page.locator(
        '.instance-classes-table tbody tr td:nth-child(5)'
      )
      await expect(modified).toHaveCount(2)
      const before = await settled()
      for (const [language] of LANGUAGES) {
        await setLanguage(language)
        await expect(modified).toHaveText(
          language === 'ja'
            ? ['2025/6/2 04:30', '2026/3/31 00:00']
            : ['6/2/2025, 04:30 AM', '3/31/2026, 12:00 AM']
        )
      }
      assert.equal((await reads()).length, before)
      assert.deepEqual(errors, [])
      await page.close()
    }
  )
})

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

// PLAN-42: the activity library's create and edit dialogs (activity, activity group and subgroup, activity
// request and its rejection, a request handled into a sponsor activity, activity item class, activity instance
// class, non-standard variable and its codelist chooser), the dialog frames they draw with (SimpleFormDialog,
// StepperForm, SentenceCaseNameField) and the expand buttons of the activities-by-grouping table, rendered from
// the shipped English and Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the library
// API. Values read from the server are drawn exactly as read and escaped once; text the dialogs send stays as it
// is today (the default change description "Work in Progress" stays English); a language change rewords the open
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

const GROUP = {
  uid: 'ActivityGroup_PINE_1',
  name: 'Laboratory 検査',
  name_sentence_case: 'laboratory 検査',
  definition: 'Laboratory tests',
  library_name: 'Sponsor',
  start_date: '2025-06-02T09:30:00Z',
  status: 'Final',
  version: '1.0',
}
const SUBGROUP = {
  uid: 'ActivitySubGroup_PINE_1',
  name: 'Haematology <i>panel</i>',
  name_sentence_case: 'haematology <i>panel</i>',
  definition: 'Blood counts & "PINE"',
  abbreviation: 'HAEM',
  library_name: 'Sponsor',
  activity_groups: [{ uid: GROUP.uid, name: GROUP.name }],
  start_date: '2025-06-02T09:30:00Z',
  status: 'Final',
  version: '2.0',
}
const GROUPINGS = [
  {
    activity_group_uid: GROUP.uid,
    activity_group_name: GROUP.name,
    activity_subgroup_uid: SUBGROUP.uid,
    activity_subgroup_name: SUBGROUP.name,
  },
]
const ACTIVITY = {
  uid: 'Activity_PINE_101',
  name: 'Haemoglobin <b>A1c</b> & "PINE"',
  name_sentence_case: 'haemoglobin <b>a1c</b> & "pine"',
  library_name: 'Sponsor',
  activity_groupings: GROUPINGS,
  synonyms: ['HbA1c'],
  definition: 'Glycated haemoglobin',
  abbreviation: 'HbA1c',
  nci_concept_id: 'C64849',
  nci_concept_name: 'Hemoglobin A1C Measurement',
  is_data_collected: true,
  is_multiple_selection_allowed: true,
  start_date: '2025-06-02T09:30:00Z',
  status: 'Final',
  version: '1.0',
}
const REQUEST = {
  uid: 'Activity_PINE_REQ_7',
  name: 'Fasting <glucose> & "PINE"',
  name_sentence_case: 'fasting <glucose> & "pine"',
  library_name: 'Requested',
  activity_groupings: GROUPINGS,
  definition: 'Fasting plasma glucose',
  abbreviation: 'FPG',
  request_rationale: 'Needed at V01 for PS-PINE-204 <eligibility>',
  is_data_collected: true,
  is_multiple_selection_allowed: false,
  status: 'Draft',
  version: '0.1',
}
const ROLES = [
  { term_uid: 'C_ROLE_1', sponsor_preferred_name: 'Record Qualifier' },
  { term_uid: 'C_ROLE_2', sponsor_preferred_name: 'Topic <variable>' },
]
const DATA_TYPES = [
  {
    term_uid: 'C_DT_TEXT',
    sponsor_preferred_name: 'Text',
    submission_value: 'text',
  },
  {
    term_uid: 'C_DT_CT',
    sponsor_preferred_name: 'CT Term',
    submission_value: 'ctTerm',
  },
]
const ITEM_CLASS = {
  uid: 'ActivityItemClass_PINE_2',
  name: 'unit_dimension',
  display_name: 'Unit <dimension>',
  order: 3,
  role: { uid: 'C_ROLE_1' },
  semtcdt: { uid: 'C_DT_TEXT' },
  nci_concept_id: 'C70834',
  definition: 'The dimension of a unit & "scale"',
}
const INSTANCE_CLASSES = [
  { uid: 'ActivityInstanceClass_PINE_1', name: 'SubjectObservation' },
  { uid: 'ActivityInstanceClass_PINE_2', name: 'Finding <root>' },
  { uid: 'ActivityInstanceClass_PINE_3', name: 'NumericFinding <pine>' },
]
const INSTANCE_CLASS = {
  uid: 'ActivityInstanceClass_PINE_3',
  name: 'NumericFinding <pine>',
  parent_class: { uid: 'ActivityInstanceClass_PINE_2' },
  definition: 'Numeric results & "units"',
  is_domain_specific: true,
}
const CODELIST = {
  codelist_uid: 'CTCodelist_PINE_NY',
  library_name: 'Sponsor',
  name: { sponsor_preferred_name: 'No Yes Response <PINE>' },
  attributes: { submission_value: 'NY' },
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
    import filters from '@/filters'
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], fail: new Set() }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      ...['ActivityOverview', 'GroupOverview', 'SubgroupOverview', 'ActivityInstanceOverview']
        .map((name) => ({ path: '/' + name + '/:id?/:version?', component: page, name })),
    ] })
    const roles = { LIBRARY_READ: 'Library.Read', LIBRARY_WRITE: 'Library.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}) {
      const pinia = createPinia()
      window.fixture.pinia = pinia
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
  const form = (file, props, after = '') => `
    import { mount, on } from '/prelude.js'
    import Form from '@/components/library/${file}.vue'
    await mount(Form, ${props})
    ${after}`
  const pages = {
    activity: form('ActivitiesForm', `{ open: true, onClose: on('close') }`),
    activityEdit: form(
      'ActivitiesForm',
      `{ open: true, editedActivity: ${JSON.stringify({ uid: ACTIVITY.uid, activity_groupings: GROUPINGS })},
         onClose: on('close') }`
    ),
    group: form('ActivitiesGroupsForm', `{ open: true, onClose: on('close') }`),
    subgroupEdit: form(
      'ActivitiesGroupsForm',
      `{ open: true, subgroup: true, editedGroupOrSubgroup: { uid: '${SUBGROUP.uid}' }, onClose: on('close') }`
    ),
    // The requests table loads the groups into the shared store before it opens this dialog.
    request: form(
      'RequestedActivitiesForm',
      `{ open: true, onClose: on('close') }`,
      `import { useLibraryActivitiesStore } from '@/stores/library-activities'
       await useLibraryActivitiesStore(window.fixture.pinia).getGroupsAndSubgroups()`
    ),
    // The requests table passes its whole row.
    requestEdit: form(
      'RequestedActivitiesForm',
      `{ open: true, editedActivity: ${JSON.stringify(REQUEST)}, onClose: on('close') }`
    ),
    reject: form(
      'RejectActivityRequestForm',
      `{ open: true, activityUid: '${REQUEST.uid}', onClose: on('close'), onCancel: on('cancel') }`
    ),
    sponsor: form(
      'ActivitiesCreateSponsorFromRequestedForm',
      `{ editedActivity: { uid: '${REQUEST.uid}' }, onClose: on('close') }`
    ),
    itemClass: form(
      'ActivityItemClassForm',
      `{ open: true, editedItemClass: { uid: '${ITEM_CLASS.uid}' }, onClose: on('close'), onSave: on('save') }`
    ),
    instanceClass: form(
      'ActivityInstanceClassForm',
      `{ open: true, editedInstanceClass: { uid: '${INSTANCE_CLASS.uid}' }, onClose: on('close'),
         onSave: on('save') }`
    ),
    nsv: form(
      'NonStandardVariableForm',
      `{ open: true, onClose: on('close'), onCreated: on('created') }`
    ),
    byGrouping: form('ActivitiesTable', `{ source: 'activities-by-grouping' }`),
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data) })
    }
    // A write the server refuses once when the test asks for it; the dialog must stay usable.
    const write = (op, payload) => {
      window.fixture.writes.push({ op, ...copy(payload) })
      if (window.fixture.fail.delete(op)) return Promise.reject(new Error('refused'))
      return Promise.resolve({ data: copy(payload.data ?? {}) })
    }`
  const ROWS = {
    'activity-groups': [GROUP],
    'activity-sub-groups': [SUBGROUP],
    activities: [],
  }
  const OBJECTS = {
    [ACTIVITY.uid]: ACTIVITY,
    [REQUEST.uid]: REQUEST,
    [GROUP.uid]: GROUP,
    [SUBGROUP.uid]: SUBGROUP,
  }
  const TERMS = {
    dataType: DATA_TYPES,
    semanticDataType: DATA_TYPES,
    role: ROLES,
    originType: [{ term_uid: 'C_OT_1', sponsor_preferred_name: 'Collected' }],
    originSource: [
      { term_uid: 'C_OS_1', sponsor_preferred_name: 'Investigator' },
    ],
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
    '@/api/activities': `${io}
      const rows = ${JSON.stringify(ROWS)}
      const objects = ${JSON.stringify(OBJECTS)}
      export default {
        get(params, source) {
          window.fixture.reads.push('get:' + source)
          return Promise.resolve({ data: { items: copy(rows[source]), total: rows[source].length } })
        },
        getObject: (source, uid) => read('getObject:' + source, objects[uid]),
        create: (data, source) => write('create', { source, data }),
        update: (uid, data, options, source) => write('update', { source, uid, data }),
        rejectActivityRequest: (uid, data) => write('reject', { uid, data }),
        createFromActivityRequest: (data) => write('createFromRequest', { data }),
        getSubGroups: (uid) => read('getSubGroups:' + uid, { items: [
          ${JSON.stringify(SUBGROUP)},
          // A retired subgroup is not offered.
          { ...${JSON.stringify(SUBGROUP)}, uid: 'ActivitySubGroup_PINE_OLD', name: 'Retired panel',
            status: 'Retired' },
        ] }),
        getSubGroupActivities: (uid) => read('getSubGroupActivities:' + uid, { items: [
          ${JSON.stringify({ ...ACTIVITY, item_key: ACTIVITY.uid })},
        ] }),
        getAuditTrail: () => read('getAuditTrail', { items: [], total: 0 }),
      }`,
    '@/api/activityItemClasses': `${io}
      export default {
        get: (uid) => read('itemClass:' + uid, ${JSON.stringify(ITEM_CLASS)}),
        update: (uid, data) => write('updateItemClass', { uid, data }),
        create: (data) => write('createItemClass', { data }),
      }`,
    '@/api/activityInstanceClasses': `${io}
      export default {
        getAll: () => read('instanceClasses', { items: ${JSON.stringify(INSTANCE_CLASSES)} }),
        get: (uid) => read('instanceClass:' + uid, ${JSON.stringify(INSTANCE_CLASS)}),
        update: (uid, data) => write('updateInstanceClass', { uid, data }),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      const terms = ${JSON.stringify(TERMS)}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name, { items: terms[name] ?? [] }),
      }`,
    '@/api/controlledTerminology/codelists': `${io}
      const page = { items: [${JSON.stringify(CODELIST)}], total: 1 }
      export default {
        getAll: () => read('codelists', page),
        search: (params) => read('codelists:search:' + params.search_string, page),
        searchByTerm: (params) => read('codelists:term:' + params.search_string, page),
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
  // Forms the activities table can open that are not part of this batch.
  const STUBS = [
    'components/library/ActivityInstanceForm.vue',
    'components/library/ActivityInstanceLinkingForm.vue',
    'components/tools/FeatureDisabledDialog.vue',
  ]
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-activity-forms-test-'))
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
        name: 'activity-forms-fixture',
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
        name: 'activity-forms-pages',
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
    // A field by its label, an option of the open menu, and a dialog by its title.
    const field = (text, scope = page) =>
      scope.getByLabel(text, { exact: true })
    // A select's input lies under its field: open the menu from the field.
    const openMenu = (input) =>
      input
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .click()
    const choose = async (input, text) => {
      await openMenu(input)
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: text })
        .first()
        .click()
    }
    const dialog = (title) =>
      page
        .locator('[data-cy="form-body"]')
        .filter({ has: page.locator('.dialog-title', { hasText: title }) })
    return {
      page,
      errors,
      setLanguage,
      reads: () => state('reads'),
      writes: () => state('writes'),
      notices: () => state('notices'),
      events: () => state('events'),
      fail,
      focused,
      field,
      openMenu,
      choose,
      dialog,
    }
  }
}

const LANGUAGES = [
  ['en', EN],
  ['ja', JA],
  ['en', EN],
]

test('the activity library dialogs read in Japanese and English and send what they sent before', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key] of [
    ['ActivityForms', 'name'],
    ['ActivityForms', 'add_grouping'],
    ['ActivityForms', 'remove_grouping'],
    ['ActivitiesTable', 'group_subgroups'],
    ['ActivitiesTable', 'subgroup_activities'],
    ['TermsSelectionForm', 'select_codelist_row'],
  ]) {
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      JA[section][key].match(/\{\w+\}/g),
      EN[section][key].match(/\{\w+\}/g),
      `${section}.${key}`
    )
  }
  // The default change description the edit dialogs send stays English in a Japanese session.
  assert.equal(JA._global.work_in_progress, EN._global.work_in_progress)

  await t.test(
    'add activity: labels, required fields, groupings, cancel and save',
    async () => {
      const o = await open('activity')
      const { page, field, choose } = o
      await expect.poll(async () => (await o.reads()).length).toBe(2)
      const body = page.locator('[data-cy="form-body"]')
      const save = (m) =>
        body.getByRole('button', { name: m._global.save, exact: true })

      const expectWords = async (m) => {
        await expect(body.locator('.dialog-title')).toHaveText(
          m.ActivityForms.add_activity
        )
        await expect(
          body.getByText(m.ActivityForms.activity_groupings, { exact: true })
        ).toBeVisible()
        for (const text of [
          m._global.library,
          m.ActivityForms.activity_name,
          m.ActivityForms.name_sentence_case,
          m.ActivityForms.nci_concept_id,
          m.ActivityForms.nci_concept_name,
          m.ActivityForms.synonyms,
          m.ActivityForms.is_data_collected,
          m.ActivityForms.multiple_instances,
          m.ActivityForms.abbreviation,
          m.ActivityForms.definition,
        ])
          await expect(field(text, body)).toBeAttached()
        await expect(
          field(m.ActivityForms.activity_group, body).first()
        ).toBeAttached()
        await expect(
          field(m.ActivityForms.activity_subgroup, body).first()
        ).toBeAttached()
        for (const name of [
          m.ActivityForms.add_grouping,
          m._global.online_help,
          m._global.cancel,
          m._global.save,
        ])
          await expect(
            body.getByRole('button', { name, exact: true })
          ).toBeVisible()
      }

      // Japanese; the library is the constant the dialog sends, shown as is.
      await expectWords(JA)
      await expect(field(JA._global.library, body)).toHaveValue('Sponsor')
      await expect(
        field(JA.ActivityForms.is_data_collected, body)
      ).toBeChecked()
      await expect(
        body.getByRole('textbox', { name: JA.ActivityForms.reason_for_change })
      ).toHaveCount(0)

      // Save with the required fields empty: each says so, and nothing is sent.
      await save(JA).click()
      const required = ['activity_group', 'activity_subgroup', 'activity_name']
      for (const key of required)
        await expect(
          field(JA.ActivityForms[key], body).first()
        ).toHaveAccessibleDescription(JA._errors.required)
      await expect(
        field(JA.ActivityForms.nci_concept_id, body)
      ).toHaveAccessibleDescription('')
      assert.deepEqual(await o.writes(), [])

      // A second grouping can be added and removed by named buttons.
      await body
        .getByRole('button', { name: JA.ActivityForms.add_grouping })
        .click()
      await expect(field(JA.ActivityForms.activity_group, body)).toHaveCount(2)
      await expect(
        body.getByRole('button', { name: JA.ActivityForms.remove_grouping })
      ).toHaveCount(1)

      // Type into an optional field and keep focus there.
      const nci = (m) => field(m.ActivityForms.nci_concept_id, body)
      await nci(JA).fill('C64849')
      await nci(JA).focus()

      // ja -> en -> ja -> en: the dialog and its shown messages reword; nothing is read or sent; the typed
      // text, the added grouping and focus stay.
      const count = (await o.reads()).length
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectWords(m)
        for (const key of required)
          await expect(
            field(m.ActivityForms[key], body).first()
          ).toHaveAccessibleDescription(m._errors.required)
        // Fields that showed no message still show none.
        await expect(
          field(m.ActivityForms.activity_group, body).nth(1)
        ).toHaveAccessibleDescription('')
        await expect(
          body.getByRole('button', {
            name: m.ActivityForms.remove_grouping,
            exact: true,
          })
        ).toHaveCount(1)
        await expect(nci(m)).toHaveValue('C64849')
        assert.equal(await o.focused(), 'C64849')
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Cancelling with changes asks first, in the current language; staying keeps the typed text.
      await o.setLanguage('ja')
      await body.getByRole('button', { name: JA._global.cancel }).click()
      const confirm = page
        .locator('.v-overlay--active .v-card')
        .filter({ hasText: JA._global.cancel_changes })
      await expect(confirm.locator('[data-cy="cancel-popup"]')).toHaveText(
        JA._global.cancel
      )
      await expect(confirm.locator('[data-cy="continue-popup"]')).toHaveText(
        JA._global.continue
      )
      await confirm.locator('[data-cy="cancel-popup"]').click()
      await expect(confirm).toHaveCount(0)
      await expect(nci(JA)).toHaveValue('C64849')
      assert.deepEqual(await o.events(), [])

      // Fill the dialog in English and save: the same request as before, and the success notice in English.
      await o.setLanguage('en')
      await choose(
        field(EN.ActivityForms.activity_group, body).first(),
        GROUP.name
      )
      await choose(
        field(EN.ActivityForms.activity_subgroup, body).first(),
        SUBGROUP.name
      )
      await body
        .getByRole('button', { name: EN.ActivityForms.remove_grouping })
        .click()
      await expect(field(EN.ActivityForms.activity_group, body)).toHaveCount(1)
      await field(EN.ActivityForms.activity_name, body).fill(ACTIVITY.name)
      await expect(
        field(EN.ActivityForms.name_sentence_case, body)
      ).toHaveValue(ACTIVITY.name.toLowerCase())
      await save(EN).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [created] = await o.writes()
      assert.equal(created.op, 'create')
      assert.equal(created.source, 'activities')
      assert.equal(created.data.name, ACTIVITY.name)
      assert.equal(created.data.name_sentence_case, ACTIVITY.name.toLowerCase())
      assert.equal(created.data.library_name, 'Sponsor')
      assert.equal(created.data.nci_concept_id, 'C64849')
      assert.deepEqual(created.data.activity_groupings, [
        { activity_group_uid: GROUP.uid, activity_subgroup_uid: SUBGROUP.uid },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: EN.ActivityForms.activity_created },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit activity: values as read, the reason box, help, a refused save and a saved one',
    async () => {
      const o = await open('activityEdit')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      const name = (m) => field(m.ActivityForms.activity_name, body)
      await expect(name(JA)).toHaveValue(ACTIVITY.name)
      await expect(body.getByText(GROUP.name, { exact: true })).toBeVisible()
      await expect(body.getByText(SUBGROUP.name, { exact: true })).toBeVisible()
      const reads = await o.reads()
      assert.deepEqual(reads.slice(-1), ['getObject:activities'])

      // The help panels: every title is a message (no raw key), and the open panel rewords.
      await body
        .getByRole('button', { name: JA._global.online_help, exact: true })
        .click()
      const help = page
        .locator('.v-overlay--active .v-card')
        .filter({ has: page.locator('.v-expansion-panel') })
      const helpTitles = (m) =>
        [
          'activity_group',
          'activity_subgroup',
          'name',
          'nci_concept_id',
          'is_data_collected',
          'abbreviation',
          'definition',
          'activity_name',
        ].map((key) => m.ActivityForms[key])
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(help.locator('.v-expansion-panel-title')).toHaveText(
          helpTitles(m)
        )
        await expect(body.locator('.dialog-title')).toHaveText(
          m.ActivityForms.edit_activity
        )
        // The reason box is named; its default is the text the server stores, unchanged in every language.
        const reason = body.getByRole('textbox', {
          name: m.ActivityForms.reason_for_change,
          exact: true,
        })
        await expect(reason).toHaveValue(EN._global.work_in_progress)
        await expect(
          body.getByText(m.ActivityForms.reason_for_change, { exact: true })
        ).toBeVisible()
        await expect(name(m)).toHaveValue(ACTIVITY.name)
      }
      await help
        .getByRole('button', { name: EN._global.close, exact: true })
        .click()
      await expect(help).toHaveCount(0)
      assert.equal((await o.reads()).length, reads.length)

      // The server refuses the save: no notice, the dialog stays open and Save can be pressed again.
      await o.setLanguage('ja')
      await o.fail('update')
      const save = body.getByRole('button', { name: JA._global.save })
      await save.click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      await expect(save).not.toHaveClass(/v-btn--loading/)
      await expect(save).toBeEnabled()
      assert.deepEqual(await o.notices(), [])
      assert.deepEqual(await o.events(), [])

      // Saved: the same request as before and the notice in Japanese.
      await save.click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [, updated] = await o.writes()
      assert.equal(updated.op, 'update')
      assert.equal(updated.uid, ACTIVITY.uid)
      assert.equal(updated.source, 'activities')
      assert.equal(updated.data.name, ACTIVITY.name)
      assert.equal(updated.data.change_description, 'Work in Progress')
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityForms.activity_updated },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test('add activity group: required fields and save', async () => {
    const o = await open('group')
    const { page, field } = o
    const body = page.locator('[data-cy="form-body"]')
    const labels = (m) => [
      m.ActivityForms.group_name,
      m.ActivityForms.name_sentence_case,
      m.ActivityForms.abbreviation,
      m.ActivityForms.nci_concept_id,
      m.ActivityForms.nci_concept_name,
      m.ActivityForms.definition,
    ]
    await expect(body.locator('.dialog-title')).toHaveText(
      JA.ActivityForms.add_group
    )
    await body.getByRole('button', { name: JA._global.save }).click()
    for (const key of ['group_name', 'definition'])
      await expect(
        field(JA.ActivityForms[key], body)
      ).toHaveAccessibleDescription(JA._errors.required)
    const abbreviation = (m) => field(m.ActivityForms.abbreviation, body)
    await abbreviation(JA).fill('LAB')
    await abbreviation(JA).focus()
    for (const [language, m] of LANGUAGES) {
      await o.setLanguage(language)
      await expect(body.locator('.dialog-title')).toHaveText(
        m.ActivityForms.add_group
      )
      for (const text of labels(m))
        await expect(field(text, body)).toBeAttached()
      for (const key of ['group_name', 'definition'])
        await expect(
          field(m.ActivityForms[key], body)
        ).toHaveAccessibleDescription(m._errors.required)
      await expect(abbreviation(m)).toHaveValue('LAB')
      assert.equal(await o.focused(), 'LAB')
      await expect(field(m.ActivityForms.change_description, body)).toHaveCount(
        0
      )
    }
    assert.deepEqual(await o.reads(), [])

    await field(EN.ActivityForms.group_name, body).fill(GROUP.name)
    await field(EN.ActivityForms.definition, body).fill(GROUP.definition)
    await o.setLanguage('ja')
    await body.getByRole('button', { name: JA._global.save }).click()
    await expect.poll(async () => (await o.writes()).length).toBe(1)
    const [created] = await o.writes()
    assert.equal(created.source, 'activity-groups')
    assert.equal(created.data.library_name, 'Sponsor')
    assert.equal(created.data.name, GROUP.name)
    assert.equal(created.data.name_sentence_case, GROUP.name.toLowerCase())
    assert.equal(created.data.abbreviation, 'LAB')
    assert.deepEqual(await o.notices(), [
      { msg: JA.ActivityForms.group_created },
    ])
    assert.deepEqual(await o.events(), ['close'])
    assert.deepEqual(o.errors, [])
    await page.close()
  })

  await t.test(
    'edit activity subgroup: values as read, the change description and save',
    async () => {
      const o = await open('subgroupEdit')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      await expect(field(JA.ActivityForms.subgroup_name, body)).toHaveValue(
        SUBGROUP.name
      )
      assert.deepEqual(await o.reads(), ['getObject:activity-sub-groups'])
      const change = (m) => field(m.ActivityForms.change_description, body)
      await expect(change(JA)).toHaveValue('')
      await body.getByRole('button', { name: JA._global.save }).click()
      await expect(change(JA)).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.ActivityForms.edit_subgroup
        )
        await expect(field(m.ActivityForms.subgroup_name, body)).toHaveValue(
          SUBGROUP.name
        )
        await expect(field(m.ActivityForms.definition, body)).toHaveValue(
          SUBGROUP.definition
        )
        await expect(change(m)).toHaveAccessibleDescription(m._errors.required)
      }
      assert.deepEqual(await o.writes(), [])
      await change(EN).fill('Renamed for PS-PINE-204')
      await body.getByRole('button', { name: EN._global.save }).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [updated] = await o.writes()
      assert.equal(updated.source, 'activity-sub-groups')
      assert.equal(updated.uid, SUBGROUP.uid)
      assert.equal(updated.data.change_description, 'Renamed for PS-PINE-204')
      assert.deepEqual(await o.notices(), [
        { msg: EN.ActivityForms.subgroup_updated },
      ])
      assert.equal((await o.reads()).length, 1)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'activity request: required fields, the group before the subgroup, and save',
    async () => {
      const o = await open('request')
      const { page, field, choose } = o
      const body = page.locator('[data-cy="form-body"]')
      await expect.poll(async () => (await o.reads()).length).toBe(2)
      const labels = (m) => [
        m.ActivityForms.activity_group,
        m.ActivityForms.activity_subgroup,
        m.ActivityForms.activity_name,
        m.ActivityForms.name_sentence_case,
        m.ActivityFormsRequested.abbreviation,
        m.ActivityFormsRequested.definition,
        m.ActivityFormsRequested.rationale_for_request,
      ]
      await expect(
        field(JA.ActivityForms.activity_subgroup, body)
      ).toBeDisabled()
      await body.getByRole('button', { name: JA._global.save }).click()
      const required = (m) => [
        m.ActivityForms.activity_group,
        m.ActivityForms.activity_name,
        m.ActivityFormsRequested.rationale_for_request,
      ]
      for (const text of required(JA))
        await expect(field(text, body)).toHaveAccessibleDescription(
          JA._errors.required
        )
      const definition = (m) => field(m.ActivityFormsRequested.definition, body)
      await definition(JA).fill(REQUEST.definition)
      await definition(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.ActivityForms.add_activity_request
        )
        for (const text of labels(m))
          await expect(field(text, body)).toBeAttached()
        for (const text of required(m))
          await expect(field(text, body)).toHaveAccessibleDescription(
            m._errors.required
          )
        await expect(definition(m)).toHaveValue(REQUEST.definition)
        assert.equal(await o.focused(), REQUEST.definition)
        await expect(
          body.getByRole('textbox', {
            name: m.ActivityForms.reason_for_change,
          })
        ).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, 2)

      await o.setLanguage('ja')
      await choose(field(JA.ActivityForms.activity_group, body), GROUP.name)
      await choose(
        field(JA.ActivityForms.activity_subgroup, body),
        SUBGROUP.name
      )
      await field(JA.ActivityForms.activity_name, body).fill(REQUEST.name)
      await field(JA.ActivityFormsRequested.rationale_for_request, body).fill(
        REQUEST.request_rationale
      )
      await body.getByRole('button', { name: JA._global.save }).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [created] = await o.writes()
      assert.equal(created.source, 'activities')
      assert.equal(created.data.library_name, 'Requested')
      assert.equal(created.data.is_request_final, true)
      assert.equal(created.data.name, REQUEST.name)
      assert.equal(created.data.request_rationale, REQUEST.request_rationale)
      assert.deepEqual(created.data.activity_groupings, [
        { activity_group_uid: GROUP.uid, activity_subgroup_uid: SUBGROUP.uid },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: JA.ActivityForms.activity_created },
      ])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test('edit activity request: the named reason box', async () => {
    const o = await open('requestEdit')
    const { page, field } = o
    const body = page.locator('[data-cy="form-body"]')
    for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
      await o.setLanguage(language)
      await expect(body.locator('.dialog-title')).toHaveText(
        m.ActivityForms.edit_activity_request
      )
      await expect(field(m.ActivityForms.activity_name, body)).toHaveValue(
        REQUEST.name
      )
      await expect(
        field(m.ActivityFormsRequested.rationale_for_request, body)
      ).toHaveValue(REQUEST.request_rationale)
      await expect(
        body.getByRole('textbox', {
          name: m.ActivityForms.reason_for_change,
          exact: true,
        })
      ).toBeVisible()
    }
    assert.deepEqual(await o.reads(), ['getObject:activities'])
    assert.deepEqual(o.errors, [])
    await page.close()
  })

  await t.test(
    'reject activity request: a length limit worded with its number, and save',
    async () => {
      const o = await open('reject')
      const { page, field } = o
      const body = page.locator('[data-cy="form-body"]')
      const contact = (m) => field(m.ActivityFormsRequested.contact, body)
      const reason = (m) =>
        field(m.ActivityFormsRequested.rejecting_reason, body)
      await contact(JA).fill('PINE-CONTACT')
      await expect(contact(JA)).toHaveAccessibleDescription(
        fill(JA._errors.max_length_reached, { length: 5 })
      )
      await body.getByRole('button', { name: JA._global.save }).click()
      await expect(reason(JA)).toHaveAccessibleDescription(JA._errors.required)
      await contact(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(body.locator('.dialog-title')).toHaveText(
          m.ActivityFormsRequested.reject_activity
        )
        await expect(contact(m)).toHaveAccessibleDescription(
          fill(m._errors.max_length_reached, { length: 5 })
        )
        await expect(reason(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(contact(m)).toHaveValue('PINE-CONTACT')
        assert.equal(await o.focused(), 'PINE-CONTACT')
      }
      assert.deepEqual(await o.writes(), [])
      await reason(EN).fill('Duplicate of Activity_PINE_101 <HbA1c>')
      await contact(EN).fill('PINE1')
      await body.getByRole('button', { name: EN._global.save }).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          op: 'reject',
          uid: REQUEST.uid,
          data: {
            contact_person: 'PINE1',
            reason_for_rejecting: 'Duplicate of Activity_PINE_101 <HbA1c>',
          },
        },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: EN.ActivityFormsRequested.activity_rejected },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'handle an activity request: step titles, a required name, a refused save and a saved one',
    async () => {
      const o = await open('sponsor')
      const { page, field } = o
      const steps = page.locator('.v-stepper-item__title')
      const step = page.locator('.v-stepper-window:visible')
      await expect(
        field(JA.ActivityForms.activity_name, step).first()
      ).toHaveValue(REQUEST.name)
      await expect.poll(async () => (await o.reads()).length).toBe(4)
      const count = (await o.reads()).length
      const stepTitles = (m) => [
        m.ActivityFormsRequested.activity_request,
        m.ActivityFormsRequested.sponsor_activity,
        m.ActivityFormsRequested.confirmation,
      ]
      // Step 1: the request as read, read only.
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(page.locator('.dialog-title')).toHaveText(
          m.ActivityTable.handle_placeholder_request
        )
        await expect(steps).toHaveText(stepTitles(m))
        await expect(
          field(m.ActivityFormsRequested.rationale_for_request, step)
        ).toHaveValue(REQUEST.request_rationale)
        await expect(step.getByText(GROUP.name, { exact: true })).toBeVisible()
        for (const name of [
          m._global.cancel,
          m._global.reject,
          m._global.continue,
        ])
          await expect(
            step.getByRole('button', { name, exact: true })
          ).toBeVisible()
      }

      // Step 2: the sponsor activity; an emptied name says it is required, in the current language.
      await o.setLanguage('ja')
      await step.getByRole('button', { name: JA._global.continue }).click()
      const name = (m) => field(m.ActivityForms.activity_name, step).first()
      await expect(name(JA)).toHaveValue(REQUEST.name)
      await name(JA).fill('')
      await expect(name(JA)).toHaveAccessibleDescription(JA._errors.required)
      // Typing in the name searches the sponsor activities, as before; the language changes below read nothing.
      await expect.poll(async () => (await o.reads()).length).toBe(count + 1)
      assert.equal((await o.reads()).at(-1), 'get:activities')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(steps).toHaveText(stepTitles(m))
        await expect(name(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(
          step.getByRole('button', { name: m._global.previous, exact: true })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count + 1)
      await name(EN).fill('Fasting glucose (sponsor)')
      await expect(
        field(EN.ActivityForms.name_sentence_case, step)
      ).toHaveValue('fasting glucose (sponsor)')

      // Step 3: what was requested beside the new sponsor activity.
      await step.getByRole('button', { name: EN._global.continue }).click()
      for (const [language, m] of [
        ['ja', JA],
        ['en', EN],
      ]) {
        await o.setLanguage(language)
        for (const heading of [
          m.ActivityFormsRequested.requested_activity,
          m.ActivityFormsRequested.new_sponsor_concept,
        ])
          await expect(step.getByText(heading, { exact: true })).toBeVisible()
        await expect(
          step.locator(
            '[data-cy="confirmation-request-activity-name-field"] input'
          )
        ).toHaveValue(REQUEST.name)
        await expect(
          step.locator(
            '[data-cy="confirmation-sponsor-activity-name-field"] input'
          )
        ).toHaveValue('Fasting glucose (sponsor)')
        await expect(
          step.locator('[data-cy="confirmation-sponsor-group-field"] input')
        ).toHaveValue(GROUP.name)
        await expect(
          step.locator('[data-cy="confirmation-sponsor-subgroup-field"] input')
        ).toHaveValue(SUBGROUP.name)
      }

      // The server refuses the save: Save can be pressed again, nothing breaks.
      await o.setLanguage('ja')
      await o.fail('createFromRequest')
      const save = step.getByRole('button', { name: JA._global.save })
      await save.click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      await expect(save).not.toHaveClass(/v-btn--loading/)
      assert.deepEqual(await o.notices(), [])
      await save.click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [, created] = await o.writes()
      assert.equal(created.data.library_name, 'Sponsor')
      assert.equal(created.data.activity_request_uid, REQUEST.uid)
      assert.equal(created.data.name, 'Fasting glucose (sponsor)')
      assert.equal(
        created.data.activity_groupings[0].activity_subgroup_uid,
        SUBGROUP.uid
      )
      assert.deepEqual(await o.notices(), [
        {
          msg: JA.ActivityFormsRequested.new_concept_warning,
          type: 'warning',
        },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit activity item class and instance class: values as read and save',
    async () => {
      for (const [name, title, section, op, uid] of [
        [
          'itemClass',
          'edit_title',
          'ActivityItemClassForm',
          'updateItemClass',
          ITEM_CLASS.uid,
        ],
        [
          'instanceClass',
          'edit_title',
          'ActivityInstanceClassForm',
          'updateInstanceClass',
          INSTANCE_CLASS.uid,
        ],
      ]) {
        const o = await open(name)
        const { page, field } = o
        const body = page.locator('[data-cy="form-body"]')
        const item = name === 'itemClass'
        const value = item ? ITEM_CLASS : INSTANCE_CLASS
        await expect(field(JA._global.name, body)).toHaveValue(value.name)
        await expect
          .poll(async () => (await o.reads()).length)
          .toBe(item ? 3 : 2)
        const change = (m) => field(m._global.change_description, body)
        // The default change description is the text the server stores, unchanged in every language.
        await expect(change(JA)).toHaveValue(EN._global.work_in_progress)
        await change(JA).fill('')
        await expect(change(JA)).toHaveAccessibleDescription(
          JA._errors.required
        )
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect(body.locator('.dialog-title')).toHaveText(
            m[section][title]
          )
          await expect(field(m._global.name, body)).toHaveValue(value.name)
          await expect(field(m._global.definition, body)).toHaveValue(
            value.definition
          )
          await expect(change(m)).toHaveAccessibleDescription(
            m._errors.required
          )
          if (item) {
            await expect(
              field(m.ActivityItemClassForm.display_name, body)
            ).toHaveValue(ITEM_CLASS.display_name)
            await expect(field(m._global.order, body)).toHaveValue('3')
            for (const text of [
              m.ActivityItemClassForm.role,
              m.ActivityItemClassForm.data_type,
              m.ActivityItemClassForm.nci_concept_id,
            ])
              await expect(field(text, body)).toBeAttached()
            await expect(
              body.getByText('Record Qualifier', { exact: true })
            ).toBeVisible()
            await expect(body.getByText('Text', { exact: true })).toBeVisible()
          } else {
            await expect(
              field(m.ActivityInstanceClassForm.parent, body)
            ).toBeAttached()
            await expect(
              body.getByText('Finding <root>', { exact: true })
            ).toBeVisible()
            await expect(
              field(m.ActivityInstanceClassForm.is_domain_specific, body)
            ).toBeChecked()
          }
        }
        assert.equal((await o.reads()).length, item ? 3 : 2)
        await change(EN).fill('Reworded for PS-PINE-204')
        await body.getByRole('button', { name: EN._global.save }).click()
        await expect.poll(async () => (await o.writes()).length).toBe(1)
        const [updated] = await o.writes()
        assert.equal(updated.op, op)
        assert.equal(updated.uid, uid)
        assert.equal(
          updated.data.change_description,
          'Reworded for PS-PINE-204'
        )
        if (item) {
          assert.equal(updated.data.role_uid, 'C_ROLE_1')
          assert.equal(updated.data.data_type_uid, 'C_DT_TEXT')
          assert.equal(updated.data.order, 3)
        } else {
          assert.equal(updated.data.parent_uid, 'ActivityInstanceClass_PINE_2')
          assert.equal(updated.data.is_domain_specific, true)
        }
        const notice = { msg: EN[section].update_success }
        if (!item) notice.type = 'success'
        assert.deepEqual(await o.notices(), [notice])
        assert.deepEqual(await o.events(), ['save', 'close'])
        assert.deepEqual(o.errors, [])
        await page.close()
      }
    }
  )

  await t.test(
    'add non-standard variable: labels, the codelist chooser, required fields and save',
    async () => {
      const o = await open('nsv')
      const { page, field, choose, dialog } = o
      const nsv = (m) => dialog(m.NonStandardVariableForm.add_title)
      await expect(nsv(JA)).toBeVisible()
      await expect.poll(async () => (await o.reads()).length).toBe(5)
      const required = (m) =>
        [
          'activity_instance_class',
          'is_cdisc_defined',
          'nsv_code',
          'nsv_label',
          'name',
          'role',
          'data_type',
          'length',
        ].map((key) => `${m.NonStandardVariableForm[key]}*`)
      const optional = (m) =>
        [
          'is_multiple',
          'codelist_codes',
          'algorithm',
          'origin_type',
          'origin_source',
          'definition_optional',
          'derivation_rule',
          'nci_concept_id',
          'nci_concept_name',
        ].map((key) => m.NonStandardVariableForm[key])
      // The defaults are chosen from the classes and roles read, and shown as read.
      await expect(
        nsv(JA).getByText('SubjectObservation', { exact: true })
      ).toBeVisible()
      await expect(
        nsv(JA).getByText('Record Qualifier', { exact: true })
      ).toBeVisible()
      const search = (m) =>
        nsv(m).getByRole('button', {
          name: m.NonStandardVariableForm.select_codelists,
          exact: true,
        })
      await expect(search(JA)).toBeDisabled()

      // The data type menu: its column headings, and the XML data type hint as read.
      await o.openMenu(
        field(`${JA.NonStandardVariableForm.data_type}*`, nsv(JA))
      )
      const menu = page.locator('.v-overlay--active .v-list').last()
      await expect(menu).toContainText(
        JA.NonStandardVariableForm.data_type_column
      )
      await expect(menu).toContainText(
        JA.NonStandardVariableForm.nsv_xml_dt_column
      )
      await menu.locator('.v-list-item').filter({ hasText: 'CT Term' }).click()
      await expect(search(JA)).toBeEnabled()

      // The codelist chooser: its words follow the language while it is open; the chosen row stays.
      await search(JA).click()
      const chooser = (m) => dialog(m.NonStandardVariableForm.select_codelists)
      await expect(
        chooser(JA).getByText('No Yes Response <PINE>', { exact: true })
      ).toBeVisible()
      // Each row's choice is named by the codelist as read.
      const row = (m) =>
        chooser(m).getByRole('radio', {
          name: fill(m.TermsSelectionForm.select_codelist_row, {
            name: 'No Yes Response <PINE>',
          }),
          exact: true,
        })
      await row(JA).click()
      const count = (await o.reads()).length
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(chooser(m)).toBeVisible()
        for (const text of [
          m.TermsSelectionForm.search_for_codelists,
          m.TermsSelectionForm.search_by_codelist,
          m.TermsSelectionForm.search_by_term,
          m.TermsSelectionForm.ordinal_codelists,
          m.TermsSelectionForm.response_codelists,
          m.TermsSelectionForm.whole_word_match,
        ])
          await expect(field(text, chooser(m))).toBeAttached()
        for (const title of [
          m.TermsSelectionForm.library,
          m.TermsSelectionForm.sponsor_name,
          m.TermsSelectionForm.submission_value,
          'UID',
        ])
          await expect(
            chooser(m).locator('thead th').filter({ hasText: title }).first()
          ).toBeVisible()
        await expect(row(m)).toBeChecked()
        await expect(
          field(m.TermsSelectionForm.search_by_codelist, chooser(m))
        ).toBeChecked()
        await expect(
          chooser(m).getByText(CODELIST.codelist_uid, { exact: true })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      await chooser(EN).getByRole('button', { name: EN._global.save }).click()
      await expect(chooser(EN)).toHaveCount(0)
      await expect(
        field(EN.NonStandardVariableForm.codelist_codes, nsv(EN))
      ).toHaveValue('NY')

      // Save with the required texts empty: each says so, in the current language.
      await nsv(EN).getByRole('button', { name: EN._global.save }).click()
      const missing = (m) =>
        ['nsv_code', 'nsv_label', 'name', 'length'].map(
          (key) => `${m.NonStandardVariableForm[key]}*`
        )
      const code = (m) =>
        field(`${m.NonStandardVariableForm.nsv_code}*`, nsv(m))
      for (const [language, m] of [
        ['en', EN],
        ['ja', JA],
      ]) {
        await o.setLanguage(language)
        for (const text of required(m))
          await expect(field(text, nsv(m))).toBeAttached()
        for (const text of optional(m))
          await expect(field(text, nsv(m))).toBeAttached()
        for (const text of missing(m))
          await expect(field(text, nsv(m))).toHaveAccessibleDescription(
            m._errors.required
          )
      }
      assert.deepEqual(await o.writes(), [])

      // The code is written in capitals and the name follows the label, as before.
      await code(JA).fill('lbfast')
      await expect(code(JA)).toHaveValue('LBFAST')
      await field(`${JA.NonStandardVariableForm.nsv_label}*`, nsv(JA)).fill(
        'Fasting status'
      )
      await expect(
        field(`${JA.NonStandardVariableForm.name}*`, nsv(JA))
      ).toHaveValue('fasting_status')
      await field(`${JA.NonStandardVariableForm.length}*`, nsv(JA)).fill('1')
      await choose(
        field(`${JA.NonStandardVariableForm.origin_type}`, nsv(JA)),
        'Collected'
      )
      await nsv(JA).getByRole('button', { name: JA._global.save }).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [created] = await o.writes()
      assert.equal(created.op, 'createItemClass')
      assert.equal(created.data.name, 'fasting_status')
      assert.equal(created.data.display_name, 'Fasting status')
      assert.equal(created.data.library_name, 'Sponsor')
      assert.equal(created.data.role_uid, 'C_ROLE_1')
      assert.equal(created.data.data_type_uid, 'C_DT_CT')
      assert.deepEqual(created.data.valid_codelist_uids, [
        CODELIST.codelist_uid,
      ])
      assert.deepEqual(
        created.data.activity_instance_classes.map((c) => c.uid),
        ['ActivityInstanceClass_PINE_1']
      )
      assert.equal(created.data.non_standard_variable.code, 'LBFAST')
      assert.equal(created.data.non_standard_variable.length, 1)
      assert.equal(
        created.data.non_standard_variable.origin_type.term_uid,
        'C_OT_1'
      )
      assert.deepEqual(await o.notices(), [
        { msg: JA.NonStandardVariableForm.created, type: 'success' },
      ])
      assert.deepEqual(await o.events(), ['created', 'close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'activities by grouping: named expand buttons that say whether they are open',
    async () => {
      const o = await open('byGrouping')
      const { page } = o
      const button = (m, key, name) =>
        page.getByRole('button', {
          name: fill(m.ActivitiesTable[key], { name }),
          exact: true,
        })
      await expect(button(JA, 'group_subgroups', GROUP.name)).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await button(JA, 'group_subgroups', GROUP.name).click()
      await expect(
        button(JA, 'subgroup_activities', SUBGROUP.name)
      ).toHaveAttribute('aria-expanded', 'false')
      // The retired subgroup is not offered.
      await expect(page.getByText('Retired panel')).toHaveCount(0)
      await button(JA, 'subgroup_activities', SUBGROUP.name).click()
      await expect(page.getByText(ACTIVITY.name, { exact: true })).toBeVisible()
      const count = (await o.reads()).length
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(button(m, 'group_subgroups', GROUP.name)).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await expect(
          button(m, 'subgroup_activities', SUBGROUP.name)
        ).toHaveAttribute('aria-expanded', 'true')
        await expect(
          page.getByText(ACTIVITY.name, { exact: true })
        ).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      // English, the shipped wording.
      await expect(
        page.getByRole('button', { name: `Subgroups of ${GROUP.name}` })
      ).toBeVisible()
      await button(EN, 'subgroup_activities', SUBGROUP.name).click()
      await expect(
        button(EN, 'subgroup_activities', SUBGROUP.name)
      ).toHaveAttribute('aria-expanded', 'false')
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )
})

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

// PLAN-42: the forms the study visits panel, the disease milestones panel and the schedule of activities open,
// rendered from the shipped English and Japanese catalogs with synthetic PS-PINE-204 rows and typed doubles of the
// study API and the real epochs store: the visit wizard (add a scheduled visit, a manually dated visit with its
// source timing, edit), duplicating a visit (saved, refused and tried again), the disease milestone dialog (add,
// edit) and grouping visits of the schedule (range or list, and the template dialog the server asks for). Values
// read from the server are drawn exactly as read and escaped once; what the forms send stays as it is today; a
// language change rewords the open form, its step titles and the messages shown from what it already read: no new
// read, nothing sent, and typed text, choices, the current step and focus stay.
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
const DAYS = 'UnitDefinition_PINE_days'
const WEEKS = 'UnitDefinition_PINE_weeks'
const UNITS = [
  { uid: DAYS, name: 'days' },
  { uid: WEEKS, name: 'weeks' },
]
const term = (uid, name, submission_value) => ({
  term_uid: uid,
  sponsor_preferred_name: name,
  ...(submission_value ? { submission_value } : {}),
})
const TERMS = {
  epochs: [
    term('C_PINE_EP_1', 'Screening'),
    term('C_PINE_EP_2', 'Treatment <1>'),
    term('C_PINE_EP_B', 'Basic'),
  ],
  visitTypes: [
    term('C_PINE_VT_1', 'Screening & "check"'),
    term('C_PINE_VT_2', 'Treatment'),
    term('C_PINE_VT_U', 'Unscheduled', 'UNSCHED VISIT TYPE'),
    term('C_PINE_VT_N', 'Non-visit', 'NONVISIT VISIT TYPE'),
  ],
  timepointReferences: [
    term('C_PINE_TR_1', 'Global anchor visit', 'GLOBAL ANCHOR VISIT REFERENCE'),
    term(
      'C_PINE_TR_2',
      'Anchor visit in visit group',
      'ANCHOR VISIT IN VISIT GROUP REFERENCE'
    ),
    term('C_PINE_TR_3', 'Baseline <B>'),
  ],
  contactModes: [
    term('C_PINE_CM_1', 'On Site <Visit>'),
    term('C_PINE_CM_2', 'Virtual Visit', 'VIRTLVIS'),
  ],
  repeatingVisitFrequency: [term('C_PINE_RF_1', 'Weekly')],
  epochAllocations: [
    term('C_PINE_EA_1', 'Current Visit'),
    term('C_PINE_EA_2', 'Previous Visit'),
    term('C_PINE_EA_3', 'Date Current Visit'),
  ],
  diseaseMilestoneTypes: [
    term('C_PINE_DM_1', 'Disease <onset>'),
    term('C_PINE_DM_2', 'Diagnosis'),
  ],
}
const EPOCHS = [
  { uid: 'StudyEpoch_PINE_1', epoch: 'C_PINE_EP_1', epoch_name: 'Screening', order: 1 },
  {
    uid: 'StudyEpoch_PINE_2',
    epoch: 'C_PINE_EP_2',
    epoch_name: 'Treatment <1>',
    order: 2,
  },
  { uid: 'StudyEpoch_PINE_BASIC', epoch: 'C_PINE_EP_B', epoch_name: 'Basic', order: 3 },
]
const VISIT_NAME = 'Visit 1 <b>screen</b>'
const visit = (fields) => ({
  study_uid: STUDY_UID,
  study_epoch_uid: 'StudyEpoch_PINE_1',
  visit_class: 'SINGLE_VISIT',
  visit_subclass: 'SINGLE_VISIT',
  visit_type: term('C_PINE_VT_1', 'Screening & "check"'),
  visit_contact_mode: term('C_PINE_CM_1', 'On Site <Visit>'),
  time_reference: term('C_PINE_TR_3', 'Baseline <B>'),
  epoch_allocation: term('C_PINE_EA_1', 'Current Visit'),
  time_unit_uid: DAYS,
  time_unit_name: 'days',
  visit_window_unit_uid: DAYS,
  visit_window_unit_name: 'days',
  is_global_anchor_visit: false,
  show_visit: true,
  ...fields,
})
const VISITS = [
  visit({
    uid: 'StudyVisit_PINE_1',
    order: 1,
    visit_name: VISIT_NAME,
    visit_short_name: 'V1',
    visit_number: 1,
    unique_visit_number: 100,
    time_value: -14,
    min_visit_window_value: -2,
    max_visit_window_value: 2,
    study_day_label: 'Day -14',
    study_week_label: 'Week -2',
  }),
  visit({
    uid: 'StudyVisit_PINE_2',
    order: 2,
    study_epoch_uid: 'StudyEpoch_PINE_2',
    visit_name: 'Visit 2',
    visit_short_name: 'V2',
    visit_number: 2,
    unique_visit_number: 200,
    is_global_anchor_visit: true,
    time_value: 0,
    study_day_label: 'Day 1',
    study_week_label: 'Week 1',
  }),
  // A manually dated visit in the first epoch: its timing is worded in the interface language from the source
  // rule as read, with the anchor's name as read.
  visit({
    uid: 'StudyVisit_PINE_3',
    order: 3,
    visit_class: 'MANUALLY_DEFINED_VISIT',
    timing_mode: 'UNTIMED',
    untimed_timing: {
      kind: 'event_relative',
      anchor_visit_uid: 'StudyVisit_PINE_2',
      nominal_offset_days: 15,
    },
    visit_contact_mode: null,
    time_reference: null,
    visit_name: 'Follow-up D15',
    visit_short_name: 'F15',
    visit_number: 3,
    unique_visit_number: 300,
    time_value: null,
    study_day_label: null,
    study_week_label: null,
  }),
]
const GLOBAL_ANCHOR = {
  uid: 'StudyVisit_PINE_2',
  visit_type_name: 'Treatment <anchor>',
}
const PREVIEW = {
  visit_name: 'Visit 4',
  visit_short_name: 'V4',
  visit_number: 4,
  unique_visit_number: 400,
  start_rule: null,
  study_day_label: 'Day -14',
  study_week_label: 'Week -2',
}
// The visit the duplicate dialog copies, as the visits table passes it.
const DUPLICATED = VISITS[0]
const REFUSAL = 'Visit <b>clash</b> & "overlap"'
const MILESTONE = {
  uid: 'StudyDiseaseMilestone_PINE_1',
  study_uid: STUDY_UID,
  disease_milestone_type: 'C_PINE_DM_1',
  disease_milestone_type_name: 'Disease <onset>',
  repetition_indicator: true,
}
// The visit columns of the schedule the user selected, as the schedule passes them.
const SOA_VISITS = [
  { text: 'V1', refs: [{ uid: 'StudyVisit_PINE_1' }], footnotes: [] },
  {
    text: 'V2 <b>',
    refs: [{ uid: 'StudyVisit_PINE_2' }],
    footnotes: [{ uid: 'StudyFootnote_PINE_1' }],
  },
  { text: 'V3', refs: [{ uid: 'StudyVisit_PINE_3' }], footnotes: [] },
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], events: [], flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: page }] })
    // The stores live before the form is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}) {
      const app = createApp({ render: () => h(Suspense, null, () => h(component, props)) })
      app.use(pinia).use(router).use(i18n).use(vuetify).use(formRules)
      app.provide('notificationHub', {
        add: (n) => window.fixture.notices.push(JSON.parse(JSON.stringify(n))),
        clearErrors() {},
      })
      await router.replace('/')
      app.mount('#app')
    }
  `
  const form = (file, props, before = '') => `
    import { mount, on } from '/prelude.js'
    import Form from '@/components/studies/${file}.vue'
    ${before}
    await mount(Form, ${props})`
  // The visits table has read the study's time units before it opens a visit form.
  const units = `import { useEpochsStore } from '@/stores/studies-epochs'
    await useEpochsStore().fetchStudyTimeUnits()`
  // The visits panel reads the study's visit mode before it opens the visit form (2.12.0).
  const visitMode = `${units}
    await useEpochsStore().fetchStudyVisitMode('${STUDY_UID}')`
  // Page name: [module, flags]. noAnchor: the study has no global anchor visit yet.
  const pages = {
    visitAdd: [form('visits/StudyVisitTimelineForm', `{ onClose: on('close') }`, visitMode), {}],
    visitUntimed: [
      form('visits/StudyVisitTimelineForm', `{ onClose: on('close') }`, visitMode),
      { noAnchor: true },
    ],
    visitEdit: [
      form(
        'visits/StudyVisitTimelineForm',
        `{ studyVisit: ${JSON.stringify(VISITS[0])}, onClose: on('close') }`,
        visitMode
      ),
      {},
    ],
    duplicate: [
      form(
        'visits/StudyVisitsDuplicateForm',
        `{ open: true, studyVisit: ${JSON.stringify(DUPLICATED)}, onClose: on('close') }`,
        units
      ),
      {},
    ],
    milestoneAdd: [
      form('DiseaseMilestoneForm', `{ open: true, onClose: on('close') }`),
      {},
    ],
    milestoneEdit: [
      form(
        'DiseaseMilestoneForm',
        `{ open: true, diseaseMilestone: { uid: '${MILESTONE.uid}' }, onClose: on('close') }`
      ),
      {},
    ],
    group: [
      form(
        'visits/CollapsibleVisitDisplaySelectForm',
        `{ open: true, visits: ${JSON.stringify(SOA_VISITS)}, onClose: on('close'),
           onCreated: on('created') }`
      ),
      {},
    ],
    groupApart: [
      form(
        'visits/CollapsibleVisitDisplaySelectForm',
        `{ open: true, visits: ${JSON.stringify([SOA_VISITS[0], SOA_VISITS[2]])},
           areConsecutiveVisitsSelected: false, onClose: on('close'), onCreated: on('created') }`
      ),
      {},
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
      window.fixture.writes.push(copy({ name, data }))
      return Promise.resolve({ data: copy(response) })
    }
    const refuse = (name, data, response) => {
      window.fixture.writes.push(copy({ name, data }))
      return Promise.reject({ response })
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
    '@/api/studyEpochs': `${io}
      const visits = ${JSON.stringify(VISITS)}
      export default {
        getAllowedConfigs: () => read('epochConfigs', []),
        getStudyVisitMode: () => read('visitMode', { manual_visit_mode: false }),
        getStudyEpochs: () => read('epochs', { items: ${JSON.stringify(EPOCHS)} }),
        getStudyVisit: (study, uid) => read('visit:' + uid, visits.find((v) => v.uid === uid)),
        getStudyVisits: () => read('visits', { items: visits, total: visits.length }),
        getGlobalAnchorVisit: () => read('globalAnchor', flags().noAnchor ? null : ${JSON.stringify(GLOBAL_ANCHOR)}),
        getAnchorVisitsInGroupOfSubvisits: () => read('groupAnchors', [${JSON.stringify(VISITS[1])}]),
        getAnchorVisitsForSpecialVisit: () => read('specialAnchors', []),
        getAmountOfVisitsInStudyEpoch: () => read('visitCount', 1),
        // A preview is a read the server answers by post; it changes nothing.
        getStudyVisitPreview: (study, data) => read('preview', { ...data, ...${JSON.stringify(PREVIEW)} }),
        addStudyVisit: (study, data) => String(data.time_value) === '99'
          ? refuse('addStudyVisit', data, { status: 400, data: { message: ${JSON.stringify(REFUSAL)} } })
          : write('addStudyVisit', data),
        updateStudyVisit: (study, uid, data) => write('updateStudyVisit:' + uid, data),
        // The schedule asks once without a template; the server cannot group visits whose activities differ.
        createCollapsibleVisitGroup: (study, data) => data.overwrite_visit_from_template
          ? write('createGroup', data)
          : refuse('createGroup', data, { status: 400, data: { type: 'ValidationException' } }),
      }`,
    '@/api/units': `${io}
      export default { getBySubset: (subset) => read('units:' + subset, { items: ${JSON.stringify(UNITS)} }) }`,
    '@/api/controlledTerminology/terms': `${io}
      const terms = ${JSON.stringify(TERMS)}
      export default {
        getTermsByCodelist: (name) => read('terms:' + name,
          { items: terms[name] ?? [], total: (terms[name] ?? []).length }),
      }`,
    '@/api/study': `${io}
      export default {
        getStudyDiseaseMilestone: (study, uid) => read('milestone:' + uid, ${JSON.stringify(MILESTONE)}),
        createStudyDiseaseMilestone: (study, data) => write('createMilestone', data),
        updateStudyDiseaseMilestone: (study, uid, data) => write('updateMilestone:' + uid, data),
      }`,
    '@/api/repository': 'export default {}',
    // The epochs store asks the flags which lag times an epoch shows; the visit forms show none.
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: (name) => Boolean(window.fixture.flags[name]) })',
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: { uid: '${STUDY_UID}' },
        selectedStudyVersion: null,
      }))`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-visit-forms-test-'))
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
        name: 'visit-forms-fixture',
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
        name: 'visit-forms-pages',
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
      body: page.locator('[data-cy="form-body"]').first(),
    }
  }
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const radio = (scope, name) => scope.getByRole('radio', { name, exact: true })
// The visit form of 2.12.0, drawn under the time line.
const visitForm = (page) => page.locator('[data-cy="study-visit-timeline-form"]')
// The choice a select or autocomplete shows, from its input.
const shown = (input) =>
  input
    .locator(
      'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
    )
    .locator('.v-select__selection-text, .v-autocomplete__selection-text')
// A switch of the form, by its Cypress hook (the switches are worded by the text beside them).
const switchInput = (form, hook) =>
  form.locator(`input[data-cy="${hook}"], [data-cy="${hook}"] input`)
const globalAnchor = (form) => switchInput(form, 'global-anchor-visit-switch')
// The form's sections of a scheduled visit, in order.
const sections = (m) => [
  m.StudyVisitForm.section_definition,
  m.StudyVisitForm.section_grouping,
  m.StudyVisitForm.section_timing,
  m.StudyVisitForm.section_naming,
  m.StudyVisitForm.visit_window,
  m.StudyVisitForm.visit_details + m._global.optional,
]
// The texts of the switches that say what kind of visit it is.
const switches = (m) => [
  m.StudyVisitForm.manually_defined_visit,
  m.StudyVisitForm.global_anchor_visit,
  m.StudyVisitForm.anchor_visit_in_group,
  m.StudyVisitForm.repeating_visit,
]
// The named fields of a new scheduled visit.
const addLabels = (m) => [
  m.StudyVisitForm.visit_type,
  m.StudyVisitForm.contact_mode,
  m.StudyVisitForm.visit_group + m._global.optional,
  m.StudyVisitForm.visit_suffix + m._global.optional,
  m.StudyVisitForm.time_reference,
  m.StudyVisitForm.time_value,
  m.StudyVisitForm.time_unit,
  m.StudyVisitForm.study_day_label,
  m.StudyVisitForm.study_week_label,
  m.StudyVisitForm.visit_name,
  m.StudyVisitForm.visit_short_name,
  m.StudyVisitForm.unique_visit_number,
  m.StudyVisitForm.visit_win_min,
  m.StudyVisitForm.visit_win_max,
  m.StudyVisitForm.visit_win_unit,
]

test('the study visit, duplicate, disease milestone and visit group forms read in Japanese and English and send what they sent before', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders; the English the forms
  // showed stays exactly as it was.
  for (const [section, key] of [
    ['StudyVisitForm', 'existing_visit_timing'],
    ['CollapsibleVisitGroupForm', 'visit_range'],
    ['CollapsibleVisitGroupForm', 'visit_list_separator'],
  ]) {
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      JA[section][key].match(/\{\w+\}/g),
      EN[section][key].match(/\{\w+\}/g),
      `${section}.${key}`
    )
  }
  assert.equal(
    fill(EN.StudyVisitForm.existing_visit_timing, {
      visit: 'Visit 1',
      timing: 'Day -14',
    }),
    'Visit 1 - Day -14'
  )
  assert.equal(
    fill(EN.CollapsibleVisitGroupForm.range_visits, {
      visits: fill(EN.CollapsibleVisitGroupForm.visit_range, {
        first: 'V1',
        last: 'V3',
      }),
    }),
    'Range (V1-V3)'
  )
  assert.equal(EN.CollapsibleVisitGroupForm.visit_list_separator, ', ')

  await t.test(
    'add a scheduled visit: steps, classes, the existing visits, messages and the request',
    async () => {
      // 2.12.0 adds a visit in one form under the time line (StudyVisitTimelineForm): its sections take the place
      // of the wizard's steps, and its switches the place of the visit classes.
      const o = await open('visitAdd')
      const { page, field, choose } = o
      const form = visitForm(page)
      await expect(form.locator('.section-title')).toHaveText(
        JA.StudyVisitForm.timing
      )
      const before = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        await expect(form.locator('.section-title')).toHaveText(
          m.StudyVisitForm.timing
        )
        await expect(form.locator('.subsection-title')).toHaveText(
          sections(m)
        )
        // The switches' row (the time reference below may show a term worded like a switch).
        const switchRow = form.locator('.flex-wrap').first()
        for (const text of switches(m))
          await expect(switchRow.getByText(text, { exact: true }), text).toBeVisible()
        for (const label of addLabels(m))
          await expect(field(label, form), label).toBeAttached()
        // The study has a global anchor visit already: the switch is off and cannot be turned on.
        await expect(globalAnchor(form)).toBeDisabled()
        await expect(globalAnchor(form)).not.toBeChecked()
        // The time reference and units as read: the global anchor term, and the units of the study's first visit.
        await expect(shown(field(m.StudyVisitForm.time_reference, form))).toHaveText(
          'Global anchor visit'
        )
        await expect(shown(field(m.StudyVisitForm.time_unit, form))).toHaveText('days')
        await expect(shown(field(m.StudyVisitForm.visit_win_unit, form))).toHaveText(
          'days'
        )
        for (const name of [m._global.close, m._global.show])
          await expect(button(form, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)

      // The details: words, the epochs as read, and a description typed and kept with the focus.
      await button(form, EN._global.show).click()
      const description = (m) => field(m.StudyVisitForm.visit_description, form)
      await expect(description(EN)).toBeVisible()
      await field(EN.StudyVisitForm.study_epoch, form)
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .click()
      const epochs = page.locator('.v-overlay--active .v-list-item')
      await expect(epochs).toHaveText(['Screening', 'Treatment <1>', 'Basic'])
      await epochs.filter({ hasText: exactly('Screening') }).click()
      await description(EN).fill('Screening <consent>')
      await description(EN).focus()
      const detailsBefore = await o.settled()
      for (const [language, m] of [['ja', JA], ...LANGUAGES]) {
        await o.setLanguage(language)
        for (const label of [
          m.StudyVisitForm.visit_start_rule,
          m.StudyVisitForm.visit_stop_rule,
          m.StudyVisitForm.epoch_allocation,
          m.StudyVisitForm.study_epoch,
          m.StudyVisitForm.visit_description,
        ])
          await expect(field(label, form), label).toBeVisible()
        for (const text of [
          m.StudyVisitForm.show_visit_in_protocol,
          m.StudyVisitForm.soa_milestone,
        ])
          await expect(form.getByText(text, { exact: true }), text).toBeVisible()
        await expect(shown(field(m.StudyVisitForm.study_epoch, form))).toHaveText(
          'Screening'
        )
        await expect(button(form, m._global.hide)).toBeVisible()
        // The bar that saves or discards the changes, in the language shown.
        for (const name of [m._global.save_changes, m._global.discard_changes])
          await expect(button(page, name)).toBeVisible()
        await expect(description(m)).toHaveValue('Screening <consent>')
        assert.equal(await o.focused(), 'Screening <consent>')
      }
      assert.equal((await o.reads()).length, detailsBefore)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(await o.notices(), [])

      // Save with the visit's type, contact mode and timing missing: each says so and nothing is sent.
      await button(page, EN._global.save_changes).click()
      const required = (m) => [
        field(m.StudyVisitForm.visit_type, form),
        field(m.StudyVisitForm.contact_mode, form),
        field(m.StudyVisitForm.time_value, form),
      ]
      for (const input of required(EN))
        await expect(input).toHaveAccessibleDescription(EN._errors.required)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the request as before (codes and values as read) and the notice in Japanese.
      await o.setLanguage('ja')
      await choose(field(JA.StudyVisitForm.visit_type, form), 'Screening & "check"')
      await choose(field(JA.StudyVisitForm.contact_mode, form), 'On Site <Visit>')
      await choose(field(JA.StudyVisitForm.time_reference, form), 'Baseline <B>')
      await choose(field(JA.StudyVisitForm.epoch_allocation, form), 'Current Visit')
      await field(JA.StudyVisitForm.time_value, form).fill('-14')
      await field(JA.StudyVisitForm.time_value, form).blur()
      await expect
        .poll(async () => (await o.reads()).includes('preview'))
        .toBe(true)
      await expect(field(JA.StudyVisitForm.visit_name, form)).toHaveValue(
        PREVIEW.visit_name
      )
      await button(page, JA._global.save_changes).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      const [added] = await o.writes()
      assert.equal(added.name, 'addStudyVisit')
      assert.equal(added.data.visit_class, 'SINGLE_VISIT')
      assert.equal(added.data.visit_subclass, 'SINGLE_VISIT')
      assert.equal(added.data.study_epoch_uid, 'StudyEpoch_PINE_1')
      assert.equal(added.data.visit_type.term_uid, 'C_PINE_VT_1')
      assert.equal(added.data.visit_contact_mode.term_uid, 'C_PINE_CM_1')
      assert.equal(added.data.time_reference.term_uid, 'C_PINE_TR_3')
      assert.equal(added.data.epoch_allocation.term_uid, 'C_PINE_EA_1')
      assert.equal(added.data.time_unit_uid, DAYS)
      assert.equal(String(added.data.time_value), '-14')
      assert.equal(added.data.description, 'Screening <consent>')
      assert.equal(added.data.timing_mode, 'STANDARD')
      // The server names and numbers a scheduled visit itself (2.12.0's epochs store leaves the names out).
      assert.equal(added.data.visit_name, undefined)
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.StudyVisitForm.add_success }])
      assert.deepEqual(await o.events(), ['close'])

      // A message shown follows a language change: the timing emptied in Japanese, then read in English.
      await field(JA.StudyVisitForm.time_value, form).fill('')
      await field(JA.StudyVisitForm.time_value, form).blur()
      await expect(
        field(JA.StudyVisitForm.time_value, form)
      ).toHaveAccessibleDescription(JA._errors.required)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          field(m.StudyVisitForm.time_value, form)
        ).toHaveAccessibleDescription(m._errors.required)
      }
      assert.equal((await o.writes()).length, 1)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'add a manually dated visit: timing modes, the source timing and its messages',
    async () => {
      // 2.12.0: a manually defined visit is a switch of the visit form, and its timing mode a choice under it.
      const o = await open('visitUntimed')
      const { page, field, choose } = o
      const form = visitForm(page)
      await form.locator('[data-cy="manually-defined-visit-switch"] input').check()
      const mode = (m) => field(m.StudyVisitForm.timing_mode, form)
      await choose(mode(JA), JA.StudyVisitForm.timing_untimed)
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(shown(mode(m))).toHaveText(m.StudyVisitForm.timing_untimed)
      }
      assert.equal((await o.reads()).length, before)
      // No global anchor yet: a manually dated visit does not need one, so no warning.
      await expect(form.locator('.v-alert')).toHaveText(
        EN.StudyVisitForm.untimed_help
      )
      const kind = (m) => field(m.StudyVisitForm.untimed_kind, form)
      await choose(kind(EN), EN.StudyVisitForm.untimed_kind_calendar_repeat)
      const interval = (m) => field(m.StudyVisitForm.untimed_interval_months, form)
      await interval(EN).fill('0')
      await interval(EN).blur()
      await expect(interval(EN)).toHaveAccessibleDescription(
        EN.StudyVisitForm.untimed_positive_integer
      )
      await interval(EN).focus()
      const stepBefore = await o.settled()
      for (const [language, m] of LANGUAGES.slice(1).concat([['ja', JA]])) {
        await o.setLanguage(language)
        await expect(
          form.getByText(m.StudyVisitForm.untimed_help, { exact: true })
        ).toBeVisible()
        await expect(field(m.StudyVisitForm.contact_mode, form)).toHaveAttribute(
          'placeholder',
          m.StudyVisitForm.untimed_contact_unspecified
        )
        await expect(shown(kind(m))).toHaveText(
          m.StudyVisitForm.untimed_kind_calendar_repeat
        )
        for (const label of [
          m.StudyVisitForm.untimed_anchor,
          m.StudyVisitForm.untimed_first_occurrence,
          m.StudyVisitForm.untimed_last_occurrence,
          m.StudyVisitForm.visit_number,
        ])
          await expect(field(label, form), label).toBeVisible()
        // The typed value and focus stay.
        await expect(interval(m)).toHaveValue('0')
        assert.equal(await o.focused(), '0')
      }
      assert.equal((await o.reads()).length, stepBefore)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(await o.notices(), [])
      // The source events offered are the study's visits as read.
      await field(JA.StudyVisitForm.untimed_anchor, form)
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-field ")][1]'
        )
        .click()
      await expect(page.locator('.v-overlay--active .v-list-item')).toHaveText(
        VISITS.map((v) => v.visit_name)
      )
      await page.keyboard.press('Escape')
      // The message shown is worded again in the new language.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(interval(m)).toHaveAccessibleDescription(
          m.StudyVisitForm.untimed_positive_integer
        )
      }
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'edit a visit: the title with the names as read, and a global anchor warning-free step',
    async () => {
      // 2.12.0 edits a visit in the same form, opened from its box on the time line with the visit as read; the
      // names as read stand in its naming fields (the old dialog title is gone).
      const o = await open('visitEdit')
      const { page, field } = o
      const form = visitForm(page)
      await expect(field(JA.StudyVisitForm.visit_name, form)).toHaveValue(
        VISIT_NAME
      )
      assert.equal(await form.locator('b').count(), 0)
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.section-title')).toHaveText(
          m.StudyVisitForm.timing
        )
        await expect(form.locator('.subsection-title')).toHaveText(
          sections(m)
        )
        await expect(field(m.StudyVisitForm.visit_name, form)).toHaveValue(
          VISIT_NAME
        )
        await expect(field(m.StudyVisitForm.visit_short_name, form)).toHaveValue(
          'V1'
        )
        await expect(shown(field(m.StudyVisitForm.visit_type, form))).toHaveText(
          'Screening & "check"'
        )
        await expect(shown(field(m.StudyVisitForm.contact_mode, form))).toHaveText(
          'On Site <Visit>'
        )
        await expect(
          shown(field(m.StudyVisitForm.time_reference, form))
        ).toHaveText('Baseline <B>')
        await expect(field(m.StudyVisitForm.time_value, form)).toHaveValue('-14')
        await expect(field(m.StudyVisitForm.study_day_label, form)).toHaveValue(
          'Day -14'
        )
        // A scheduled visit, not the global anchor: its switch is off and, with another anchor, locked; no warning
        // and nothing to save.
        await expect(
          form.locator('[data-cy="manually-defined-visit-switch"] input')
        ).not.toBeChecked()
        await expect(globalAnchor(form)).not.toBeChecked()
        await expect(globalAnchor(form)).toBeDisabled()
        await expect(form.locator('.v-alert')).toHaveCount(0)
        await expect(button(page, m._global.save_changes)).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'duplicate a visit: rows, messages, a refused copy with the reason as read and the close button',
    async () => {
      const o = await open('duplicate')
      const { page } = o
      const dialog = page.locator('.v-overlay--active [data-cy="form-body"]')
      const title = (m) =>
        fill(m.StudyVisitForm.duplicate_visit, {
          visit_name: VISIT_NAME,
          visit_short_name: 'V1',
          timing: -14,
          time_unit: 'days',
        })
      await expect(dialog.locator('.dialog-title')).toHaveText(title(JA))
      await expect(dialog.locator('.dialog-title b')).toHaveCount(0)
      await button(dialog, JA._global.add).click()
      const timings = (m) =>
        dialog.getByLabel(m.StudyVisitForm.time_value, { exact: true })
      await expect(timings(JA)).toHaveCount(2)
      // Save with no timing: both rows say so.
      await button(dialog, JA._global.save).click()
      for (const index of [0, 1])
        await expect(timings(JA).nth(index)).toHaveAccessibleDescription(
          JA._errors.required
        )
      await timings(JA).nth(0).fill('7')
      await timings(JA).nth(0).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(title(m))
        await expect(
          dialog.getByLabel(m.StudyVisitForm.time_unit_name, { exact: true })
        ).toHaveCount(2)
        await expect(dialog.getByText('days', { exact: true })).toHaveCount(2)
        await expect(button(dialog, m._global.remove)).toHaveCount(2)
        await expect(timings(m).nth(1)).toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(timings(m).nth(0)).toHaveValue('7')
        assert.equal(await o.focused(), '7')
        for (const name of [m._global.add, m._global.cancel, m._global.save])
          await expect(button(dialog, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])

      // The second copy is refused: its reason as read, a named status for each row, and Close.
      await timings(EN).nth(1).fill('99')
      await button(dialog, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      const [saved, refused] = await o.writes()
      assert.equal(saved.name, 'addStudyVisit')
      assert.equal(String(saved.data.time_value), '7')
      assert.equal(saved.data.time_unit_uid, DAYS)
      assert.equal(saved.data.visit_class, 'SINGLE_VISIT')
      assert.equal(String(refused.data.time_value), '99')
      const status = (name) => dialog.getByRole('img', { name, exact: true })
      const doneBefore = await o.settled()
      for (const [language, m] of LANGUAGES.slice(1).concat([['ja', JA]])) {
        await o.setLanguage(language)
        await expect(status(m.StudyVisitForm.duplicate_saved)).toBeVisible()
        await expect(
          status(fill(m.StudyVisitForm.duplicate_error, { message: REFUSAL }))
        ).toBeVisible()
        await expect(
          button(dialog, m.StudyVisitForm.duplicate_try_again)
        ).toBeVisible()
        await expect(button(dialog, m._global.close)).toBeVisible()
        await expect(button(dialog, m._global.save)).toHaveCount(0)
        await expect(button(dialog, m._global.add)).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, doneBefore)
      assert.equal((await o.writes()).length, 2)
      // Tried again with another timing: saved, and the dialog closes in Japanese as it says.
      await timings(JA).nth(1).fill('8')
      await button(dialog, JA.StudyVisitForm.duplicate_try_again).click()
      await expect.poll(async () => (await o.writes()).length).toBe(3)
      await expect(status(JA.StudyVisitForm.duplicate_saved)).toHaveCount(2)
      await button(dialog, JA._global.close).click()
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  await t.test(
    'disease milestone: add with its message and request, and edit with the values as read',
    async () => {
      const o = await open('milestoneAdd')
      const { page, choose } = o
      const dialog = page.locator('.v-overlay--active [data-cy="form-body"]')
      const type = (m) =>
        dialog.getByLabel(m.DiseaseMilestone.disease_milestone_type, {
          exact: true,
        })
      const repeat = (m) =>
        dialog.getByRole('checkbox', {
          name: m.DiseaseMilestone.repetition_indicator,
          exact: true,
        })
      await button(dialog, JA._global.save).click()
      await expect(type(JA)).toHaveAccessibleDescription(JA._errors.required)
      await repeat(JA).check()
      await repeat(JA).focus()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          m.DiseaseMilestoneForm.add_title
        )
        await expect(type(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(repeat(m)).toBeChecked()
        assert.equal(
          await page.evaluate(() => document.activeElement?.type),
          'checkbox'
        )
        for (const name of [m._global.cancel, m._global.save])
          await expect(button(dialog, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      await choose(type(EN), 'Disease <onset>')
      await button(dialog, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(1)
      assert.deepEqual(await o.writes(), [
        {
          name: 'createMilestone',
          data: {
            disease_milestone_type: 'C_PINE_DM_1',
            repetition_indicator: true,
            study_uid: STUDY_UID,
          },
        },
      ])
      assert.deepEqual(await o.notices(), [
        { msg: EN.DiseaseMilestoneForm.add_success },
      ])
      assert.deepEqual(await o.events(), ['close'])
      assert.deepEqual(o.errors, [])
      await page.close()

      const edit = await open('milestoneEdit')
      const editDialog = edit.page.locator(
        '.v-overlay--active [data-cy="form-body"]'
      )
      await expect(editDialog.getByText('Disease <onset>')).toBeVisible()
      const editBefore = await edit.settled()
      assert.ok((await edit.reads()).includes('milestone:' + MILESTONE.uid))
      for (const [language, m] of LANGUAGES) {
        await edit.setLanguage(language)
        await expect(editDialog.locator('.dialog-title')).toHaveText(
          m.DiseaseMilestoneForm.edit_title
        )
        await expect(
          editDialog.getByRole('checkbox', {
            name: m.DiseaseMilestone.repetition_indicator,
          })
        ).toBeChecked()
      }
      assert.equal((await edit.reads()).length, editBefore)
      await button(editDialog, EN._global.save).click()
      await expect.poll(async () => (await edit.writes()).length).toBe(1)
      const [update] = await edit.writes()
      assert.equal(update.name, 'updateMilestone:' + MILESTONE.uid)
      assert.equal(update.data.disease_milestone_type, 'C_PINE_DM_1')
      assert.deepEqual(await edit.notices(), [
        { msg: EN.DiseaseMilestoneForm.update_success },
      ])
      assert.deepEqual(edit.errors, [])
      await edit.page.close()
    }
  )

  await t.test(
    'group visits of the schedule: range or list, the template dialog the server asks for and the request',
    async () => {
      const o = await open('group')
      const { page, choose } = o
      const dialog = page
        .locator('.v-overlay--active [data-cy="form-body"]')
        .first()
      const names = SOA_VISITS.map((v) => v.text)
      const range = (m) =>
        fill(m.CollapsibleVisitGroupForm.range_visits, {
          visits: fill(m.CollapsibleVisitGroupForm.visit_range, {
            first: 'V1',
            last: 'V3',
          }),
        })
      const list = (m) =>
        fill(m.CollapsibleVisitGroupForm.list_visits, {
          visits: names.join(m.CollapsibleVisitGroupForm.visit_list_separator),
        })
      const group = (m) =>
        dialog.getByRole('radiogroup', {
          name: m.CollapsibleVisitGroupForm.format_question,
          exact: true,
        })
      await expect(radio(group(JA), range(JA))).toBeChecked()
      const before = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(dialog.locator('.dialog-title')).toHaveText(
          m.CollapsibleVisitGroupForm.format_title
        )
        await expect(dialog.locator('.label').first()).toHaveText(
          fill(m.CollapsibleVisitGroupForm.selected_visits, { number: 3 })
        )
        // The visits as read.
        for (const name of names)
          await expect(
            dialog.getByRole('checkbox', { name, exact: true })
          ).toBeDisabled()
        await expect(radio(group(m), range(m))).toBeChecked()
        await expect(radio(group(m), list(m))).not.toBeChecked()
        for (const text of [
          m.CollapsibleVisitGroupForm.format_question,
          m.CollapsibleVisitGroupForm.format_info,
          m.CollapsibleVisitGroupForm
            .collapsing_visits_with_different_footnotes,
        ])
          await expect(dialog.getByText(text, { exact: true })).toBeVisible()
      }
      assert.equal((await o.reads()).length, before)
      assert.deepEqual(await o.writes(), [])
      if (JA.CollapsibleVisitGroupForm.visit_list_separator === '、')
        assert.equal(list(JA), '列挙（V1、V2 <b>、V3）')

      // Listed and saved in Japanese: the server cannot group these visits without a template, so the template
      // dialog asks for one.
      await o.setLanguage('ja')
      await radio(group(JA), list(JA)).check()
      await button(dialog, JA._global.save).click()
      const template = page.locator(
        '.v-overlay--active [data-cy="form-body"]',
        {
          hasText: JA.CollapsibleVisitGroupForm.warning,
        }
      )
      await expect(template.locator('.dialog-title')).toHaveText(
        JA.CollapsibleVisitGroupForm.title
      )
      const choice = (m) =>
        template.getByLabel(m.CollapsibleVisitGroupForm.visit_template, {
          exact: true,
        })
      await button(template, JA._global.save).click()
      await expect(choice(JA)).toHaveAccessibleDescription(JA._errors.required)
      const templateBefore = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const shown = page.locator('.v-overlay--active [data-cy="form-body"]', {
          hasText: m.CollapsibleVisitGroupForm.warning,
        })
        await expect(shown.locator('.dialog-title')).toHaveText(
          m.CollapsibleVisitGroupForm.title
        )
        await expect(
          shown.getByLabel(m.CollapsibleVisitGroupForm.visit_template, {
            exact: true,
          })
        ).toHaveAccessibleDescription(m._errors.required)
      }
      assert.equal((await o.reads()).length, templateBefore)
      const englishTemplate = page.locator(
        '.v-overlay--active [data-cy="form-body"]',
        { hasText: EN.CollapsibleVisitGroupForm.warning }
      )
      await choose(
        englishTemplate.getByLabel(
          EN.CollapsibleVisitGroupForm.visit_template,
          {
            exact: true,
          }
        ),
        'V2 <b>'
      )
      await button(englishTemplate, EN._global.save).click()
      await expect.poll(async () => (await o.writes()).length).toBe(2)
      assert.deepEqual(await o.writes(), [
        {
          name: 'createGroup',
          data: {
            visits_to_assign: SOA_VISITS.map((v) => v.refs[0].uid),
            format: 'list',
            validate_only: false,
          },
        },
        {
          name: 'createGroup',
          data: {
            visits_to_assign: SOA_VISITS.map((v) => v.refs[0].uid),
            format: 'list',
            overwrite_visit_from_template: 'StudyVisit_PINE_2',
            validate_only: false,
          },
        },
      ])
      await expect.poll(() => o.events()).toContain('created')
      assert.deepEqual(o.errors, [])
      await page.close()

      // Visits that are not consecutive: the range is not offered, and says why.
      const apart = await open('groupApart')
      const apartDialog = apart.page
        .locator('.v-overlay--active [data-cy="form-body"]')
        .first()
      for (const [language, m] of LANGUAGES) {
        await apart.setLanguage(language)
        const rangeApart = fill(m.CollapsibleVisitGroupForm.range_visits, {
          visits: fill(m.CollapsibleVisitGroupForm.visit_range, {
            first: 'V1',
            last: 'V3',
          }),
        })
        await expect(
          radio(
            apartDialog.getByRole('radiogroup', {
              name: m.CollapsibleVisitGroupForm.format_question,
            }),
            rangeApart
          )
        ).toBeDisabled()
        await expect(
          apartDialog.getByRole('alert').filter({
            hasText:
              m.CollapsibleVisitGroupForm.range_selection_only_consecutive,
          })
        ).toBeVisible()
        await expect(
          apartDialog.getByText(
            fill(m.CollapsibleVisitGroupForm.list_visits, {
              visits: ['V1', 'V3'].join(
                m.CollapsibleVisitGroupForm.visit_list_separator
              ),
            }),
            { exact: true }
          )
        ).toBeVisible()
      }
      assert.deepEqual(apart.errors, [])
      await apart.page.close()
    }
  )
})

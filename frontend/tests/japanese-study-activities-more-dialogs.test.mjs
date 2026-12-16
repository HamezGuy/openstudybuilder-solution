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

// PLAN-42: the other dialogs of the Study Activities page: add SoA footnotes (from the standards, from another study
// or from scratch), edit an SoA footnote, unlink footnotes from an SoA item, update one study activity (to its new
// library version, or to an answered request), the complexity score details (also on the complexity burdens
// administration page) and the comments of a study activity. Each dialog is drawn in a host that opens and closes
// it the way the detailed SoA, the SoA footnotes table or the study activities list does. Rendered from the shipped
// English and Japanese catalogs with a synthetic PS-PINE-204 study and typed doubles of the APIs and stores the
// dialogs use. Every value read from the server is drawn as read and escaped once (the fixtures carry markup-like
// text). A language change rewords what is on screen from what was already read: no new read, nothing sent, and
// typed text, choices, focus, the current step, the open tab and open dialogs stay. The dialogs send what they sent
// before.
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
const STUDY = {
  uid: STUDY_UID,
  current_metadata: {
    identification_metadata: { study_id: STUDY_ID, study_acronym: 'PINE' },
  },
}
const OAK = {
  uid: 'Study_OAK_101',
  current_metadata: {
    identification_metadata: {
      study_id: 'OS-OAK-101',
      study_acronym: 'OAK <ac>',
    },
  },
}
// The footnote types codelist: the SoA footnote type is found by its name as read.
const FOOTNOTE_TYPES = [
  { term_uid: 'CTTerm_protocol', sponsor_preferred_name: 'Protocol Footnote' },
  { term_uid: 'CTTerm_soa', sponsor_preferred_name: 'SoA Footnote' },
]
const PARAMETER_TYPES = [
  { name: 'Activity', values: [{ name: 'HbA1c <a1c>' }, { name: 'Glucose' }] },
  { name: 'TextValue', values: [] },
]
const ACTIVITY_TERMS = [
  { uid: 'Activity_a1c', name: 'HbA1c <a1c>', type: 'Activity' },
  { uid: 'Activity_glucose', name: 'Glucose', type: 'Activity' },
]
// The SoA footnote pre-instances of the standards, as the pre-instances endpoint lists them.
const PRE_INSTANCES = [
  {
    uid: 'FootnotePreInstance_1',
    template_uid: 'FootnoteTemplate_1',
    sequence_id: 'F1',
    name: '<p>Fasting required for [HbA1c &lt;a1c&gt;]</p>',
    name_plain: 'Fasting required for HbA1c <a1c>',
    parameter_terms: [
      { position: 1, conjunction: '', terms: [ACTIVITY_TERMS[0]] },
    ],
    library: { name: 'Sponsor' },
    indications: [{ name: 'Diabetes <dm>' }],
    activity_groups: [{ name: 'Laboratory <grp>' }],
    activity_subgroups: null,
    activities: [{ name: 'HbA1c <a1c>' }],
  },
]
// The SoA footnotes of another study to copy from.
const OAK_FOOTNOTES = [
  {
    uid: 'StudySoAFootnote_101',
    study_uid: OAK.uid,
    footnote: {
      uid: 'Footnote_101',
      name: '<p>Visit window of 3 days &lt;win&gt;</p>',
      name_plain: 'Visit window of 3 days <win>',
    },
  },
]
// The SoA item the new footnote is linked to: the cell the detailed SoA hands to its footnotes menu, and the
// referenced item the menu sends for it (the server names it when it reads the footnote back).
const VISIT_REF = { uid: 'StudyVisit_1', type: 'StudyVisit' }
const VISIT_ITEM = {
  item_uid: 'StudyVisit_1',
  item_type: 'StudyVisit',
  item_name: 'StudyVisit',
  via_propagated_cell: false,
}
// The SoA footnote the footnotes table edits: linked to two SoA groups (one twice), an activity and its group, an
// epoch, a visit and a schedule cell.
const EDITED = {
  uid: 'StudySoAFootnote_1',
  footnote: {
    uid: 'Footnote_1',
    name: '<p>Fasting required for [HbA1c &lt;a1c&gt;]</p>',
    name_plain: 'Fasting required for HbA1c <a1c>',
    template_uid: 'FootnoteTemplate_1',
    template_name: '<p>Fasting required for [Activity]</p>',
    library_name: 'Sponsor',
  },
  template: null,
  referenced_items: [
    {
      item_uid: 'SoAGroup_1',
      item_name: 'Safety <sg1>',
      item_type: 'StudySoAGroup',
    },
    {
      item_uid: 'SoAGroup_2',
      item_name: 'Efficacy <sg2>',
      item_type: 'StudySoAGroup',
    },
    {
      item_uid: 'SoAGroup_3',
      item_name: 'Safety <sg1>',
      item_type: 'StudySoAGroup',
    },
    {
      item_uid: 'StudyActivity_1',
      item_name: 'HbA1c <a1c>',
      item_type: 'StudyActivity',
    },
    {
      item_uid: 'StudyActivityGroup_1',
      item_name: 'Laboratory <grp>',
      item_type: 'StudyActivityGroup',
    },
    {
      item_uid: 'StudyEpoch_1',
      item_name: 'Screening <ep>',
      item_type: 'StudyEpoch',
    },
    {
      item_uid: 'StudyVisit_1',
      item_name: 'Visit 1 <v1>',
      item_type: 'StudyVisit',
    },
    {
      item_uid: 'StudyActivitySchedule_1',
      item_name: 'HbA1c <a1c> at V1 <sch>',
      item_type: 'StudyActivitySchedule',
    },
  ],
}
// The SoA footnotes of the protocol layout as the cell panel reads them: a footnote with values linked to two
// schedule cells and a visit, and one still a template linked to the first schedule cell only.
const SCHEDULE_1 = {
  item_uid: 'StudyActivitySchedule_1',
  item_name: 'HbA1c <a1c> at V1 <sch>',
  item_type: 'StudyActivitySchedule',
}
const SCHEDULE_2 = {
  item_uid: 'StudyActivitySchedule_2',
  item_name: 'HbA1c <a1c> at V2 <sch>',
  item_type: 'StudyActivitySchedule',
}
const VISIT_1 = {
  item_uid: 'StudyVisit_1',
  item_name: 'Visit 1 <v1>',
  item_type: 'StudyVisit',
}
const LINKED = [
  {
    uid: 'StudySoAFootnote_1',
    footnote: {
      uid: 'Footnote_1',
      name: '<p>Fasting required for [HbA1c &lt;a1c&gt;]</p>',
      name_plain: 'Fasting required for HbA1c <a1c>',
    },
    template: null,
    referenced_items: [SCHEDULE_1, VISIT_1, SCHEDULE_2],
  },
  {
    uid: 'StudySoAFootnote_3',
    footnote: null,
    template: {
      uid: 'FootnoteTemplate_3',
      name: '<p>Bring the diary [TextValue] &lt;lock&gt;</p>',
      name_plain: 'Bring the diary [TextValue] <lock>',
    },
    referenced_items: [SCHEDULE_1],
  },
]
// Groupings of the library activities.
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
const BODY = {
  activity_group_uid: 'ActivityGroup_body',
  activity_group_name: 'Anthropometry <grp3>',
  activity_subgroup_uid: 'ActivitySubGroup_size',
  activity_subgroup_name: 'Body size <sub4>',
}
// A study activity whose library activity has a new version: a new name, and groupings that no longer include
// the study activity's group and subgroup.
const UPDATED = {
  study_activity_uid: 'StudyActivity_1',
  activity: {
    uid: 'Activity_hba1c',
    name: 'HbA1c <lab>',
    status: 'Final',
    library_name: 'Sponsor',
  },
  latest_activity: {
    uid: 'Activity_hba1c',
    name: 'HbA1c (blood) <lab2>',
    status: 'Final',
    activity_groupings: [LAB, HAEM, BODY],
  },
  study_activity_group: {
    activity_group_uid: 'ActivityGroup_vit',
    activity_group_name: 'Vital signs <grp2>',
  },
  study_activity_subgroup: {
    activity_subgroup_uid: 'ActivitySubGroup_bp',
    activity_subgroup_name: 'Blood pressure <sub2>',
  },
  keep_old_version: false,
}
// A study activity whose library activity was retired: only its status changed.
const RETIRED = {
  study_activity_uid: 'StudyActivity_2',
  activity: {
    uid: 'Activity_pulse',
    name: 'Pulse rate <vit>',
    status: 'Final',
    library_name: 'Sponsor',
  },
  latest_activity: {
    uid: 'Activity_pulse',
    name: 'Pulse rate <vit>',
    status: 'Retired',
    activity_groupings: [LAB],
  },
  study_activity_group: {
    activity_group_uid: 'ActivityGroup_lab',
    activity_group_name: 'Laboratory <grp>',
  },
  study_activity_subgroup: {
    activity_subgroup_uid: 'ActivitySubGroup_chem',
    activity_subgroup_name: 'Chemistry <sub>',
  },
  keep_old_version: false,
}
// A placeholder whose request was answered: the library activity that replaces it, in another subgroup.
const requested = (replacedBy) => ({
  study_activity_uid: 'StudyActivity_req',
  activity: {
    uid: 'Activity_req',
    name: 'Glucose request <req>',
    library_name: 'Requested',
    replaced_by_activity: replacedBy,
    activity_groupings: [LAB],
  },
  latest_activity: {
    uid: 'Activity_glucose',
    name: 'Glucose <glu>',
    activity_groupings: [HAEM],
  },
  keep_old_version: false,
})
// The complexity score of the study and its details as the complexity endpoints return them: visit types are codes
// the screen words, activity subgroups are names as read.
const SCORE = 7.25
const DETAILS = {
  visits: [
    { type: 'initial', count: 1, burden: 2.5 },
    { type: 'follow_up', count: 4, burden: 1.25 },
    { type: 'virtual', count: 2, burden: 0.5 },
  ],
  assessments: [{ type: 'Chemistry <sub>', count: 3, burden: 1.1 }],
}
const ACTIVITY_BURDENS = [
  {
    activity_subgroup_name: 'Haematology <sub3>',
    burden_id: 'B-LAB <b1>',
    site_burden: 1.5,
    patient_burden: 2,
  },
  {
    activity_subgroup_name: 'Chemistry <sub>',
    burden_id: 'B-LAB <b1>',
    site_burden: 1.5,
    patient_burden: 2,
  },
]
const BURDENS = [
  {
    burden_id: 'B-LAB <b1>',
    name: 'Lab draw <bd>',
    description: 'Venous blood draw <desc>',
    site_burden: 1.5,
    patient_burden: 2,
  },
]
// The comment threads of a study activity: one active thread by a colleague, edited, with a reply of the reader's,
// and one resolved thread of the reader's.
const ME = { oid: 'user-1', preferred_username: 'pine.dm' }
const THREADS = [
  {
    uid: 'Thread_1',
    author_id: 'user-2',
    author_display_name: 'Pine Reviewer <rv>',
    text: 'Please check the window <w1>',
    status: 'ACTIVE',
    created_at: '2026-11-20T10:00:00Z',
    modified_at: '2026-11-21T09:00:00Z',
    replies: [
      {
        uid: 'Reply_1',
        author_id: 'user-1',
        author_display_name: 'Pine DM <dm>',
        text: 'Checked <r1>',
        created_at: '2026-11-22T08:30:00Z',
        modified_at: null,
      },
    ],
  },
  {
    uid: 'Thread_2',
    author_id: 'user-1',
    author_display_name: 'Pine DM <dm>',
    text: 'Resolved question <w2>',
    status: 'RESOLVED',
    created_at: '2026-11-23T12:00:00Z',
    modified_at: null,
    replies: [],
  },
]
const COMMENTED = {
  study_activity_uid: 'StudyActivity_1',
  activity: { name: 'HbA1c <lab>' },
}
const TOPIC = `studies/${STUDY_UID}/study-activities/StudyActivity_1`
// Markup-like values of the fixtures: none of them may become an element.
const TAGS = [
  'a1c',
  'dm',
  'grp',
  'grp2',
  'grp3',
  'sub',
  'sub2',
  'sub3',
  'sub4',
  'win',
  'fst',
  'ac',
  'v1',
  'ep',
  'sg1',
  'sg2',
  'sch',
  'lab',
  'lab2',
  'vit',
  'req',
  'glu',
  'lock',
  'w1',
  'w2',
  'r1',
  'n1',
  'rv',
  'b1',
  'bd',
  'desc',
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
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/administration/complexity-burdens/:tab?', name: 'ComplexityBurdens', component: page },
    ] })
    window.fixture.router = router
    // The stores live before a dialog is drawn, as they do in the application.
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { STUDY_READ: 'Study.Read', STUDY_WRITE: 'Study.Write' }
    export const on = (name) => () => window.fixture.events.push(name)
    export async function mount(component, props = {}, path = '/') {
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
      await router.replace(path)
      app.mount('#app')
    }
  `
  // Each dialog in a host that opens and closes it as the detailed SoA, the SoA footnotes table or the study
  // activities list does: a closed dialog clears what it was opened with while it fades out.
  const host = (file, body) => `
    import { mount, on } from '/prelude.js'
    import { defineComponent, h, onMounted, ref } from 'vue'
    import { VDialog } from 'vuetify/components'
    import i18n from '@/plugins/i18n'
    import Form from '@/${file}.vue'
    const closed = () => window.fixture.events.push('close')
    ${body}
    await mount(Host)`
  // The detailed SoA's "Manage footnotes" menu for the protocol layout. For a new footnote the detailed SoA opens it
  // on the cell chosen in the table; otherwise the reader opens it from its button.
  const manage = (setup) =>
    host(
      'components/studies/ManageFootnotesButton',
      `const Host = defineComponent({ setup() {
      const menu = ref(null)
      ${setup}
      return () => h(Form, { ref: menu, layout: 'protocol', editable: true, onFootnotesChanged: on('changed') })
    } })`
    )
  const footnoteAdd = manage(
    `onMounted(() => menu.value.openNewFootnote([${JSON.stringify(VISIT_REF)}]))`
  )
  const footnoteEdit = manage('')
  // The detailed SoA's footnote panel of a schedule cell, opened from the cell and closed by its close button.
  const footnoteUnlink = host(
    'components/studies/ManageCellFootnotesPopover',
    `const Host = defineComponent({ setup() {
      const cell = ref(null)
      window.fixture.openFor = (uid) => { cell.value = [{ uid, type: 'StudyActivitySchedule' }] }
      const close = () => { closed(); cell.value = null }
      return () => cell.value ? h(Form, { cellRefs: cell.value, layout: 'protocol', onClose: close,
        onFootnotesChanged: on('changed') }) : null
    } })`
  )
  // The study activities list: the chosen study activity, set after the list is drawn and cleared on close.
  const update = (file, activity) =>
    host(
      `components/studies/${file}`,
      `const Host = defineComponent({ setup() {
        const open = ref(false)
        const activity = ref(null)
        onMounted(() => { activity.value = ${JSON.stringify(activity)}; open.value = true })
        const close = () => { closed(); activity.value = null; open.value = false }
        return () => h(Form, { open: open.value, activity: activity.value, onClose: close })
      } })`
    )
  // The detailed SoA's complexity score button.
  const complexity = host(
    'components/studies/StudyComplexityScoreDetails',
    `const Host = defineComponent({ setup() {
      const open = ref(true)
      const close = () => { closed(); open.value = false }
      return () => h(VDialog, { modelValue: open.value, 'onUpdate:modelValue': (v) => { open.value = v },
        maxWidth: '900px', maxHeight: '90vh', scrollable: true },
        () => open.value ? h(Form, { studyUid: '${STUDY_UID}', showClose: true, onClose: close }) : null)
    } })`
  )
  const complexityAdmin = `
    import { mount } from '/prelude.js'
    import View from '@/views/administration/ComplexityBurdens.vue'
    await mount(View, {}, '/administration/complexity-burdens')`
  // The study activities list: the activity whose comments are open stays while the dialog fades out.
  const comments = host(
    'components/tools/CommentThreadDialog',
    `const Host = defineComponent({ setup() {
      const open = ref(false)
      const selected = ref(null)
      const commentsActivity = ref(null)
      onMounted(() => {
        selected.value = ${JSON.stringify(COMMENTED)}
        commentsActivity.value = selected.value
        open.value = true
      })
      const close = () => { closed(); selected.value = null; open.value = false }
      return () => h(VDialog, { modelValue: open.value, 'onUpdate:modelValue': (v) => { open.value = v },
        maxWidth: '1000px' }, () => commentsActivity.value ? h(Form, {
          title: commentsActivity.value.activity.name,
          itemType: i18n.global.t('StudyActivityTable.study_activity'),
          topicPath: 'studies/${STUDY_UID}/study-activities/' + commentsActivity.value.study_activity_uid,
          onClose: close }) : null)
    } })`
  )
  // Page name: [module, flags]. refuse: the server refuses to unlink a footnote. hold: the complexity details
  // arrive only when the test releases them.
  const pages = {
    footnoteAdd: [footnoteAdd, {}],
    footnoteEdit: [footnoteEdit, { footnotes: 'edited' }],
    footnoteUnlink: [footnoteUnlink, { footnotes: 'linked' }],
    updateActivity: [update('UpdateActivityForm', UPDATED), {}],
    updateRetired: [update('UpdateActivityForm', RETIRED), {}],
    updateRequestAccepted: [
      update('UpdateActivityRequestForm', requested('Activity_glucose')),
      {},
    ],
    updateRequest: [update('UpdateActivityRequestForm', requested(null)), {}],
    complexity: [complexity, { hold: true }],
    complexityAdmin: [complexityAdmin, {}],
    comments: [comments, {}],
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
      let release
      const held = new Promise((resolve) => { release = resolve })
      window.fixture.release = () => release()
      const api = {
        getSelectableStudies: (params) => read('selectableStudies:' + Object.keys(params).join(','),
          [${JSON.stringify(OAK)}, ${JSON.stringify(STUDY)}]),
        getAllStudyFootnotes: (params) => read('allStudyFootnotes:' + params.filters.study_uid.v[0],
          { items: ${JSON.stringify(OAK_FOOTNOTES)}, total: 1 }),
        batchCreateStudyFootnotes: (uid, data) => write('batchCreateStudyFootnotes', data, []),
        getStudyFootnote: (uid, footnote) => read('footnote:' + footnote, ${JSON.stringify(EDITED)}),
        // The cell panel links and unlinks one footnote at a time; the server refuses to change the template.
        updateStudyFootnote: (uid, footnote, data) => {
          if (footnote === 'StudySoAFootnote_3') {
            window.fixture.writes.push(copy({ name: 'updateStudyFootnote:' + footnote, data }))
            return Promise.reject(new Error('The footnote is locked <lock>'))
          }
          const stored = window.fixture.footnotes.find((f) => f.uid === footnote)
          stored.referenced_items = copy(data.referenced_items)
          return write('updateStudyFootnote:' + footnote, data, stored)
        },
        updateToLatestActivityVersion: (uid, id, data) => write('updateToLatestActivityVersion:' + id, data, {}),
        updateToApprovedActivity: (uid, id) => write('updateToApprovedActivity:' + id, null, {}),
        updateStudyActivity: (uid, id, data) => write('updateStudyActivity:' + id, data, {}),
        getComplexityScoreDetails: async (uid) => {
          if (flags().hold) await held
          return read('complexityDetails:' + uid, ${JSON.stringify(DETAILS)})
        },
        getComplexityScore: (uid) => read('complexity:' + uid, ${SCORE}),
        getAllList: () => read('allStudies', [${JSON.stringify(STUDY)}, ${JSON.stringify(OAK)}]),
      }
      // A call this check did not expect is recorded, so the test sees it.
      export default new Proxy(api, { get: (target, name) => target[name] ??
        ((...args) => read('unexpected:' + String(name), {})) })`,
    '@/api/footnoteTemplates': `${io}
      export default {
        get: () => read('footnoteTemplates', { items: [], total: 0 }),
        create: (data) => write('createFootnoteTemplate', data, { uid: 'FootnoteTemplate_new', name: data.name,
          name_plain: 'Fasting required <fst>', status: 'Draft', library: { name: 'User Defined' } }),
        approve: (uid) => write('approveFootnoteTemplate:' + uid),
        getParameters: (uid) => read('footnoteTemplateParameters:' + uid, []),
      }`,
    '@/api/templatePreInstances': `${io}
      const items = { footnote: ${JSON.stringify(PRE_INSTANCES)} }
      export default (type) => ({
        get: () => read(type + 'PreInstances', { items: items[type], total: items[type].length }),
        getParameters: (uid) => read(type + 'TemplateParameters:' + uid, []),
      })`,
    '@/api/templateParameterTypes': `${io}
      export default {
        getTypes: () => read('parameterTypes', ${JSON.stringify(PARAMETER_TYPES)}),
        getTerms: (name) => read('parameterTerms:' + name, name === 'Activity' ? ${JSON.stringify(ACTIVITY_TERMS)} : []),
      }`,
    '@/api/controlledTerminology/terms': `${io}
      export default { getTermsByCodelist: (name) => read('terms:' + name, { items: ${JSON.stringify(FOOTNOTE_TYPES)} }) }`,
    '@/api/libraryObjects': `${io}
      export default (path) => ({
        getObjectParameters: (uid) => read('objectParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
        getObject: (uid) => read('object:' + path + ':' + uid, { parameter_terms: [
          { position: 1, conjunction: '', terms: [${JSON.stringify(ACTIVITY_TERMS[0])}] }] }),
      })`,
    // As src/api/footnotes.js, over the library objects double.
    '@/api/footnotes': `import api from '@/api/libraryObjects'
      export default api('/footnotes')`,
    '@/api/templates': `${io}
      export default (path) => ({
        getParameters: (uid) => read('templateParameters:' + path + ':' + uid,
          [{ name: 'Activity', terms: ${JSON.stringify(ACTIVITY_TERMS)} }]),
        create: (data) => write('createTemplate:' + path, data,
          { uid: 'Template_new', name: data.name, name_plain: data.name, status: 'Final' }),
        approve: (uid) => write('approveTemplate:' + uid),
      })`,
    '@/api/concepts': `${io}
      export default { create: (data, source) => write('createConcept:' + source, data,
        { uid: 'TextValue_new', name: data.name ?? data.value }) }`,
    '@/api/comments': `${io}
      const threads = ${JSON.stringify(THREADS)}
      export default {
        getThreads: (topic) => read('threads:' + topic, threads).then((resp) => resp.data),
        createThread: (data) => write('createThread', data, {}),
        editThread: (thread, data) => write('editThread:' + thread, data, {}),
        createReply: (thread, text, status = null) =>
          write('createReply:' + thread, { text, thread_status: status }, {}),
        editReply: (thread, reply, data) => write('editReply:' + thread + ':' + reply, data, {}),
        deleteThread: (thread) => write('deleteThread:' + thread, null, {}),
        deleteReply: (thread, reply) => write('deleteReply:' + thread + ':' + reply, null, {}),
      }`,
    '@/api/admin': `${io}
      export default {
        getComplexityActivityBurdens: () => read('activityBurdens', ${JSON.stringify(ACTIVITY_BURDENS)}),
        getComplexityBurdens: () => read('burdens', ${JSON.stringify(BURDENS)}),
      }`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ rowsPerPage: 10, drawer: false, sidebarAutoMinimize: false,
        screenNavigation: null, addBreadcrumbsLevel() {} })
      export const useAppStore = () => store`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => false })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
    '@/stores/auth': `export const useAuthStore = () => ({ userInfo: ${JSON.stringify(ME)} })`,
    // The selected study as the general store keeps it.
    '@/stores/studies-general': `
      import { reactive } from 'vue'
      let store
      export const useStudiesGeneralStore = () => (store ??= reactive({
        selectedStudy: ${JSON.stringify(STUDY)},
        selectedStudyVersion: null,
        studyId: '${STUDY_ID}',
      }))`,
    // The SoA footnotes store: the study's footnotes of a layout as read (the page's flags pick them), and what the
    // forms ask it to save, recorded as sent.
    '@/stores/studies-footnotes': `${io}
      import { reactive } from 'vue'
      const lists = { edited: [${JSON.stringify(EDITED)}], linked: ${JSON.stringify(LINKED)} }
      let store
      export const useFootnotesStore = () => (store ??= reactive({
        studyFootnotes: [],
        total: 0,
        fetchStudyFootnotes: (params) => {
          window.fixture.footnotes ??= copy(lists[flags().footnotes] ?? [])
          return read('studyFootnotes:' + params.studyUid + ':' + params.layout, window.fixture.footnotes)
            .then((resp) => { store.studyFootnotes = resp.data })
        },
        deleteStudyFootnote: (uid, footnote) => write('deleteStudyFootnote:' + footnote),
        addStudyFootnoteFromTemplate: (args) => write('addStudyFootnoteFromTemplate', args),
        selectFromStudyFootnote: (args) => write('selectFromStudyFootnote', args),
        updateStudyFootnote: (args) => write('updateStudyFootnote', args),
      }))`,
  }
  const cacheDir = await mkdtemp(
    join(tmpdir(), 'osb-study-activities-more-dialogs-test-')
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
        '@formkit/drag-and-drop/vue',
        '@vueup/vue-quill',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'study-activities-more-dialogs-fixture',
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
        name: 'study-activities-more-dialogs-pages',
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
      route: () =>
        page.evaluate(() => window.fixture.router.currentRoute.value.fullPath),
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
// The cells of one column of a table, found by its title, as the reader sees them.
const column = (table, title) =>
  table.evaluate((root, wanted) => {
    const titles = [...root.querySelectorAll('thead th')].map((th) =>
      th.innerText.trim()
    )
    const index = titles.indexOf(wanted)
    if (index < 0) return null
    return [...root.querySelectorAll('tbody > tr')]
      .filter((tr) => tr.offsetParent !== null && tr.cells.length > index)
      .map((tr) => tr.cells[index].innerText.replace(/\s+/g, ' ').trim())
  }, title)
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
// Opens a select by its field and picks a choice by its text as read.
async function choose(page, input, text) {
  await fieldOf(input).click()
  await page
    .locator('.v-overlay--active .v-list-item')
    .filter({ hasText: exactly(text) })
    .first()
    .click()
}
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
// The texts of the chips of a dialog, old values (struck through) and new ones, as read.
const chips = (scope) =>
  scope
    .locator('.v-chip')
    .evaluateAll((elements) =>
      elements.map((element) => [
        element.innerText.trim(),
        element.classList.contains('crossed-out'),
      ])
    )

test('the other Study Activities page dialogs read in Japanese and English', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key, placeholders] of [
    ['Comments', 'filter_count_ALL', ['{count}']],
    ['Comments', 'filter_count_MINE', ['{count}']],
    ['Comments', 'filter_count_ACTIVE', ['{count}']],
    ['Comments', 'filter_count_RESOLVED', ['{count}']],
    ['Comments', 'edited', []],
    ['ComplexityScore', 'complexity_score_value', ['{score}']],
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
  // The English reads as the screens joined it before: a filter's label with its count in brackets, the edited
  // mark, and the score after its label and a colon.
  for (const filter of ['ALL', 'MINE', 'ACTIVE', 'RESOLVED'])
    assert.equal(
      fill(EN.Comments[`filter_count_${filter}`], { count: 3 }),
      `${EN.Comments[`filter_by_${filter}`]} (3)`
    )
  assert.equal(EN.Comments.edited, '(edited)')
  assert.equal(
    fill(EN.ComplexityScore.complexity_score_value, { score: '7.25' }),
    `${EN.ComplexityScore.complexity_score}: 7.25`
  )
  // Lists of values as read use the catalog's existing separator row (", " in English, as before).
  assert.equal(EN.StudyMetadataSummary.value_separator, ', ')
  assert.equal(JA.StudyMetadataSummary.value_separator, '、')

  // The open "Manage footnotes" menu of the detailed SoA, its footnote rows, and the SoA footnote cell panel.
  const menuOf = (page) =>
    page
      .locator('.v-menu > .v-overlay__content')
      .filter({ has: page.locator('.dialog-title') })
  const createOptions = [
    'select_from_standards',
    'select_from_studies',
    'create_from_scratch',
  ]
  const cellPanel = (page) => page.locator('.manage-cell-footnotes-popover')
  // A way to add a new footnote: a list item made a button, found by its whole text.
  const option = (menu, text) =>
    menu.locator('.create-footnote-option').filter({ hasText: exactly(text) })

  // OpenStudyBuilder 2.12.0 replaced the SoA footnote wizard, its edit dialog and its unlink dialog by the detailed
  // SoA's "Manage footnotes" menu (add from the library, from another study or from scratch, and edit) and the
  // footnote panel of a cell (unlink). These checks open them the way the detailed SoA does.
  const openNewFootnote = async (o, m) => {
    const menu = menuOf(o.page)
    await expect(menu.locator('.dialog-title')).toHaveText(
      exactly(m.ProtocolFlowchart.manage_footnotes)
    )
    for (const key of createOptions)
      await expect(option(menu, m.ProtocolFlowchart[key])).toBeVisible()
    return menu
  }

  await t.test(
    'add SoA footnotes from the standards: the menu, the choices, the switch, values as read and the named buttons follow a language change; the request is as before',
    async () => {
      const o = await open('footnoteAdd')
      const { page } = o
      const menu = await openNewFootnote(o, JA)
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'studyFootnotes:Study_PINE_204:protocol',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.ProtocolFlowchart
        await expect(menu.locator('.dialog-title')).toHaveText(
          exactly(f.manage_footnotes)
        )
        await expect(button(menu, m._global.close)).toBeVisible()
        await expect(
          menu.getByText(f.new_footnote_cells_hint, { exact: true })
        ).toBeVisible()
        await expect(
          menu.getByText(fill(f.new_footnote_cells_selected, { count: 1 }), {
            exact: true,
          })
        ).toBeVisible()
        await expect(
          menu.getByText(f.new_footnote, { exact: true })
        ).toBeVisible()
        for (const key of createOptions)
          await expect(option(menu, f[key])).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)

      // The footnotes of the standards as read, chosen from the list.
      await option(menu, EN.ProtocolFlowchart.select_from_standards).click()
      const list = menu.locator('[data-cy="footnote-standards-list"]')
      const template = list.locator('.v-list-item')
      await expect(template).toHaveText([
        exactly('Fasting required for HbA1c <a1c>'),
      ])
      assert.deepEqual((await o.reads()).slice(count), [
        'terms:footnoteTypes',
        'footnotePreInstances',
      ])
      await template.click()
      const chosenTemplate = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.ProtocolFlowchart
        await expect(
          menu.getByText(f.select_from_standards, { exact: true })
        ).toBeVisible()
        await expect(
          menu.getByLabel(m.StudyFootnoteForm.show_pre_instances, {
            exact: true,
          })
        ).toBeChecked()
        await expect(template.getByRole('checkbox')).toBeChecked()
        await expect(
          template.getByText(f.standard_footnote_added, { exact: true })
        ).toHaveCount(0)
        for (const name of [
          m._global.cancel,
          fill(f.add_selected_footnotes, { count: 1 }),
        ])
          await expect(button(menu, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, chosenTemplate)
      assert.deepEqual(await o.writes(), [])

      // Saved in Japanese: the chosen pre-instance with its values as read, linked to the chosen SoA item.
      await o.setLanguage('ja')
      await button(
        menu,
        fill(JA.ProtocolFlowchart.add_selected_footnotes, { count: 1 })
      ).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'batchCreateStudyFootnotes',
            data: [
              {
                footnote_data: {
                  footnote_template_uid: 'FootnoteTemplate_1',
                  parameter_terms: PRE_INSTANCES[0].parameter_terms,
                  library_name: 'Sponsor',
                },
                referenced_items: [VISIT_ITEM],
                layout: 'protocol',
              },
            ],
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyFootnoteForm.footnote_added])
      await expect.poll(() => o.events()).toEqual(['changed'])
      await expect(
        button(menu, JA.ProtocolFlowchart.create_footnote)
      ).toBeVisible()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'add SoA footnotes from another study: the study choice, its required message, the copied footnotes and the named buttons follow a language change; the request is as before',
    async () => {
      const o = await open('footnoteAdd')
      const { page } = o
      const menu = await openNewFootnote(o, JA)
      await option(menu, JA.ProtocolFlowchart.select_from_studies).click()
      const study = (m, scope = menu) =>
        combobox(scope, m.StudyQuickSelectForm.study_id_or_acronym)
      await expect(study(JA)).toBeEnabled()
      await expect(
        menu.getByText(JA.ProtocolFlowchart.select_study_for_footnotes, {
          exact: true,
        })
      ).toBeVisible()
      // A study chosen and cleared again: the required message (whether it follows the language is checked last).
      const clearStudy = async (scope) => {
        await choose(scope.page(), study(JA, scope), 'OS-OAK-101 (OAK <ac>)')
        await expect(
          scope.locator('[data-cy="footnote-studies-list"] .v-list-item')
        ).toHaveCount(1)
        await fieldOf(study(JA, scope)).locator('.v-field__clearable').click()
        await study(JA, scope).blur()
        await expect(study(JA, scope)).toHaveAccessibleDescription(
          JA._errors.required
        )
      }
      await clearStudy(menu)
      const footnotes = menu.locator('[data-cy="footnote-studies-list"]')
      const refused = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.ProtocolFlowchart
        await expect(
          menu.getByText(f.select_from_studies, { exact: true })
        ).toBeVisible()
        await expect(
          menu.getByText(f.select_study_for_footnotes, { exact: true })
        ).toBeVisible()
        await expect(button(menu, m._global.add)).toBeDisabled()
      }
      assert.equal((await o.reads()).length, refused)
      // Another study, as read (this study is not offered), and its footnote as read.
      await choose(page, study(EN), 'OS-OAK-101 (OAK <ac>)')
      const footnote = footnotes.locator('.v-list-item')
      await expect(footnote).toHaveText([
        exactly('Visit window of 3 days <win>'),
      ])
      assert.deepEqual(
        (await o.reads()).filter((read) =>
          read.startsWith('allStudyFootnotes')
        ),
        ['allStudyFootnotes:Study_OAK_101', 'allStudyFootnotes:Study_OAK_101']
      )
      await footnote.click()
      const copied = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.ProtocolFlowchart
        assert.equal(await chosen(study(m)), 'OS-OAK-101 (OAK <ac>)')
        await expect(study(m)).not.toHaveAccessibleDescription(
          m._errors.required
        )
        await expect(footnote.getByRole('checkbox')).toBeChecked()
        await expect(
          menu.getByText(m._global.select_all, { exact: true })
        ).toBeVisible()
        for (const name of [
          m._global.cancel,
          fill(f.add_selected_footnotes, { count: 1 }),
        ])
          await expect(button(menu, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, copied)
      assert.deepEqual(await o.writes(), [])

      await button(
        menu,
        fill(EN.ProtocolFlowchart.add_selected_footnotes, { count: 1 })
      ).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'selectFromStudyFootnote',
            data: {
              studyUid: STUDY_UID,
              footnoteUid: 'Footnote_101',
              referencedItems: [VISIT_ITEM],
              layout: 'protocol',
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([EN.StudyFootnoteForm.footnote_added])
      await expect.poll(() => o.events()).toEqual(['changed'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // The required message of a cleared study follows a language change.
      const p = await open('footnoteAdd')
      const again = await openNewFootnote(p, JA)
      await option(again, JA.ProtocolFlowchart.select_from_studies).click()
      await expect(study(JA, again)).toBeEnabled()
      await clearStudy(again)
      const cleared = await p.settled()
      for (const [language, m] of LANGUAGES) {
        await p.setLanguage(language)
        await expect(study(m, again)).toHaveAccessibleDescription(
          m._errors.required
        )
      }
      assert.equal((await p.reads()).length, cleared)
      assert.deepEqual(p.errors, [])
    }
  )

  await t.test(
    'add an SoA footnote from scratch: the named template editor and its add button follow a language change while typed text stays; the requests are as before',
    async () => {
      const o = await open('footnoteAdd')
      const { page } = o
      const menu = await openNewFootnote(o, JA)
      await option(menu, JA.ProtocolFlowchart.create_from_scratch).click()
      const editor = (m) =>
        textbox(menu, m.ProtocolFlowchart.footnote_text_placeholder)
      await expect(editor(JA)).toBeVisible()
      // Nothing written yet: the footnote cannot be added.
      const empty = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          menu.getByText(m.ProtocolFlowchart.create_from_scratch, {
            exact: true,
          })
        ).toBeVisible()
        await expect(editor(m)).toBeVisible()
        await expect(button(menu, m._global.add)).toBeDisabled()
        await expect(button(menu, m._global.cancel)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, empty)
      // Typed text stays through a language change; once it reaches the field (the editor passes it on after a
      // short pause), the footnote can be added.
      await editor(EN).click()
      await page.keyboard.type('Fasting required <fst>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(editor(m)).toHaveText('Fasting required <fst>')
        await expect(button(menu, m._global.add)).toBeEnabled()
      }
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(menu, JA._global.add).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([
          'createFootnoteTemplate',
          'approveFootnoteTemplate:FootnoteTemplate_new',
          'addStudyFootnoteFromTemplate',
        ])
      const created = (await o.writes())[0].data
      assert.deepEqual(Object.keys(created).sort(), [
        'library_name',
        'name',
        'type_uid',
      ])
      assert.match(created.name, /^<p>Fasting required &lt;fst&gt;\s*<\/p>$/)
      assert.equal(created.library_name, 'User Defined')
      assert.equal(created.type_uid, 'CTTerm_soa')
      const added = (await o.writes()).at(-1).data
      assert.equal(added.studyUid, STUDY_UID)
      assert.equal(added.form.footnote_template.uid, 'FootnoteTemplate_new')
      assert.deepEqual(added.parameters, [])
      assert.deepEqual(added.referencedItems, [VISIT_ITEM])
      assert.equal(added.layout, 'protocol')
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyFootnoteForm.footnote_added])
      await expect.poll(() => o.events()).toEqual(['changed'])
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'edit an SoA footnote: the footnote, its linked SoA items as read, the template and its value follow a language change; the request is as before',
    async () => {
      const o = await open('footnoteEdit')
      const { page } = o
      await button(page, JA.ProtocolFlowchart.manage_footnotes).click()
      const menu = menuOf(page)
      const row = menu.locator('.footnote-row')
      await expect(row.locator('.footnote-name')).toHaveText(
        exactly('Fasting required for HbA1c <a1c>')
      )
      await row.locator('.footnote-title').click()
      const linked = (m) => [
        'Safety <sg1>',
        'Efficacy <sg2>',
        'Safety <sg1>',
        'HbA1c <a1c>',
        'Laboratory <grp>',
        'Screening <ep>',
        'Visit 1 <v1>',
        fill(m.ProtocolFlowchart.schedule_label, {
          name: 'HbA1c <a1c> at V1 <sch>',
        }),
      ]
      await expect(row.locator('.v-chip')).toHaveText(linked(JA).map(exactly))
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'studyFootnotes:Study_PINE_204:protocol',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const f = m.ProtocolFlowchart
        await expect(menu.locator('.dialog-title')).toHaveText(
          exactly(f.manage_footnotes)
        )
        await expect(button(menu, f.create_footnote)).toBeVisible()
        await expect(row.locator('.v-chip')).toHaveText(linked(m).map(exactly))
        for (const action of [
          'link_footnote',
          'edit_footnote',
          'remove_footnote',
        ])
          await expect(
            row.getByText(f[action], { exact: true }),
            action
          ).toHaveCount(1)
      }
      assert.equal((await o.reads()).length, count)

      // The footnote's template and its value as read.
      await row.locator('.footnote-edit-panel').click()
      const editor = (m) =>
        textbox(menu, m.ProtocolFlowchart.footnote_text_placeholder)
      await expect(editor(EN)).toHaveText('Fasting required for [Activity]')
      const parameter = combobox(menu, 'Activity')
      await expect(fieldOf(parameter)).toContainText('HbA1c a1c')
      const loaded = await o.settled()
      assert.deepEqual((await o.reads()).slice(count).sort(), [
        'footnote:StudySoAFootnote_1',
        'object:/footnotes:Footnote_1',
        'parameterTerms:Activity',
        'parameterTypes',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          menu.getByText(m.ProtocolFlowchart.edit_footnote, { exact: true })
        ).toBeVisible()
        await expect(editor(m)).toHaveText('Fasting required for [Activity]')
        await expect(fieldOf(parameter)).toContainText('HbA1c a1c')
        // Nothing changed yet: nothing to save.
        await expect(button(menu, m._global.save)).toBeDisabled()
        await expect(button(menu, m._global.cancel)).toBeEnabled()
      }
      assert.equal((await o.reads()).length, loaded)
      assert.deepEqual(await o.writes(), [])

      // Another value, chosen and saved in Japanese: the template as read and the chosen value.
      await o.setLanguage('ja')
      // The parameter takes several values: the one as read is cleared, then the other one is chosen.
      await choose(page, parameter, 'HbA1c a1c')
      await page
        .locator('.v-overlay--active .v-list-item')
        .filter({ hasText: exactly('Glucose') })
        .click()
      await page.keyboard.press('Escape')
      await expect(fieldOf(parameter)).toContainText('Glucose')
      await expect(fieldOf(parameter)).not.toContainText('HbA1c a1c')
      await button(menu, JA._global.save).click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual(['updateStudyFootnote'])
      const sent = (await o.writes())[0].data
      assert.equal(sent.studyUid, STUDY_UID)
      assert.equal(sent.studyFootnoteUid, 'StudySoAFootnote_1')
      assert.deepEqual(sent.template, {
        uid: 'FootnoteTemplate_1',
        name: '<p>Fasting required for [Activity]</p>',
      })
      assert.deepEqual(sent.library, { name: 'User Defined' })
      assert.deepEqual(
        sent.form.parameters[0].selectedValues.map((value) => value.uid),
        ['Activity_glucose']
      )
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyFootnoteEditForm.update_success])
      await expect.poll(() => o.events()).toEqual(['changed'])
      await expect(
        button(menu, JA.ProtocolFlowchart.create_footnote)
      ).toBeVisible()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'unlink footnotes from an SoA item: the footnotes as read and the named controls follow a language change; the requests are as before, a refused one keeps its footnote, and the next item shows only its own footnotes',
    {
      todo: 'known product defect (2.12.0 ManageCellFootnotesPopover): an unlink the server refuses still hides the footnote chip, because the v-chip closes itself',
    },
    async () => {
      const o = await open('footnoteUnlink')
      const { page } = o
      await page.evaluate(() =>
        window.fixture.openFor('StudyActivitySchedule_1')
      )
      const panel = cellPanel(page)
      const names = panel.locator('[data-cy="footnote-chip"] .chip-name')
      await expect(names).toHaveText([
        exactly('Fasting required for HbA1c <a1c>'),
        exactly('Bring the diary [TextValue] <lock>'),
      ])
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'studyFootnotes:Study_PINE_204:protocol',
      ])
      const add = (m) => combobox(panel, m.ProtocolFlowchart.footnote_add)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          panel.getByText(m.ProtocolFlowchart.manage_footnotes, { exact: true })
        ).toBeVisible()
        await expect(add(m)).toBeVisible()
        await expect(names).toHaveText([
          exactly('Fasting required for HbA1c <a1c>'),
          exactly('Bring the diary [TextValue] <lock>'),
        ])
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // Unlinked in Japanese: each footnote keeps its other SoA items.
      await o.setLanguage('ja')
      const chip = (name) =>
        panel.locator('[data-cy="footnote-chip"]').filter({ hasText: name })
      await chip('Fasting required for HbA1c <a1c>')
        .locator('.v-chip__close')
        .click()
      await expect(names).toHaveText([
        exactly('Bring the diary [TextValue] <lock>'),
      ])
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'updateStudyFootnote:StudySoAFootnote_1',
            data: { referenced_items: [VISIT_1, SCHEDULE_2] },
          },
        ])
      await expect.poll(() => o.events()).toEqual(['changed'])
      await panel.locator('[data-cy="close-footnotes-button"]').click()
      await expect.poll(() => o.events()).toEqual(['changed', 'close'])
      await expect(panel).toBeHidden()

      // Another SoA item: its own footnote as read; the other one is offered to add.
      await page.evaluate(() =>
        window.fixture.openFor('StudyActivitySchedule_2')
      )
      await expect(names).toHaveText([
        exactly('Fasting required for HbA1c <a1c>'),
      ])
      await fieldOf(add(JA)).click()
      await expect(menuItems(page)).toHaveText([
        exactly(JA.ProtocolFlowchart.create_new_footnote),
        exactly('Bring the diary TextValue <lock>'),
      ])
      await page.keyboard.press('Escape')
      await panel.locator('[data-cy="close-footnotes-button"]').click()
      await expect.poll(() => o.events()).toEqual(['changed', 'close', 'close'])

      // Back on the first SoA item, an unlink the server refuses keeps the footnote on the cell; the server's
      // reason is shown by the application's request handler, not by the panel.
      await page.evaluate(() =>
        window.fixture.openFor('StudyActivitySchedule_1')
      )
      await expect(names).toHaveText([
        exactly('Bring the diary [TextValue] <lock>'),
      ])
      await chip('Bring the diary [TextValue] <lock>')
        .locator('.v-chip__close')
        .click()
      await expect
        .poll(async () => (await o.writes()).map((w) => w.name))
        .toEqual([
          'updateStudyFootnote:StudySoAFootnote_1',
          'updateStudyFootnote:StudySoAFootnote_3',
        ])
      assert.deepEqual((await o.writes())[1].data, { referenced_items: [] })
      await page.waitForTimeout(500)
      await expect(names).toHaveText([
        exactly('Bring the diary [TextValue] <lock>'),
      ])
      assert.deepEqual(await o.events(), ['changed', 'close', 'close'])
      assert.deepEqual(await o.notices(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'update a study activity to its new library version: the changes as read, the named group and subgroup choices and their required messages follow a language change; the requests are as before and nothing fails while it closes',
    async () => {
      const o = await open('updateActivity')
      const { page } = o
      const update = dialog(page)
      await expect(update.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyActivityUpdateForms.update_to_activity)
      )
      const group = (m) =>
        combobox(update, m.StudyActivityUpdateForms.activity_group)
      const subgroup = (m) =>
        combobox(update, m.StudyActivityUpdateForms.activity_subgroup)
      // Accepted without a group: both choices are required.
      await button(update, JA.StudyActivityUpdateForms.accept).click()
      await expect(group(JA)).toHaveAccessibleDescription(JA._errors.required)
      await expect(subgroup(JA)).toHaveAccessibleDescription(
        JA._errors.required
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(update.locator('.dialog-title')).toHaveText(
          exactly(u.update_to_activity)
        )
        for (const label of [
          u.activity_name,
          u.activity_group,
          u.activity_subgroup,
        ])
          await expect(
            update.locator('.label').filter({ hasText: exactly(label) }),
            label
          ).toHaveCount(1)
        await expect(
          update.getByText(u.accept_change, { exact: true })
        ).toBeVisible()
        // The old values struck through, the new name as read.
        assert.deepEqual(await chips(update), [
          ['HbA1c <lab>', true],
          ['HbA1c (blood) <lab2>', false],
          ['Vital signs <grp2>', true],
          ['Blood pressure <sub2>', true],
        ])
        await expect(group(m)).toHaveAccessibleDescription(m._errors.required)
        await expect(subgroup(m)).toHaveAccessibleDescription(
          m._errors.required
        )
        for (const name of [u.decline_keep, u.accept, m._global.close])
          await expect(button(update, name)).toBeVisible()
      }
      assert.deepEqual(await o.reads(), [])
      assert.deepEqual(await o.writes(), [])

      // The group, then one of its subgroups, as read; the choices stay through a language change.
      await choose(page, group(EN), 'Laboratory <grp>')
      await choose(page, subgroup(EN), 'Haematology <sub3>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.equal(await chosen(group(m)), 'Laboratory <grp>')
        assert.equal(await chosen(subgroup(m)), 'Haematology <sub3>')
      }
      await o.setLanguage('ja')
      await button(update, JA.StudyActivityUpdateForms.accept).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'updateToLatestActivityVersion:StudyActivity_1',
            data: {
              activity_group_uid: 'ActivityGroup_lab',
              activity_subgroup_uid: 'ActivitySubGroup_haem',
            },
          },
        ])
      await expect
        .poll(async () => (await o.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityUpdateForms.update_success])
      await expect.poll(() => o.events()).toEqual(['close'])
      await expect(update).toBeHidden()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])

      // A retired library version: its statuses, and it can only be declined.
      const r = await open('updateRetired')
      const retired = dialog(r.page)
      await expect(retired.locator('.dialog-title')).toHaveText(
        exactly(JA.StudyActivityUpdateForms.update_to_activity)
      )
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        const u = m.StudyActivityUpdateForms
        await expect(
          retired
            .locator('.label')
            .filter({ hasText: exactly(m._global.status) })
        ).toHaveCount(1)
        // A status code is worded in Japanese; English draws the code as read.
        assert.deepEqual(await chips(retired), [
          [m.RecordStates.final, true],
          [m.RecordStates.retired, false],
        ])
        await expect(retired.getByText(u.accept_change)).toHaveCount(0)
        await expect(button(retired, u.accept)).toHaveCount(0)
        await expect(button(retired, u.decline_keep)).toBeVisible()
      }
      await r.setLanguage('ja')
      await button(retired, JA.StudyActivityUpdateForms.decline_keep).click()
      await expect
        .poll(async () => (await r.writes()).map((w) => w.name))
        .toEqual(['updateStudyActivity:StudyActivity_2'])
      const declined = (await r.writes())[0].data
      assert.equal(declined.keep_old_version, true)
      assert.equal(declined.study_activity_uid, 'StudyActivity_2')
      assert.deepEqual(declined.latest_activity, RETIRED.latest_activity)
      await expect
        .poll(async () => (await r.notices()).map((n) => n.msg))
        .toEqual([JA.StudyActivityUpdateForms.decline_success])
      await expect.poll(() => r.events()).toEqual(['close'])
      await r.page.waitForTimeout(500)
      assert.equal(await r.injected(), 0)
      assert.deepEqual(r.errors, [])
    }
  )

  await t.test(
    'update a placeholder to an answered request: the title, the changes as read and the choices follow a language change; the requests are as before and nothing fails while it closes',
    async () => {
      for (const [name, title, action] of [
        ['updateRequestAccepted', 'request_accepted', 'accept'],
        ['updateRequest', 'update_to_request', 'decline_keep'],
      ]) {
        const o = await open(name)
        const update = dialog(o.page)
        await expect(update.locator('.dialog-title')).toHaveText(
          exactly(JA.StudyActivityUpdateForms[title])
        )
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          const u = m.StudyActivityUpdateForms
          await expect(update.locator('.dialog-title')).toHaveText(
            exactly(u[title])
          )
          await expect(update.locator('.label')).toHaveText([
            u.activity_group,
            u.activity_subgroup,
            u.activity_name,
            u.accept_change,
          ])
          // The group did not change; the subgroup and the name did (old values struck through).
          assert.deepEqual(await chips(update), [
            ['Laboratory <grp>', false],
            ['Chemistry <sub>', true],
            ['Haematology <sub3>', false],
            ['Glucose request <req>', true],
            ['Glucose <glu>', false],
          ])
          for (const label of [u.decline_keep, u.accept, m._global.close])
            await expect(button(update, label)).toBeVisible()
        }
        assert.deepEqual(await o.reads(), [])
        await o.setLanguage('ja')
        await button(update, JA.StudyActivityUpdateForms[action]).click()
        if (action === 'accept') {
          await expect
            .poll(() => o.writes())
            .toEqual([
              {
                name: 'updateToApprovedActivity:StudyActivity_req',
                data: null,
              },
            ])
          await expect
            .poll(async () => (await o.notices()).map((n) => n.msg))
            .toEqual([JA.StudyActivityUpdateForms.update_success])
        } else {
          await expect
            .poll(async () => (await o.writes()).map((w) => w.name))
            .toEqual(['updateStudyActivity:StudyActivity_req'])
          assert.equal((await o.writes())[0].data.keep_old_version, true)
          await expect
            .poll(async () => (await o.notices()).map((n) => n.msg))
            .toEqual([JA.StudyActivityUpdateForms.decline_success])
        }
        await expect.poll(() => o.events()).toEqual(['close'])
        await expect(update).toBeHidden()
        await o.page.waitForTimeout(500)
        assert.equal(await o.injected(), 0)
        assert.deepEqual(o.errors, [])
      }
    }
  )

  const visitRows = (m) => [
    [m.ComplexityScore.visit_type_initial, '1', '2.50', '2.50'],
    [m.ComplexityScore.visit_type_follow_up, '4', '1.25', '5.00'],
    [m.ComplexityScore.visit_type_virtual, '2', '0.50', '1.00'],
  ]
  // The rows of a table as the reader sees them.
  const rowsOf = (table) =>
    table.evaluate((root) =>
      [...root.querySelectorAll('tbody > tr')].map((tr) =>
        [...tr.cells].map((td) => td.innerText.trim())
      )
    )
  async function expectDetails(scope, m) {
    await expect(scope.locator('.v-card-title').first()).toHaveText(
      exactly(fill(m.ComplexityScore.complexity_score_value, { score: '7.25' }))
    )
    await expect(
      scope.getByText(m.ComplexityScore.complexity_score_intro, { exact: true })
    ).toBeVisible()
    await expect(scope.locator('h4')).toHaveText([
      m.ComplexityScore.visits,
      m.ComplexityScore.activities,
    ])
    const [visits, activities] = [
      scope.locator('.complexity-table table').nth(0),
      scope.locator('.complexity-table table').nth(1),
    ]
    for (const [table, first] of [
      [visits, m._global.type],
      [activities, m.ComplexityScore.activity_subgroup],
    ])
      await expect(table.locator('thead th')).toHaveText([
        first,
        m._global.count,
        m.ComplexityScore.burden,
        m.ComplexityScore.count_times_burden,
      ])
    assert.deepEqual(await rowsOf(visits), visitRows(m))
    // Activity subgroups are names as read.
    assert.deepEqual(await rowsOf(activities), [
      ['Chemistry <sub>', '3', '1.10', '3.30'],
    ])
  }

  await t.test(
    'complexity score details: the loading state, the score, the tables with visit types worded and subgroups as read, and the named close button follow a language change',
    async () => {
      const o = await open('complexity')
      const { page } = o
      const details = dialog(page)
      // While the details are read: a named progress bar.
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          details.getByRole('progressbar', {
            name: m._global.loading,
            exact: true,
          })
        ).toBeVisible()
        await expect(button(details, m._global.close)).toBeVisible()
      }
      await page.evaluate(() => window.fixture.release())
      await expect(details.locator('h4')).toHaveCount(2)
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'complexity:Study_PINE_204',
        'complexityDetails:Study_PINE_204',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expectDetails(details, m)
        await expect(button(details, m._global.close)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      await o.setLanguage('ja')
      await button(details, JA._global.close).click()
      await expect.poll(() => o.events()).toEqual(['close'])
      await expect(details).toBeHidden()
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'complexity burdens administration: the tabs, the study choice, the details and both burden tables follow a language change while the open tab stays; values as read',
    async () => {
      const o = await open('complexityAdmin')
      const { page } = o
      const sections = (m) => combobox(page, m.Workspace.sections)
      const study = (m) => combobox(page, m._global.select_study)
      await expect(page.locator('h4')).toHaveCount(2)
      const count = await o.settled()
      assert.deepEqual((await o.reads()).sort(), [
        'activityBurdens',
        'allStudies',
        'burdens',
        'complexity:Study_PINE_204',
        'complexityDetails:Study_PINE_204',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(
          exactly(m.ComplexityScore.admin_title)
        )
        assert.equal(
          await chosen(sections(m)),
          m.ComplexityScore.admin_study_scores_tab
        )
        // The study as read: its ID and acronym.
        assert.equal(await chosen(study(m)), `${STUDY_ID} (PINE)`)
        await expectDetails(page, m)
      }
      assert.equal((await o.reads()).length, count)

      // The activity subgroup burdens tab, chosen in Japanese: it stays open through a language change.
      await o.setLanguage('ja')
      await choose(
        page,
        sections(JA),
        JA.ComplexityScore.admin_activity_burdens_tab
      )
      await expect
        .poll(o.route)
        .toBe('/administration/complexity-burdens/activity-burdens')
      const table = page.locator('.v-window-item--active table').first()
      await expect(table.locator('tbody tr')).toHaveCount(2)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const c = m.ComplexityScore
        assert.equal(await chosen(sections(m)), c.admin_activity_burdens_tab)
        await expect(
          page.getByText(c.admin_activity_burdens_info, { exact: true })
        ).toBeVisible()
        await expect(textbox(page, m._global.search)).toBeVisible()
        await expect(button(page, m.DataTableExportButton.export)).toBeVisible()
        await expect(table.locator('thead th')).toHaveText([
          c.admin_activity_burdens_name,
          c.admin_activity_burdens_burden_id,
          c.admin_burdens_site_burden,
          c.admin_burdens_patient_burden,
        ])
        // Sorted by the subgroup names as read.
        assert.deepEqual(await rowsOf(table), [
          ['Chemistry <sub>', 'B-LAB <b1>', '1.5', '2'],
          ['Haematology <sub3>', 'B-LAB <b1>', '1.5', '2'],
        ])
      }
      // The burdens library tab.
      await choose(page, sections(EN), EN.ComplexityScore.admin_burdens_tab)
      await expect
        .poll(o.route)
        .toBe('/administration/complexity-burdens/burdens')
      const burdens = page.locator('.v-window-item--active table').first()
      await expect(burdens.locator('tbody tr')).toHaveCount(1)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const c = m.ComplexityScore
        assert.equal(await chosen(sections(m)), c.admin_burdens_tab)
        await expect(
          page.getByText(c.admin_burdens_info, { exact: true })
        ).toBeVisible()
        await expect(burdens.locator('thead th')).toHaveText([
          c.admin_burdens_id,
          c.admin_burdens_name,
          c.admin_burdens_description,
          c.admin_burdens_site_burden,
          c.admin_burdens_patient_burden,
        ])
        assert.deepEqual(await rowsOf(burdens), [
          [
            'B-LAB <b1>',
            'Lab draw <bd>',
            'Venous blood draw <desc>',
            '1.5',
            '2',
          ],
        ])
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )

  await t.test(
    'comments of a study activity: the title, filters with counts, threads as read, the edited mark, statuses and the named controls follow a language change while typed text and the filter stay; the requests are as before',
    async () => {
      const o = await open('comments')
      const { page } = o
      const comments = dialog(page)
      const thread = (text) =>
        comments.locator('.thread-card').filter({ hasText: text })
      const first = thread('Please check the window <w1>')
      const second = thread('Resolved question <w2>')
      await expect(first).toBeVisible()
      const count = await o.settled()
      assert.deepEqual(await o.reads(), ['threads:' + TOPIC])
      const filter = (m, key, n) =>
        button(comments, fill(m.Comments[`filter_count_${key}`], { count: n }))
      const counts = [
        ['ALL', 2],
        ['MINE', 2],
        ['ACTIVE', 1],
        ['RESOLVED', 1],
      ]
      // Dates follow the interface language; the edited mark comes after the date of an edited thread only.
      const dates = {
        en: ['Nov 20, 2026', 'Nov 22, 2026', 'Nov 23, 2026'],
        ja: ['2026年11月20日', '2026年11月22日', '2026年11月23日'],
      }
      // Typed text stays through a language change.
      const newComment = (m) =>
        textbox(comments, m.Comments.comment_add_placeholder)
      await newComment(JA).fill('A new note <n1>')
      await newComment(JA).focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(comments.locator('.dialog-title')).toHaveText(
          exactly(fill(m.Comments.dialog_title, { item: 'HbA1c <lab>' }))
        )
        await expect(comments.locator('.dialog-info-sub-title')).toHaveText(
          exactly(
            fill(m.Comments.dialog_info, {
              type: m.StudyActivityTable.study_activity,
            })
          )
        )
        await expect(button(comments, m._global.close)).toBeVisible()
        for (const [key, n] of counts)
          await expect(filter(m, key, n), key).toHaveAttribute(
            'aria-pressed',
            String(key === 'ALL')
          )
        const stamps = comments.locator('.timestamp')
        await expect(stamps).toHaveCount(3)
        await expect(stamps.nth(0)).toContainText(dates[language][0])
        await expect(stamps.nth(0)).toContainText(m.Comments.edited)
        await expect(stamps.nth(1)).toContainText(dates[language][1])
        await expect(stamps.nth(1)).not.toContainText(m.Comments.edited)
        await expect(stamps.nth(2)).toContainText(dates[language][2])
        await expect(stamps.nth(2)).not.toContainText(m.Comments.edited)
        // Authors and texts as read.
        await expect(comments.locator('.author-name')).toHaveText([
          'Pine Reviewer <rv>',
          'Pine DM <dm>',
          'Pine DM <dm>',
        ])
        await expect(first.getByText('Checked <r1>')).toBeVisible()
        await expect(
          button(first, m.Comments.comment_status_ACTIVE)
        ).toBeVisible()
        await expect(
          button(second, m.Comments.comment_status_RESOLVED)
        ).toBeVisible()
        for (const scope of [first, second])
          await expect(
            textbox(scope, m.Comments.reply_add_placeholder)
          ).toBeVisible()
        await expect(newComment(m)).toHaveValue('A new note <n1>')
        await expect(newComment(m)).toBeFocused()
        for (const name of [m._global.cancel, m.Comments.comment_add_button])
          await expect(button(comments, name)).toBeVisible()
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // A filter chosen in Japanese stays chosen in English.
      await o.setLanguage('ja')
      await filter(JA, 'ACTIVE', 1).click()
      await expect(second).toHaveCount(0)
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(filter(m, 'ACTIVE', 1)).toHaveAttribute(
          'aria-pressed',
          'true'
        )
        await expect(filter(m, 'ALL', 2)).toHaveAttribute(
          'aria-pressed',
          'false'
        )
        await expect(first).toBeVisible()
        await expect(second).toHaveCount(0)
      }
      assert.equal((await o.reads()).length, count)
      await filter(EN, 'ALL', 2).click()
      await expect(second).toBeVisible()

      // The new comment, added in Japanese.
      await o.setLanguage('ja')
      await button(comments, JA.Comments.comment_add_button).click()
      await expect
        .poll(() => o.writes())
        .toEqual([
          {
            name: 'createThread',
            data: { topic_path: TOPIC, text: 'A new note <n1>' },
          },
        ])
      await expect.poll(async () => (await o.reads()).length).toBe(count + 1)
      // A reply that resolves the active thread.
      await textbox(first, JA.Comments.reply_add_placeholder).fill('Done <r1>')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(
          button(first, m.Comments.reply_and_resolve_button)
        ).toBeVisible()
        await expect(button(first, m.Comments.reply_add_button)).toBeVisible()
        await expect(
          textbox(first, m.Comments.reply_add_placeholder)
        ).toHaveValue('Done <r1>')
      }
      await button(first, EN.Comments.reply_and_resolve_button).click()
      await expect
        .poll(async () => (await o.writes()).at(-1))
        .toEqual({
          name: 'createReply:Thread_1',
          data: { text: 'Done <r1>', thread_status: 'RESOLVED' },
        })
      // The resolved thread reactivated from its status menu.
      await button(second, EN.Comments.comment_status_RESOLVED).click()
      await expect(menuItems(page)).toHaveText([
        EN.Comments.comment_status_ACTIVE,
        EN.Comments.comment_status_RESOLVED,
      ])
      await menuItems(page)
        .filter({ hasText: exactly(EN.Comments.comment_status_ACTIVE) })
        .click()
      await expect
        .poll(async () => (await o.writes()).at(-1))
        .toEqual({ name: 'editThread:Thread_2', data: { status: 'ACTIVE' } })
      // The reader's own thread deleted after the prompt, worded in Japanese.
      await o.setLanguage('ja')
      await second.getByText('Resolved question <w2>').hover()
      await button(second, JA.Comments.comment_delete).click()
      const question = prompt(page)
      await expect(question.locator('.dialogText')).toHaveText(
        exactly(JA.Comments.comment_delete_approve)
      )
      await button(question, JA.Comments.comment_delete).click()
      await expect
        .poll(async () => (await o.writes()).at(-1))
        .toEqual({ name: 'deleteThread:Thread_2', data: null })
      // Closed with its named button: nothing fails while it fades out.
      await button(comments, JA._global.close).click()
      await expect.poll(() => o.events()).toEqual(['close'])
      await expect(comments).toBeHidden()
      await page.waitForTimeout(500)
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
    }
  )
})

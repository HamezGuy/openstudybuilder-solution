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

// PLAN-42: the controlled terminology code list pages. The CT catalogues page (its catalogue tabs, the code list
// table with its term search, row actions and sponsor values history, and the add code list wizard), the code list
// page (sponsor values and attributes with their edit dialogs, approvals, new versions and histories, and the paired
// code lists with their add dialog and remove prompt) and the code list terms page (its title, the code list summary,
// the term list with its row actions and histories, and the add term wizard in both of its ways). Rendered as the
// router opens them from the shipped English and Japanese catalogs, with synthetic PS-PINE-204 code lists and terms
// and typed doubles of the APIs and stores they use. Every value read from the server is drawn as read and escaped
// once (the fixtures carry markup-like text). A language change rewords what is on screen from what was already read:
// no new read, nothing sent, and typed text, choices, the current step, open dialogs and focus stay. The pages send
// what they sent before.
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
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''))
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const exactly = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)

// Markup-like text in the fixtures: none of these may become an element.
const TAGS = ['pine', 'oak', 'fir']

const CATALOGUES = [{ name: 'SDTM CT' }, { name: 'PINE CT <oak>' }]
// The libraries a new code list or term may go to (the sidebar's cached list).
const LIBRARIES = [{ name: 'Sponsor' }, { name: 'PINE Library <fir>' }]

// The code lists as the listing gives them.
const CODELIST = {
  codelist_uid: 'CTCodelist_PINE_1',
  library_name: 'Sponsor',
  catalogue_names: ['PINE CT <oak>'],
  name: {
    name: 'Pine dosing frequency <pine>',
    codelist_type: 'Standard',
    template_parameter: true,
    is_ordinal: false,
    status: 'Draft',
    start_date: '2026-11-02T09:30:00Z',
  },
  attributes: {
    submission_value: 'PINEFRQ',
    name: 'Pine Dosing Frequency <fir>',
    nci_preferred_name: 'Dosing Frequency',
    extensible: true,
    status: 'Final',
    start_date: '2026-11-03T10:00:00Z',
  },
  paired_codelist: { name: 'Pine dosing code <oak>' },
}
const CODELIST_CDISC = {
  codelist_uid: 'C66742',
  library_name: 'CDISC',
  catalogue_names: ['SDTM CT'],
  name: {
    name: 'No Yes Response',
    codelist_type: 'Response',
    template_parameter: false,
    is_ordinal: true,
    status: 'Final',
    start_date: '2026-06-27T12:00:00Z',
  },
  attributes: {
    submission_value: 'NY',
    name: 'No Yes Response',
    nci_preferred_name: 'CDISC SDTM Yes No Response Terminology',
    extensible: false,
    status: 'Final',
    start_date: '2026-06-27T12:00:00Z',
  },
  paired_codelist: null,
}
// The terms the term search offers (grouped by sponsor preferred name by the terms store).
const SEARCH_TERMS = [
  { term_uid: 'CTTerm_PINE_QD', name: { sponsor_preferred_name: 'Once daily <pine>' } },
  { term_uid: 'CTTerm_PINE_BID', name: { sponsor_preferred_name: 'Twice daily' } },
  { term_uid: 'CTTerm_PINE_TID', name: { sponsor_preferred_name: 'Three times daily <fir>' } },
]
// The code list's sponsor values and attributes as the code list page reads them.
const NAMES = {
  codelist_uid: 'CTCodelist_PINE_1',
  library_name: 'Sponsor',
  catalogue_names: ['PINE CT <oak>'],
  name: 'Pine dosing frequency <pine>',
  template_parameter: true,
  codelist_type: 'Standard',
  is_ordinal: false,
  status: 'Draft',
  version: '0.2',
  start_date: '2026-11-02T09:30:00Z',
  possible_actions: ['edit', 'approve'],
}
const ATTRIBUTES = {
  codelist_uid: 'CTCodelist_PINE_1',
  name: 'Pine Dosing Frequency <fir>',
  submission_value: 'PINEFRQ',
  nci_preferred_name: 'Dosing Frequency',
  extensible: true,
  definition: 'How often pinetide is taken <oak>',
  status: 'Final',
  version: '1.0',
  start_date: '2026-11-03T10:00:00Z',
  possible_actions: ['new_version'],
}
const PAIRED = {
  codes: {
    codelist_uid: 'CTCodelist_PINE_2',
    library_name: 'Sponsor',
    name: { name: 'Pine dosing code <oak>' },
    attributes: {
      codelist_uid: 'CTCodelist_PINE_2',
      submission_value: 'PINEFRQCD',
    },
  },
}
const NAMES_VERSIONS = [
  {
    codelist_uid: 'CTCodelist_PINE_1',
    library_name: 'Sponsor',
    name: 'Pine dosing frequency <pine>',
    template_parameter: true,
    codelist_type: 'Standard',
    is_ordinal: false,
    change_description: 'Renamed <oak>',
    status: 'Draft',
    version: '0.2',
    start_date: '2026-11-02T09:30:00Z',
    end_date: null,
    author_username: 'pine.librarian@example.org',
  },
  {
    codelist_uid: 'CTCodelist_PINE_1',
    library_name: 'Sponsor',
    name: 'Pine dosing frequency',
    template_parameter: false,
    codelist_type: 'Standard',
    is_ordinal: true,
    change_description: 'Initial version',
    status: 'Draft',
    version: '0.1',
    start_date: '2026-11-01T09:30:00Z',
    end_date: '2026-11-02T09:30:00Z',
    author_username: 'pine.librarian@example.org',
  },
]
const ATTRIBUTES_VERSIONS = [
  {
    codelist_uid: 'CTCodelist_PINE_1',
    name: 'Pine Dosing Frequency <fir>',
    submission_value: 'PINEFRQ',
    nci_preferred_name: 'Dosing Frequency',
    extensible: true,
    definition: 'How often pinetide is taken <oak>',
    change_description: 'Approved',
    status: 'Final',
    version: '1.0',
    start_date: '2026-11-03T10:00:00Z',
    end_date: null,
    author_username: 'pine.librarian@example.org',
  },
]
// The code lists the add paired code list dialog offers.
const PAIR_CHOICES = [
  {
    codelist_uid: 'CTCodelist_PINE_3',
    name: { name: 'Pine route name <fir>' },
    attributes: {
      submission_value: 'PINERTE',
      definition: 'Route of pinetide',
    },
  },
]
// The code list's terms as its term list reads them: one in use, one removed.
const TERMS = [
  {
    term_uid: 'CTTerm_PINE_QD',
    codelist_uid: 'CTCodelist_PINE_1',
    order: 1,
    submission_value: 'QD',
    start_date: '2026-11-04T08:00:00Z',
    end_date: null,
    library_name: 'Sponsor',
    sponsor_preferred_name: 'Once daily <pine>',
    name_status: 'Final',
    name_date: '2026-11-04T08:00:00Z',
    concept_id: null,
    nci_preferred_name: 'Once Daily',
    definition: 'Taken once each day <oak>',
    algorithm: 'Once in 24 hours <pine>',
    attributes_status: 'Draft',
    attributes_date: '2026-11-05T08:00:00Z',
  },
  {
    term_uid: 'CTTerm_PINE_BID',
    codelist_uid: 'CTCodelist_PINE_1',
    order: 2,
    submission_value: 'BID',
    start_date: '2026-11-04T08:00:00Z',
    end_date: '2026-11-20T08:00:00Z',
    library_name: 'CDISC',
    sponsor_preferred_name: 'Twice daily',
    name_status: 'Final',
    name_date: '2026-11-04T08:00:00Z',
    concept_id: 'C64496',
    nci_preferred_name: 'Twice Daily <fir>',
    definition: 'Two times per day',
    algorithm: null,
    attributes_status: 'Final',
    attributes_date: '2026-11-04T08:00:00Z',
  },
]
const TERM_NAMES_VERSIONS = [
  {
    term_uid: 'CTTerm_PINE_QD',
    sponsor_preferred_name: 'Once daily <pine>',
    sponsor_preferred_name_sentence_case: 'once daily',
    codelists: [
      { codelist_uid: 'CTCodelist_PINE_9', order: 7 },
      { codelist_uid: 'CTCodelist_PINE_1', order: 1 },
    ],
    change_description: 'Renamed <fir>',
    status: 'Final',
    version: '1.0',
    start_date: '2026-11-04T08:00:00Z',
    end_date: null,
    author_username: 'pine.librarian@example.org',
  },
]
const TERM_ATTRIBUTES_VERSIONS = [
  {
    term_uid: 'CTTerm_PINE_QD',
    concept_id: null,
    nci_preferred_name: 'Once Daily',
    definition: 'Taken once each day <oak>',
    algorithm: 'Once in 24 hours <pine>',
    change_description: 'Initial',
    status: 'Draft',
    version: '0.1',
    start_date: '2026-11-05T08:00:00Z',
    end_date: null,
    author_username: 'pine.librarian@example.org',
  },
]
// The existing terms the add term wizard offers (each with its submission values in its code lists).
const LIBRARY_TERMS = [
  {
    term_uid: 'CTTerm_PINE_QOD',
    library_name: 'CDISC',
    name: { sponsor_preferred_name: 'Every other day <fir>' },
    attributes: {
      concept_id: 'C64525',
      nci_preferred_name: 'Every Other Day',
      definition: 'Every second day <oak>',
    },
    codelists: [
      { codelist_uid: 'C71113', submission_value: 'QOD' },
      { codelist_uid: 'C71114', submission_value: 'QOD' },
      { codelist_uid: 'C71115', submission_value: 'Q2D <pine>' },
    ],
  },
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
    window.fixture = { i18n, reads: [], writes: [], notices: [], breadcrumbs: [],
      flags: window.flags || {} }
    const vuetify = createVuetify({ components, directives,
      locale: { locale: 'ja', fallback: 'en', messages: { ja: vuetifyJa } } })
    // As src/plugins/vuetify.js: Vuetify's own words follow the interface language.
    watch(i18n.global.locale, (locale) => { vuetify.locale.current.value = locale })
    const page = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/', component: page },
      { path: '/library/ct_catalogues/:catalogue_name?', name: 'CtCatalogues', component: page },
      { path: '/library/ct_catalogues/:catalogue_name/:codelist_id', name: 'CodeListDetail', component: page },
      { path: '/library/ct_catalogues/:catalogue_name/:codelist_id/terms', name: 'CodelistTerms',
        component: page },
      { path: '/terms/:term_id', name: 'CodelistTermDetail', component: page },
      { path: '/library/ct_packages/:catalogue_name/:package_name/:codelist_id/terms/:term_id',
        name: 'CtPackageTermDetail', component: page },
    ] })
    window.fixture.router = router
    export const pinia = createPinia()
    setActivePinia(pinia)
    const roles = { LIBRARY_READ: 'Library.Read', LIBRARY_WRITE: 'Library.Write' }
    export async function mount(component, path) {
      const app = createApp({ render: () => h(components.VApp, null,
        () => h(Suspense, null, () => h(component))) })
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
  const show = (file, path) => `
    import { mount } from '/prelude.js'
    import Page from '@/${file}.vue'
    await mount(Page, ${JSON.stringify(path)})`
  const catalogues = show('views/library/CtCatalogues', '/library/ct_catalogues/All')
  const detail = show(
    'views/library/CodeListDetail',
    '/library/ct_catalogues/All/CTCodelist_PINE_1'
  )
  const terms = show(
    'views/library/CodelistTerms',
    '/library/ct_catalogues/All/CTCodelist_PINE_1/terms'
  )
  // Page name: [module, flags]. refuseCodelists, refuseDetail, refuseTerms, refuseAttributes: that read is refused;
  // bare: the refusal carries no message.
  const pages = {
    catalogues: [catalogues, {}],
    cataloguesRefused: [catalogues, { refuseCodelists: true }],
    cataloguesBare: [catalogues, { refuseCodelists: true, bare: true }],
    detail: [detail, {}],
    detailRefused: [detail, { refuseDetail: true }],
    terms: [terms, {}],
    termsRefused: [terms, { refuseTerms: true }],
    termsUnread: [terms, { refuseAttributes: true }],
  }
  const io = `
    const copy = (data) => JSON.parse(JSON.stringify(data))
    const flags = () => window.fixture.flags
    const read = (name, data) => {
      window.fixture.reads.push(name)
      return Promise.resolve({ data: copy(data), headers: {} })
    }
    const refuse = (name) => {
      window.fixture.reads.push(name)
      const error = new Error('Request failed')
      error.response = { status: 403,
        data: flags().bare ? {} : { message: 'Refused for PS-PINE-204 <oak>' } }
      return Promise.reject(error)
    }
    const write = (name, data, response = data) => {
      window.fixture.writes.push(copy({ name, data: data ?? null }))
      return Promise.resolve({ data: response === undefined ? null : copy(response) })
    }
    // A call this check did not expect is recorded, so the test sees it.
    const strict = (api) => new Proxy(api, { get: (target, name) => target[name] ??
      ((...args) => read('unexpected:' + String(name), {})) })`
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
    '@/api/controlledTerminology': `${io}
      let names = ${JSON.stringify(NAMES)}
      let attributes = ${JSON.stringify(ATTRIBUTES)}
      const detail = (name, data) => flags().refuseDetail ? refuse(name) : read(name, data)
      export default strict({
        getCatalogues: () => read('catalogues', ${JSON.stringify(CATALOGUES)}),
        getCodelists: (params) => flags().refuseCodelists
          ? refuse('codelists')
          : read('codelists:' + JSON.stringify({ catalogue: params.catalogue_name ?? null,
              terms: params.term_filter ?? null, library: params.library_name ?? null }),
            { items: ${JSON.stringify([CODELIST, CODELIST_CDISC])}, total: 2 }),
        // The term search of the code list table (through the terms store).
        getCodelistTerms: (params) => read('searchTerms:' + JSON.stringify(params.filters ?? null),
          { items: ${JSON.stringify(SEARCH_TERMS)}, total: 3 }),
        getCodelistNamesVersions: (uid) => read('namesVersions:' + uid,
          ${JSON.stringify(NAMES_VERSIONS)}),
        getCodelistAttributesVersions: (uid) => read('attributesVersions:' + uid,
          ${JSON.stringify(ATTRIBUTES_VERSIONS)}),
        getCodelistNames: (uid) => detail('names:' + uid, names),
        getCodelistAttributes: (uid) => flags().refuseAttributes ? refuse('attributes:' + uid)
          : detail('attributes:' + uid, attributes),
        getPairedCodelists: (uid) => detail('paired:' + uid, ${JSON.stringify(PAIRED)}),
        createCodelist: (data) => write('createCodelist', data,
          { codelist_uid: 'CTCodelist_PINE_NEW', catalogue_names: ['PINE CT <oak>'] }),
        approveCodelistNames: (uid) => {
          names = { ...names, status: 'Final', version: '1.0', possible_actions: ['new_version'] }
          return write('approveNames:' + uid, null, names)
        },
        newCodelistNamesVersion: (uid) => write('newNamesVersion:' + uid, null, names),
        newCodelistAttributesVersion: (uid) => {
          attributes = { ...attributes, status: 'Draft', version: '1.1', possible_actions: ['edit', 'approve'] }
          return write('newAttributesVersion:' + uid, null, attributes)
        },
        approveCodelistAttributes: (uid) => write('approveAttributes:' + uid, null, attributes),
        updateCodelistNames: (uid, data) => write('updateNames:' + uid, data, { ...names, ...data }),
        updateCodelistAttributes: (uid, data) => write('updateAttributes:' + uid, data,
          { ...attributes, ...data }),
        updatePairedCodelists: (uid, data) => write('updatePaired:' + uid, data, {}),
        removeTermFromCodelist: (uid, term) => write('removeTerm:' + uid + ':' + term, null, {}),
        getCodelistTermNamesVersions: (uid) => read('termNamesVersions:' + uid,
          ${JSON.stringify(TERM_NAMES_VERSIONS)}),
        getCodelistTermAttributesVersions: (uid) => read('termAttributesVersions:' + uid,
          ${JSON.stringify(TERM_ATTRIBUTES_VERSIONS)}),
        createCodelistTerm: (data) => write('createTerm', data,
          { term_uid: 'CTTerm_PINE_NEW', codelist_uid: 'CTCodelist_PINE_1' }),
        addTermToCodelist: (uid, data) => write('addTerm:' + uid, data, {}),
      })`,
    '@/api/controlledTerminology/pairedCodelists': `${io}
      export default strict({
        create: (data) => write('createPaired', data, { names: { codelist_uid: 'CTCodelist_PINE_N',
          catalogue_names: ['SDTM CT'] }, codes: { codelist_uid: 'CTCodelist_PINE_C' } }),
      })`,
    '@/api/controlledTerminology/codelists': `${io}
      export default strict({
        getAll: (params) => read('pairChoices', { items: ${JSON.stringify(PAIR_CHOICES)}, total: 1 }),
        getCodelistTerms: (uid, params) => flags().refuseTerms
          ? refuse('terms:' + uid)
          : read('terms:' + uid + ':' + JSON.stringify({ removed: params.include_removed }),
            { items: ${JSON.stringify(TERMS)}, total: 2 }),
      })`,
    '@/api/controlledTerminology/terms': `${io}
      export default strict({
        getAll: (params) => read('libraryTerms', { items: ${JSON.stringify(LIBRARY_TERMS)}, total: 1 }),
      })`,
    '@/api/columnData': `${io}
      export default { getHeaderData: (params) => read('header:' + params.field_name, { data: [] }) }`,
    '@/api/repository': 'export default {}',
    'write-excel-file/browser':
      'export default () => ({ toBlob: async () => new Blob() })',
    '@/stores/app': `
      import { reactive } from 'vue'
      const store = reactive({ rowsPerPage: 10, drawer: false, sidebarAutoMinimize: false,
        screenNavigation: null, section: null,
        ctLibraries: ${JSON.stringify(LIBRARIES)}, ctLibrariesLoaded: true,
        fetchCtLibraries() { window.fixture.reads.push('libraries') },
        addBreadcrumbsLevel(title) { window.fixture.breadcrumbs.push(title) },
        findMenuItemPath: () => [undefined, undefined] })
      export const useAppStore = () => { window.fixture.store = store; return store }`,
    '@/stores/feature-flags':
      'export const useFeatureFlagsStore = () => ({ getFeatureFlag: () => true })',
    '@/stores/studies-general':
      'export const useStudiesGeneralStore = () => ({ selectedStudy: null })',
    '@/composables/accessGuard': `export const useAccessGuard = () => ({ checkPermission: () => true })`,
  }
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-ct-codelists-test-'))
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
        'lodash/debounce',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'ct-codelists-fixture',
        enforce: 'pre',
        async resolveId(id, importer) {
          if (Object.hasOwn(doubles, id)) return '\0fixture:' + id
          const bare = id.replace(/\.js$/, '')
          if (id.startsWith('@/') && Object.hasOwn(doubles, bare))
            return '\0fixture:' + bare
          if (id.startsWith('\0')) return
          const resolved = await this.resolve(
            id.startsWith('@/') ? '/src/' + id.slice(2) : id,
            importer,
            { skipSelf: true }
          )
          // A relative import of a doubled module is the double too.
          const file = resolved?.id
            .replace(/\\/g, '/')
            .split('/src/')[1]
            ?.replace(/\.js$/, '')
          if (file && Object.hasOwn(doubles, '@/' + file))
            return '\0fixture:@/' + file
          return resolved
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
        name: 'ct-codelists-pages',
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
        m.type() === 'warning' &&
        /Not found|Fall back|Unhandled error/.test(m.text())
      )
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
      setFlag: (flag, value) =>
        page.evaluate(
          ([f, v]) => {
            window.fixture.flags[f] = v
          },
          [flag, value]
        ),
      reads,
      settled,
      writes: () => state('writes'),
      notices: () => state('notices'),
      breadcrumbs: () => state('breadcrumbs'),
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
    'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " v-input ")][1]'
  )
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const combobox = (scope, name) =>
  scope.getByRole('combobox', { name, exact: true })
const textbox = (scope, name) =>
  scope.getByRole('textbox', { name, exact: true })
const radio = (scope, name) => scope.getByRole('radio', { name, exact: true })
const radiogroup = (scope, name) =>
  scope.getByRole('radiogroup', { name, exact: true })
const toggle = (scope, name) =>
  scope.getByRole('checkbox', { name, exact: true })
const dialog = (page) =>
  page.locator('.v-overlay--active[role="dialog"]').last()
// The open confirmation prompt (a ConfirmDialog), found by its text.
const prompt = (page) =>
  page
    .locator('.v-overlay--active[role="dialog"]')
    .filter({ has: page.locator('.dialogText') })
// The header titles of a table as the reader sees them.
const headers = (table) =>
  table.evaluate((root) =>
    [...root.querySelectorAll('thead th')].map((th) =>
      th.innerText.replace(/\s+/g, ' ').trim()
    )
  )
const rows = (table) =>
  table.evaluate((root) =>
    [...root.querySelectorAll('tbody > tr')].map((tr) =>
      [...tr.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim())
    )
  )
// The messages a field shows, without one that is leaving after a language change.
const messages = (scope) =>
  scope.locator('.v-messages__message:not([class*="-leave-"])')
const menuItems = (page) =>
  page.locator('.v-overlay--active .v-list-item-title')
const overlayTimers = (page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve)))
// Escape reaches a menu once its opening timers have run.
async function closeMenu(page) {
  await overlayTimers(page)
  await page.keyboard.press('Escape')
  await expect(menuItems(page)).toHaveCount(0)
}
// Opens a select by its field and picks a choice by its text as read.
async function choose(page, input, text) {
  await fieldOf(input).locator('.v-field').click()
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
// The step titles of a stepper as the reader sees them.
const stepTitles = (scope) =>
  scope.locator('.v-stepper-item__title').allInnerTexts()
// The content of the stepper's current step.
const currentStep = (scope) =>
  scope.locator('.v-stepper-window:visible').first()
const dataTable = (page) =>
  page.locator('[data-cy="data-table"] table').first()
// A date as the application's date format shows it in the reader's language (the page runs in UTC).
const dateLike = (language, ja, en) =>
  language === 'ja' ? new RegExp(`^${ja}`) : new RegExp(`^${en}`)

// The code list table's columns as the reader sees them (the first is the row actions column).
const codelistColumns = (m) => [
  '',
  m._global.library,
  m.CtCatalogueTable.sponsor_pref_name,
  m.CodelistAttributesForm.codelist_type,
  m.CtCatalogueTable.template_parameter,
  m.CodeListDetail.is_ordinal,
  m.CtCatalogueTable.cd_status,
  m.CtCatalogueTable.modified_name,
  m.CtCatalogueTable.concept_id,
  m.CtCatalogueTable.submission_value,
  m.CtCatalogueTable.cd_name,
  m.CtCatalogueTable.nci_pref_name,
  m.CtCatalogueTable.paired_with,
  m.CtCatalogueTable.extensible,
  m.CtCatalogueTable.attr_status,
  m.CtCatalogueTable.modified_attributes,
]
// The code list rows without their dates: values as read, Yes and No in the reader's language.
const codelistCells = (m) => [
  [
    '',
    'Sponsor',
    'Pine dosing frequency <pine>',
    'Standard',
    m._global.yes,
    m._global.no,
    m.RecordStates.draft,
    'CTCodelist_PINE_1',
    'PINEFRQ',
    'Pine Dosing Frequency <fir>',
    'Dosing Frequency',
    'Pine dosing code <oak>',
    m._global.yes,
    m.RecordStates.final,
  ],
  [
    '',
    'CDISC',
    'No Yes Response',
    'Response',
    m._global.no,
    m._global.yes,
    m.RecordStates.final,
    'C66742',
    'NY',
    'No Yes Response',
    'CDISC SDTM Yes No Response Terminology',
    '',
    m._global.no,
    m.RecordStates.final,
  ],
]
const withoutDates = (row) =>
  row.filter((_, index) => index !== 7 && index !== 15)
const listRead = (terms) =>
  'codelists:' +
  JSON.stringify({ catalogue: null, terms: terms ?? null, library: null })

test('the CT code list pages read in Japanese and English and keep server values as read', async (t) => {
  const open = await startServer(t)

  // New rows of this batch differ between the languages and keep their placeholders.
  for (const [section, key] of [
    ['CodelistTable', 'more_selected_terms'],
    ['CodelistTable', 'operator_or'],
    ['CodelistTable', 'operator_and'],
    ['CodelistTable', 'read_failed'],
    ['CodelistTermTable', 'read_failed'],
    ['CodelistTermsView', 'page_title'],
    ['CodelistTermsView', 'page_title_unread'],
    ['CodelistAttributesForm', 'update_success'],
  ]) {
    assert.notEqual(JA[section][key], EN[section][key], `${section}.${key}`)
    assert.deepEqual(
      [...JA[section][key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      [...EN[section][key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      `${section}.${key}`
    )
  }
  // English reads as before this batch: the term count, the operators and the terms page title.
  assert.equal(fill(EN.CodelistTable.more_selected_terms, { count: 2 }), '(+2)')
  assert.equal(EN.CodelistTable.operator_or, 'or')
  assert.equal(EN.CodelistTable.operator_and, 'and')
  assert.equal(
    fill(EN.CodelistTermsView.page_title, {
      name: 'Sex',
      codelist: 'C66731',
      submission_value: 'SEX',
    }),
    `Sex (C66731) - SEX / ${EN.CodelistTermsView.terms_listing}`
  )

  await t.test(
    'CT catalogues: the catalogue tabs, the code list table, its term search, row actions and history',
    async () => {
      const o = await open('catalogues')
      const { page } = o
      const table = dataTable(page)
      await expect.poll(() => headers(table)).toEqual(codelistColumns(JA))
      const count = await o.settled()
      // The catalogues, the terms the term search offers and the first page of code lists.
      assert.deepEqual((await o.reads()).sort(), [
        'catalogues',
        listRead(),
        'searchTerms:{}',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title').first()).toHaveText(
          exactly(m.CtCataloguesView.title)
        )
        await expect(button(page, m._global.online_help_title)).toBeVisible()
        // 'All' stays the tab's code and hook; it reads in the reader's language. Catalogue names as read.
        await expect(page.getByRole('tab')).toHaveText([
          m._global.all,
          'SDTM CT',
          'PINE CT <oak>',
        ])
        await expect(page.getByRole('tab', { selected: true })).toHaveText(
          m._global.all
        )
        await expect(page.locator('[data-cy="All"]')).toHaveText(m._global.all)
        await expect(button(page, m.CodelistCreationForm.title)).toBeEnabled()
        await expect(
          combobox(page, m.CodelistTable.search_with_terms)
        ).toBeVisible()
        assert.equal(
          await chosen(combobox(page, m._global.operator)),
          m.CodelistTable.operator_or
        )
        await expect.poll(() => headers(table)).toEqual(codelistColumns(m))
        const cells = await rows(table)
        assert.deepEqual(cells.map(withoutDates), codelistCells(m))
        // The modification dates follow the reader's language.
        assert.match(cells[0][7], dateLike(language, '2026年11月2日', 'Nov 2, 2026'))
        assert.match(cells[0][15], dateLike(language, '2026年11月3日', 'Nov 3, 2026'))
        // The row actions menu.
        await button(page, m._global.actions).first().click()
        await expect(menuItems(page)).toHaveText([
          m._global.edit,
          m.CodelistTable.show_terms,
          m._global.history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)
      assert.deepEqual(await o.writes(), [])

      // The term search: the terms as read; the first chosen term and the count of the others in the reader's
      // language; the list is read again with the chosen terms and the operator's code.
      await o.setLanguage('ja')
      const search = combobox(page, JA.CodelistTable.search_with_terms)
      await fieldOf(search).locator('.v-field').click()
      const options = page.locator('.v-overlay--active .v-list-item-title')
      await expect(options).toHaveText([
        'Once daily <pine>',
        'Twice daily',
        'Three times daily <fir>',
      ])
      await options.filter({ hasText: exactly('Once daily <pine>') }).click()
      await options.filter({ hasText: exactly('Twice daily') }).click()
      await closeMenu(page)
      const terms = JSON.stringify({
        term_uids: ['CTTerm_PINE_QD', 'CTTerm_PINE_BID'],
        operator: 'or',
      })
      await expect.poll(async () => (await o.reads()).at(-1)).toBe(listRead(terms))
      const selection = page.locator('[data-cy="search-with-terms-field"]')
      let reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(combobox(page, m.CodelistTable.search_with_terms)).toBeVisible()
        await expect(selection).toContainText('Once daily <pine>')
        await expect(selection).toContainText(
          fill(m.CodelistTable.more_selected_terms, { count: 1 })
        )
      }
      assert.equal((await o.reads()).length, reads)
      // The operator: the choices in the reader's language, the code sent unchanged.
      await o.setLanguage('ja')
      await fieldOf(combobox(page, JA._global.operator)).locator('.v-field').click()
      await expect(options).toHaveText([
        JA.CodelistTable.operator_or,
        JA.CodelistTable.operator_and,
      ])
      await options
        .filter({ hasText: exactly(JA.CodelistTable.operator_and) })
        .click()
      await expect
        .poll(async () => (await o.reads()).at(-1))
        .toBe(listRead(terms.replace('"or"', '"and"')))
      reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.equal(
          await chosen(combobox(page, m._global.operator)),
          m.CodelistTable.operator_and
        )
      }
      assert.equal((await o.reads()).length, reads)

      // The sponsor values history: titled with the code list as read; Yes and No follow the language without a
      // new read.
      await o.setLanguage('ja')
      await button(page, JA._global.actions).first().click()
      await menuItems(page).filter({ hasText: exactly(JA._global.history) }).click()
      const history = page.locator('[data-cy="version-history-window"]')
      await expect(history.getByText('Renamed <oak>')).toBeVisible()
      reads = await o.settled()
      assert.equal((await o.reads()).at(-1), 'namesVersions:CTCodelist_PINE_1')
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(history.locator('.dialog-title')).toHaveText(
          fill(m.CodelistTable.history_title, { codelist: 'CTCodelist_PINE_1' })
        )
        const historyTable = history.locator('table')
        await expect.poll(() => headers(historyTable)).toEqual([
          m._global.library,
          m._global.name,
          m.CtCatalogueTable.template_parameter,
          m.HistoryTable.change_description,
          m._global.status,
          m._global.version,
          m.HistoryTable.change_type,
          m._global.user,
          m.HistoryTable.start_date,
          m.HistoryTable.end_date,
        ])
        const cells = await rows(historyTable)
        assert.deepEqual(
          cells.map((row) => row.slice(0, 6)),
          [
            [
              'Sponsor',
              'Pine dosing frequency <pine>',
              m._global.yes,
              'Renamed <oak>',
              m.RecordStates.draft,
              '0.2',
            ],
            [
              'Sponsor',
              'Pine dosing frequency',
              m._global.no,
              'Initial version',
              m.RecordStates.draft,
              '0.1',
            ],
          ]
        )
      }
      assert.equal((await o.reads()).length, reads)
      await button(history, EN._global.close).click()
      await expect(history).toBeHidden()

      // Edit opens the code list page and Show terms its terms page, with the catalogue's code.
      await button(page, EN._global.actions).first().click()
      await menuItems(page).filter({ hasText: exactly(EN._global.edit) }).click()
      await expect
        .poll(() => o.route())
        .toBe('/library/ct_catalogues/All/CTCodelist_PINE_1')
      await button(page, EN._global.actions).nth(1).click()
      await menuItems(page)
        .filter({ hasText: exactly(EN.CodelistTable.show_terms) })
        .click()
      await expect
        .poll(() => o.route())
        .toBe('/library/ct_catalogues/All/C66742/terms')
      assert.deepEqual(await o.writes(), [])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // A refused list: the notice, the server's reason as read and a retry, in the reader's language.
      for (const name of ['cataloguesRefused', 'cataloguesBare']) {
        const r = await open(name)
        await r.settled()
        const alert = r.page.locator('.v-alert')
        for (const [language, m] of LANGUAGES) {
          await r.setLanguage(language)
          await expect(alert.locator('p').first()).toHaveText(
            m.CodelistTable.read_failed
          )
          await expect(alert.locator('p')).toHaveCount(
            name === 'cataloguesBare' ? 1 : 2
          )
          if (name === 'cataloguesRefused')
            await expect(alert.locator('p').nth(1)).toHaveText(
              'Refused for PS-PINE-204 <oak>'
            )
          await expect(button(alert, m._global.retry)).toBeVisible()
          // The table stops loading and says it has nothing to show.
          await expect(r.page.locator('.v-skeleton-loader')).toHaveCount(0)
          await expect(dataTable(r.page).locator('tbody')).toHaveText(
            exactly(m.NNTable.no_data)
          )
        }
        await r.setFlag('refuseCodelists', false)
        await button(alert, EN._global.retry).click()
        await expect(alert).toHaveCount(0)
        await expect
          .poll(async () => (await rows(dataTable(r.page))).length)
          .toBe(2)
        assert.equal(await r.injected(), 0)
        assert.deepEqual(r.errors, [])
        await r.page.close()
      }
    }
  )

  await t.test(
    'CT catalogues: the add code list wizard; steps, named fields, messages and typed text follow the language',
    async () => {
      const o = await open('catalogues')
      const { page } = o
      await expect.poll(async () => (await rows(dataTable(page))).length).toBe(2)
      await o.settled()
      await o.setLanguage('ja')
      await button(page, JA.CodelistCreationForm.title).click()
      const form = dialog(page)
      const steps = (m) => [
        m.CodelistCreationForm.step1_title,
        m.CodelistCreationForm.step2_title,
        m.CodelistCreationForm.step3_title,
        m.CodelistCreationForm.step4_title,
      ]
      await expect(form.locator('.dialog-title')).toHaveText(
        JA.CodelistCreationForm.title
      )
      const reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          m.CodelistCreationForm.title
        )
        assert.deepEqual(await stepTitles(form), steps(m))
        await expect(
          radiogroup(form, m.CodelistCreationForm.codelist_creation_type)
        ).toBeVisible()
        await expect(
          radio(form, m.CodelistCreationForm.regular_codelist)
        ).toBeChecked()
        await expect(
          radio(form, m.CodelistCreationForm.paired_codelists)
        ).not.toBeChecked()
        await expect(button(currentStep(form), m._global.continue)).toBeVisible()
        await expect(button(currentStep(form), m._global.cancel)).toBeVisible()
      }

      // Step 2: the library as chosen by default, the catalogue required; the message follows the language and
      // the step stays.
      await button(currentStep(form), EN._global.continue).click()
      await button(currentStep(form), EN._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const step = currentStep(form)
        assert.equal(
          await chosen(combobox(step, m.CodelistCreationForm.library)),
          'Sponsor'
        )
        await expect(
          messages(fieldOf(combobox(step, m.CodelistCreationForm.catalogue)))
        ).toHaveText(m._errors.required)
        assert.deepEqual(await stepTitles(form), steps(m))
      }
      await choose(
        page,
        combobox(currentStep(form), EN.CodelistCreationForm.catalogue),
        'PINE CT <oak>'
      )
      await page.keyboard.press('Tab')
      await button(currentStep(form), EN._global.continue).click()

      // Step 3: the sponsor preferred name is required; typed text and focus stay through a language change.
      await button(currentStep(form), EN._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const step = currentStep(form)
        await expect(
          messages(fieldOf(textbox(step, m.CodelistSponsorValuesForm.pref_name)))
        ).toHaveText(m._errors.required)
        await expect(
          toggle(step, m.CodelistSponsorValuesForm.tpl_parameter)
        ).not.toBeChecked()
      }
      const prefName = () =>
        textbox(currentStep(form), EN.CodelistSponsorValuesForm.pref_name)
      await prefName().fill('Pine route <pine>')
      await prefName().focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const field = textbox(currentStep(form), m.CodelistSponsorValuesForm.pref_name)
        await expect(field).toHaveValue('Pine route <pine>')
        await expect(field).toBeFocused()
        await expect(messages(fieldOf(field))).toHaveCount(0)
      }
      await toggle(currentStep(form), EN.CodelistSponsorValuesForm.tpl_parameter).check()
      await button(currentStep(form), EN._global.continue).click()

      // Step 4: the type as chosen by default (a value sent as is), the required fields and their messages.
      await button(currentStep(form), EN._global.save).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const step = currentStep(form)
        assert.equal(
          await chosen(combobox(step, m.CodelistAttributesForm.codelist_type)),
          'Standard'
        )
        for (const label of [
          m.CodelistAttributesForm.name,
          m.CodelistAttributesForm.subm_value,
          m.CodelistAttributesForm.definition,
        ])
          await expect(messages(fieldOf(textbox(step, label)))).toHaveText(
            m._errors.required
          )
        await expect(
          messages(fieldOf(textbox(step, m.CodelistAttributesForm.nci_pref_name)))
        ).toHaveCount(0)
        await expect(toggle(step, m.CodelistAttributesForm.extensible)).toBeVisible()
        await expect(toggle(step, m.CodelistAttributesForm.is_ordinal)).toBeVisible()
        await expect(button(step, m._global.save)).toBeVisible()
        await expect(button(step, m._global.previous)).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads)
      assert.deepEqual(await o.writes(), [])
      const step = currentStep(form)
      await textbox(step, EN.CodelistAttributesForm.name).fill('Pine Route <fir>')
      await textbox(step, EN.CodelistAttributesForm.subm_value).fill('PINERTE')
      await textbox(step, EN.CodelistAttributesForm.definition).fill(
        'Route of pinetide <oak>'
      )
      await toggle(step, EN.CodelistAttributesForm.extensible).check()
      await o.setLanguage('ja')
      await button(currentStep(form), JA._global.save).click()
      await expect(form).toBeHidden()
      assert.deepEqual(await o.writes(), [
        {
          name: 'createCodelist',
          data: {
            extensible: true,
            is_ordinal: false,
            library_name: 'Sponsor',
            template_parameter: true,
            codelist_type: 'Standard',
            catalogue_names: ['PINE CT <oak>'],
            sponsor_preferred_name: 'Pine route <pine>',
            name: 'Pine Route <fir>',
            submission_value: 'PINERTE',
            definition: 'Route of pinetide <oak>',
            terms: [],
          },
        },
      ])
      await expect
        .poll(() => o.route())
        .toBe('/library/ct_catalogues/PINE%20CT%20%3Coak%3E/CTCodelist_PINE_NEW')
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CodelistCreationForm.add_success }])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // Paired code lists: the name and code fields of both code lists are named in the reader's language, and
      // the pair is sent as before.
      const p = await open('catalogues')
      const ppage = p.page
      await expect.poll(async () => (await rows(dataTable(ppage))).length).toBe(2)
      await p.settled()
      await button(ppage, JA.CodelistCreationForm.title).click()
      const pform = dialog(ppage)
      await radio(pform, JA.CodelistCreationForm.paired_codelists).check()
      await button(currentStep(pform), JA._global.continue).click()
      await choose(
        ppage,
        combobox(currentStep(pform), JA.CodelistCreationForm.catalogue),
        'SDTM CT'
      )
      await ppage.keyboard.press('Tab')
      await button(currentStep(pform), JA._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await p.setLanguage(language)
        const s = currentStep(pform)
        await expect(textbox(s, m.CodelistSponsorValuesForm.name_pref_name)).toBeVisible()
        await expect(textbox(s, m.CodelistSponsorValuesForm.code_pref_name)).toBeVisible()
      }
      await textbox(currentStep(pform), EN.CodelistSponsorValuesForm.name_pref_name).fill(
        'Pine route name'
      )
      await textbox(currentStep(pform), EN.CodelistSponsorValuesForm.code_pref_name).fill(
        'Pine route code'
      )
      await button(currentStep(pform), EN._global.continue).click()
      const pairedFields = (m) => [
        [m.CodelistAttributesForm.name_name, 'Pine Route Name'],
        [m.CodelistAttributesForm.code_name, 'Pine Route Code'],
        [m.CodelistAttributesForm.name_subm_value, 'PINERTEN'],
        [m.CodelistAttributesForm.code_subm_value, 'PINERTEC'],
        [m.CodelistAttributesForm.name_nci_pref_name, null],
        [m.CodelistAttributesForm.code_nci_pref_name, null],
        [m.CodelistAttributesForm.name_definition, 'Route names <fir>'],
        [m.CodelistAttributesForm.code_definition, 'Route codes'],
      ]
      for (const [language, m] of LANGUAGES) {
        await p.setLanguage(language)
        for (const [label] of pairedFields(m))
          await expect(textbox(currentStep(pform), label)).toBeVisible()
      }
      for (const [label, value] of pairedFields(EN))
        if (value) await textbox(currentStep(pform), label).fill(value)
      await button(currentStep(pform), EN._global.save).click()
      await expect(pform).toBeHidden()
      assert.deepEqual(await p.writes(), [
        {
          name: 'createPaired',
          data: {
            extensible: false,
            is_ordinal: false,
            library_name: 'Sponsor',
            template_parameter: false,
            codelist_type: 'Standard',
            catalogue_names: ['SDTM CT'],
            terms: [],
            name_information: {
              sponsor_preferred_name: 'Pine route name',
              name: 'Pine Route Name',
              submission_value: 'PINERTEN',
              nci_preferred_name: null,
              definition: 'Route names <fir>',
            },
            code_information: {
              sponsor_preferred_name: 'Pine route code',
              name: 'Pine Route Code',
              submission_value: 'PINERTEC',
              nci_preferred_name: null,
              definition: 'Route codes',
            },
          },
        },
      ])
      await expect
        .poll(() => p.route())
        .toBe('/library/ct_catalogues/SDTM%20CT/CTCodelist_PINE_N')
      await expect
        .poll(() => p.notices())
        .toEqual([{ msg: EN.CodelistCreationForm.add_success }])

      // Cancel asks before the typed values are dropped, in the reader's language.
      await p.setLanguage('ja')
      await button(ppage, JA.CodelistCreationForm.title).click()
      await expect(pform).toBeVisible()
      await button(currentStep(pform), JA._global.cancel).click()
      const ask = prompt(ppage)
      await expect(ask).toContainText(JA._global.cancel_changes)
      await expect(button(ask, JA._global.continue)).toBeVisible()
      await button(ask, JA._global.continue).click()
      await expect(pform).toBeHidden()
      assert.equal((await p.writes()).length, 1)
      assert.equal(await p.injected(), 0)
      assert.deepEqual(p.errors, [])
      await ppage.close()
    }
  )

  // The code list page's three tables: sponsor values, attributes and paired code lists.
  const detailTables = (page) => page.locator('.v-table table')
  const detailHeaders = (m) => [
    m.CodeListDetail.ct_identifiers,
    m.CodeListDetail.selected_values,
    m._global.status,
    m._global.modified,
    m._global.version,
    m._global.actions,
  ]
  // The names of the buttons in a table's actions cell (the status chip is not one of them).
  const cellButtons = (table) =>
    table.evaluate((root) =>
      [...root.querySelectorAll('tbody td:last-child button')].map(
        (b) => b.getAttribute('aria-label') ?? b.getAttribute('title')
      )
    )

  await t.test(
    'code list page: sponsor values, attributes and paired code lists; approvals, new versions, histories, remove and a refused read',
    async () => {
      const o = await open('detail')
      const { page } = o
      const tables = detailTables(page)
      await expect(tables).toHaveCount(3)
      await expect.poll(async () => (await rows(tables.nth(2))).length).toBe(1)
      const count = await o.settled()
      assert.deepEqual(await o.reads(), [
        'names:CTCodelist_PINE_1',
        'attributes:CTCodelist_PINE_1',
        'paired:CTCodelist_PINE_1',
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('strong')).toHaveText([
          m._global.library,
          m.CodeListDetail.concept_id,
        ])
        await expect(button(page, m.CodelistTable.show_terms)).toBeVisible()
        await expect(page.locator('.v-label.pa-4')).toHaveText([
          m.CodeListDetail.sponsor_title,
          m.CodeListDetail.attributes_title,
          m.CodeListDetail.paired_codelists,
        ])
        assert.deepEqual(await headers(tables.nth(0)), detailHeaders(m))
        const names = await rows(tables.nth(0))
        assert.deepEqual(
          names.map((row) => row.filter((_, index) => index !== 3)),
          [
            [
              m.CodeListDetail.sponsor_pref_name,
              'Pine dosing frequency <pine>',
              m.RecordStates.draft,
              '0.2',
              '',
            ],
            [m.CodeListDetail.tpl_parameter, m._global.yes],
            [m.CodeListDetail.type, 'Standard'],
            [m.CodeListDetail.is_ordinal, m._global.no],
          ]
        )
        assert.match(names[0][3], dateLike(language, '2026年11月2日', 'Nov 2, 2026'))
        assert.deepEqual(await cellButtons(tables.nth(0)), [
          m.CodeListDetail.edit_sponsor_values,
          m.CodeListDetail.approve_sponsor_values_version,
          m.CodeListDetail.history,
        ])
        assert.deepEqual(await headers(tables.nth(1)), detailHeaders(m))
        const attributes = await rows(tables.nth(1))
        assert.deepEqual(
          attributes.map((row) => row.filter((_, index) => index !== 3)),
          [
            [
              m.CodeListDetail.codelist_name,
              'Pine Dosing Frequency <fir>',
              m.RecordStates.final,
              '1.0',
              '',
            ],
            [m.CodeListDetail.submission_value, 'PINEFRQ'],
            [m.CodeListDetail.nci_pref_name, 'Dosing Frequency'],
            [m.CodeListDetail.extensible, m._global.yes],
            [m.CodeListDetail.definition, 'How often pinetide is taken <oak>'],
          ]
        )
        assert.match(attributes[0][3], dateLike(language, '2026年11月3日', 'Nov 3, 2026'))
        assert.deepEqual(await cellButtons(tables.nth(1)), [
          m.CodeListDetail.new_attributes_version,
          m.CodeListDetail.history,
        ])
        assert.deepEqual(await headers(tables.nth(2)), [
          m.CodeListDetail.pair_type,
          m._global.library,
          m.CodeListDetail.submission_value,
          m.CodeListDetail.sponsor_pref_name,
          m.CodeListDetail.concept_id,
          m._global.actions,
        ])
        assert.deepEqual(await rows(tables.nth(2)), [
          [
            m.CodeListDetail.pair_type_codes,
            'Sponsor',
            'PINEFRQCD',
            'Pine dosing code <oak>',
            'CTCodelist_PINE_2',
            '',
          ],
        ])
        await expect(button(page, m.CodeListDetail.add_paired_codelist)).toBeEnabled()
        assert.deepEqual(await cellButtons(tables.nth(2)), [
          m.CodeListDetail.remove_paired_codelist,
        ])
      }
      assert.equal((await o.reads()).length, count)
      await expect(page.locator('.v-alert')).toHaveCount(0)

      // Approve the sponsor values, then start a new attributes version: each sends its request, says so in the
      // reader's language and shows the record as the server returns it.
      await o.setLanguage('ja')
      await button(tables.nth(0), JA.CodeListDetail.approve_sponsor_values_version).click()
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CodeListDetail.sponsor_values_approve_success }])
      await expect(tables.nth(0).locator('tbody tr').first()).toContainText(JA.RecordStates.final)
      await o.setLanguage('en')
      await button(tables.nth(1), EN.CodeListDetail.new_attributes_version).click()
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ msg: EN.CodeListDetail.new_attributes_version_success })
      assert.deepEqual(await o.writes(), [
        { name: 'approveNames:CTCodelist_PINE_1', data: null },
        { name: 'newAttributesVersion:CTCodelist_PINE_1', data: null },
      ])
      // The attributes' edit button keeps its name from before (the sponsor values wording).
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.deepEqual(await cellButtons(tables.nth(0)), [
          m.CodeListDetail.new_version,
          m.CodeListDetail.history,
        ])
        assert.deepEqual(await cellButtons(tables.nth(1)), [
          m.CodeListDetail.edit_sponsor_values,
          m.CodeListDetail.approve_attributes_version,
          m.CodeListDetail.history,
        ])
        await expect(tables.nth(1).locator('tbody tr').first()).toContainText('1.1')
      }

      // The two histories: titled with the code list as read, columns and Yes/No in the reader's language, no new
      // read on a language change.
      const history = page.locator('[data-cy="version-history-window"]')
      for (const [index, read, title, columns, cells] of [
        [
          0,
          'namesVersions:CTCodelist_PINE_1',
          (m) => m.CodeListDetail.names_history_title,
          (m) => [
            m.CodeListDetail.sponsor_pref_name,
            m.CodeListDetail.tpl_parameter,
            m.CodeListDetail.type,
            m.CodeListDetail.is_ordinal,
            m._global.status,
            m._global.version,
          ],
          (m) => [
            ['Pine dosing frequency <pine>', m._global.yes, 'Standard', m._global.no, m.RecordStates.draft, '0.2'],
            ['Pine dosing frequency', m._global.no, 'Standard', m._global.yes, m.RecordStates.draft, '0.1'],
          ],
        ],
        [
          1,
          'attributesVersions:CTCodelist_PINE_1',
          (m) => m.CodeListDetail.attributes_history_title,
          (m) => [
            m.CodeListDetail.codelist_name,
            m.CodeListDetail.submission_value,
            m.CodeListDetail.nci_pref_name,
            m.CodeListDetail.extensible,
            m._global.definition,
            m._global.status,
            m._global.version,
          ],
          (m) => [
            [
              'Pine Dosing Frequency <fir>',
              'PINEFRQ',
              'Dosing Frequency',
              m._global.yes,
              'How often pinetide is taken <oak>',
              m.RecordStates.final,
              '1.0',
            ],
          ],
        ],
      ]) {
        await o.setLanguage('ja')
        await button(tables.nth(index), JA.CodeListDetail.history).click()
        await expect(history).toBeVisible()
        await expect.poll(async () => (await o.reads()).at(-1)).toBe(read)
        const reads = await o.settled()
        for (const [, m] of LANGUAGES.concat([['ja', JA]])) {
          await o.setLanguage(m === JA ? 'ja' : 'en')
          await expect(history.locator('.dialog-title')).toHaveText(
            fill(title(m), { codelist: 'CTCodelist_PINE_1' })
          )
          const historyTable = history.locator('table')
          const shown = columns(m)
          await expect.poll(() => headers(historyTable)).toEqual([
            ...shown,
            m.HistoryTable.change_type,
            m._global.user,
            m.HistoryTable.start_date,
            m.HistoryTable.end_date,
          ])
          assert.deepEqual(
            (await rows(historyTable)).map((row) => row.slice(0, shown.length)),
            cells(m)
          )
        }
        assert.equal((await o.reads()).length, reads)
        await button(history, JA._global.close).click()
        await expect(history).toBeHidden()
      }

      // Remove the paired code list: the prompt in the reader's language; Cancel sends nothing, Continue sends
      // the removal and reads the pairs again.
      await o.setLanguage('ja')
      await button(tables.nth(2), JA.CodeListDetail.remove_paired_codelist).click()
      const ask = prompt(page)
      await expect(ask).toContainText(JA.CodeListDetail.remove_paired_codelist)
      await button(ask, JA._global.cancel).click()
      await expect(ask).toBeHidden()
      const before = (await o.writes()).length
      assert.equal(before, 2)
      await button(tables.nth(2), JA.CodeListDetail.remove_paired_codelist).click()
      await button(prompt(page), JA._global.continue).click()
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ msg: JA.CodeListDetail.remove_paired_codelist_success })
      assert.deepEqual((await o.writes()).slice(before), [
        {
          name: 'updatePaired:CTCodelist_PINE_1',
          data: { paired_codes_codelist_uid: null },
        },
      ])
      await expect.poll(async () => (await o.reads()).at(-1)).toBe('paired:CTCodelist_PINE_1')

      // Show terms opens the code list's terms page.
      await button(page, JA.CodelistTable.show_terms).click()
      await expect
        .poll(() => o.route())
        .toBe('/library/ct_catalogues/All/CTCodelist_PINE_1/terms')
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // Refused reads: the page says some details could not be loaded, in the reader's language.
      const r = await open('detailRefused')
      await r.settled()
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        await expect(r.page.locator('.v-alert')).toHaveText(
          exactly(m.Workspace.detail_unavailable)
        )
        assert.deepEqual(await headers(detailTables(r.page).nth(0)), detailHeaders(m))
      }
      assert.deepEqual(r.errors, [])
      await r.page.close()
    }
  )

  await t.test(
    'code list page dialogs: edit sponsor values, edit attributes and add a paired code list; named fields, messages and typed text follow the language',
    async () => {
      const o = await open('detail')
      const { page } = o
      const tables = detailTables(page)
      await expect.poll(async () => (await rows(tables.nth(2))).length).toBe(1)
      await o.settled()

      // Edit the sponsor values: the values as read, a required change description whose message follows the
      // language, typed text and focus kept.
      await o.setLanguage('ja')
      await button(tables.nth(0), JA.CodeListDetail.edit_sponsor_values).click()
      const form = dialog(page)
      await expect(textbox(form, JA.CodelistSponsorValuesForm.pref_name)).toHaveValue(
        'Pine dosing frequency <pine>'
      )
      await button(form, JA._global.save).click()
      let reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(
          m.CodelistSponsorValuesForm.title
        )
        await expect(button(form, m._global.online_help)).toBeVisible()
        await expect(textbox(form, m.CodelistSponsorValuesForm.pref_name)).toHaveValue(
          'Pine dosing frequency <pine>'
        )
        await expect(toggle(form, m.CodelistSponsorValuesForm.tpl_parameter)).toBeChecked()
        assert.equal(
          await chosen(combobox(form, m.CodelistAttributesForm.codelist_type)),
          'Standard'
        )
        await expect(toggle(form, m.CodelistAttributesForm.is_ordinal)).not.toBeChecked()
        await expect(
          messages(fieldOf(textbox(form, m.HistoryTable.change_description)))
        ).toHaveText(m._errors.required)
        await expect(button(form, m._global.cancel)).toBeVisible()
      }
      assert.equal((await o.reads()).length, reads)
      const name = () => textbox(form, EN.CodelistSponsorValuesForm.pref_name)
      await name().fill('Pine dosing frequency (rev) <pine>')
      await textbox(form, EN.HistoryTable.change_description).fill('Renamed for PINE <fir>')
      await name().focus()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const field = textbox(form, m.CodelistSponsorValuesForm.pref_name)
        await expect(field).toHaveValue('Pine dosing frequency (rev) <pine>')
        await expect(field).toBeFocused()
        await expect(messages(form)).toHaveCount(0)
      }
      assert.deepEqual(await o.writes(), [])
      await o.setLanguage('ja')
      await button(form, JA._global.save).click()
      await expect(form).toBeHidden()
      assert.deepEqual(await o.writes(), [
        {
          name: 'updateNames:CTCodelist_PINE_1',
          data: {
            name: 'Pine dosing frequency (rev) <pine>',
            template_parameter: true,
            codelist_type: 'Standard',
            is_ordinal: false,
            change_description: 'Renamed for PINE <fir>',
          },
        },
      ])
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CodelistSponsorValuesForm.update_success }])
      await expect(tables.nth(0).locator('tbody tr').first()).toContainText(
        'Pine dosing frequency (rev) <pine>'
      )

      // Edit the attributes (after starting a new version): the values as read, the required messages follow
      // the language, and the saved notice reads in the reader's language (it was a raw key before).
      await button(tables.nth(1), JA.CodeListDetail.new_attributes_version).click()
      await button(tables.nth(1), JA.CodeListDetail.edit_sponsor_values).click()
      await expect(form.locator('.dialog-title')).toHaveText(JA.CodelistAttributesForm.title)
      await textbox(form, JA.CodelistAttributesForm.name).fill('')
      await textbox(form, JA.CodelistAttributesForm.name).blur()
      reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(m.CodelistAttributesForm.title)
        await expect(button(form, m._global.online_help)).toBeVisible()
        await expect(
          messages(fieldOf(textbox(form, m.CodelistAttributesForm.name)))
        ).toHaveText(m._errors.required)
        await expect(textbox(form, m.CodelistAttributesForm.subm_value)).toHaveValue('PINEFRQ')
        await expect(textbox(form, m.CodelistAttributesForm.nci_pref_name)).toHaveValue(
          'Dosing Frequency'
        )
        await expect(toggle(form, m.CodelistAttributesForm.extensible)).toBeChecked()
        await expect(textbox(form, m.CodelistAttributesForm.definition)).toHaveValue(
          'How often pinetide is taken <oak>'
        )
        await expect(textbox(form, m.HistoryTable.change_description)).toHaveValue('')
      }
      assert.equal((await o.reads()).length, reads)
      await textbox(form, EN.CodelistAttributesForm.name).fill('Pine Dosing Frequency v2')
      await textbox(form, EN.HistoryTable.change_description).fill('New name')
      await o.setLanguage('ja')
      await button(form, JA._global.save).click()
      await expect(form).toBeHidden()
      assert.deepEqual((await o.writes()).slice(1), [
        { name: 'newAttributesVersion:CTCodelist_PINE_1', data: null },
        {
          name: 'updateAttributes:CTCodelist_PINE_1',
          data: {
            name: 'Pine Dosing Frequency v2',
            submission_value: 'PINEFRQ',
            nci_preferred_name: 'Dosing Frequency',
            extensible: true,
            definition: 'How often pinetide is taken <oak>',
            change_description: 'New name',
          },
        },
      ])
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ msg: JA.CodelistAttributesForm.update_success })

      // Add a paired code list: the steps, the code lists offered (each choice named by the code list as read) and
      // the pair type follow the language; the choices stay; the pair is sent as before.
      await button(page, JA.CodeListDetail.add_paired_codelist).click()
      const pair = dialog(page)
      await expect(pair.locator('.dialog-title')).toHaveText(JA.CodelistAddPairedForm.title)
      const choices = pair.locator('[data-cy="data-table"] table')
      await expect.poll(async () => (await rows(choices)).length).toBe(1)
      await radio(
        pair,
        fill(JA.TermsSelectionForm.select_codelist_row, { name: 'Pine route name <fir>' })
      ).check()
      reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(pair.locator('.dialog-title')).toHaveText(m.CodelistAddPairedForm.title)
        assert.deepEqual(await stepTitles(pair), [
          m.CodelistAddPairedForm.select_codelist,
          m.CodelistAddPairedForm.select_pair_type,
        ])
        await expect.poll(() => headers(choices)).toEqual([
          '',
          m.CodelistTermAddToCodelistsForm.concept_id,
          m.CodelistTermAddToCodelistsForm.sponsor_name,
          m._global.submission_value,
          m._global.definition,
        ])
        assert.deepEqual((await rows(choices)).map((row) => row.slice(1)), [
          ['CTCodelist_PINE_3', 'Pine route name <fir>', 'PINERTE', 'Route of pinetide'],
        ])
        await expect(
          radio(pair, fill(m.TermsSelectionForm.select_codelist_row, { name: 'Pine route name <fir>' }))
        ).toBeChecked()
      }
      assert.equal((await o.reads()).length, reads)
      await button(currentStep(pair), EN._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(radiogroup(pair, m.CodeListDetail.pair_type)).toBeVisible()
        await expect(radio(pair, m.CodelistAddPairedForm.pair_type_names)).toBeChecked()
        await expect(radio(pair, m.CodelistAddPairedForm.pair_type_codes)).not.toBeChecked()
      }
      await radio(pair, EN.CodelistAddPairedForm.pair_type_codes).check()
      await o.setLanguage('ja')
      await expect(radio(pair, JA.CodelistAddPairedForm.pair_type_codes)).toBeChecked()
      await button(currentStep(pair), JA._global.save).click()
      await expect(pair).toBeHidden()
      assert.deepEqual((await o.writes()).at(-1), {
        name: 'updatePaired:CTCodelist_PINE_1',
        data: { paired_codes_codelist_uid: 'CTCodelist_PINE_3' },
      })
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ msg: JA.CodelistAddPairedForm.add_success })
      await expect.poll(async () => (await o.reads()).at(-1)).toBe('paired:CTCodelist_PINE_1')
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )

  const termColumns = (m) => [
    '',
    m._global.order,
    m.CodelistTermsView.submission_value,
    m.CodelistTermsView.added_date,
    m.CodelistTermsView.removed_date,
    m._global.library,
    m.CodelistTermsView.sponsor_name,
    m.CodelistTermsView.name_status,
    m.CodelistTermsView.name_date,
    m.CtCatalogueTable.concept_id,
    m.CtCatalogueTable.nci_pref_name,
    m._global.definition,
    m.CodelistTermDetail.algorithm,
    m.CodelistTermsView.attr_status,
    m.CodelistTermsView.attr_date,
  ]
  const termsTitle = (m) =>
    fill(m.CodelistTermsView.page_title, {
      name: 'Pine Dosing Frequency <fir>',
      codelist: 'CTCodelist_PINE_1',
      submission_value: 'PINEFRQ',
    })
  // The add term button's tooltip, as before: the dialog title's message drawn without the code list's name.
  const addTermTitle = (m) => fill(m.CodelistTermCreationForm.title, { codelist: '' })
  const termsRead = (removed) =>
    'terms:CTCodelist_PINE_1:' + JSON.stringify({ removed })

  await t.test(
    'code list terms page: the title, the code list summary, the term list, its row actions and histories, remove, removed terms and refused reads',
    async () => {
      const o = await open('terms')
      const { page } = o
      const table = dataTable(page)
      await expect.poll(async () => (await rows(table)).length).toBe(2)
      const count = await o.settled()
      // The page reads the code list's attributes for its title; the list reads the code list and its terms.
      assert.deepEqual((await o.reads()).sort(), [
        'attributes:CTCodelist_PINE_1',
        'attributes:CTCodelist_PINE_1',
        'names:CTCodelist_PINE_1',
        termsRead(false),
      ])
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(page.locator('.page-title')).toHaveText(exactly(termsTitle(m)))
        await expect(button(page, m.CodelistSummary.title)).toBeVisible()
        await expect(button(page, addTermTitle(m))).toBeEnabled()
        await expect(toggle(page, m.CodelistTermsView.show_removed)).not.toBeChecked()
        await expect.poll(() => headers(table)).toEqual(termColumns(m))
        const cells = await rows(table)
        assert.deepEqual(
          cells.map((row) => row.filter((_, index) => ![3, 8, 14].includes(index))),
          [
            [
              '',
              '1',
              'QD',
              m._global.date_null,
              'Sponsor',
              'Once daily <pine>',
              m.RecordStates.final,
              '',
              'Once Daily',
              'Taken once each day <oak>',
              'Once in 24 hours <pine>',
              m.RecordStates.draft,
            ],
            [
              '',
              '2',
              'BID',
              cells[1][4],
              'CDISC',
              'Twice daily',
              m.RecordStates.final,
              'C64496',
              'Twice Daily <fir>',
              'Two times per day',
              '',
              m.RecordStates.final,
            ],
          ]
        )
        // Dates in the reader's language: the added date relative to now, the others as dates.
        assert.match(cells[0][3], language === 'ja' ? /前$/ : /ago$/)
        assert.match(cells[1][4], dateLike(language, '2026年11月20日', 'Nov 20, 2026'))
        assert.match(cells[0][8], dateLike(language, '2026年11月4日', 'Nov 4, 2026'))
        assert.match(cells[0][14], dateLike(language, '2026年11月5日', 'Nov 5, 2026'))
        await button(page, m._global.actions).first().click()
        await expect(menuItems(page)).toHaveText([
          m.CodelistTermTable.edit,
          m.CtCatalogueTable.remove_term,
          m.CodelistTermTable.open_sponsor_history,
          m.CodelistTermTable.open_ct_history,
        ])
        await closeMenu(page)
      }
      assert.equal((await o.reads()).length, count)

      // The code list summary: labels in the reader's language, values as read.
      await button(page, EN.CodelistSummary.title).click()
      const summary = page.locator('.v-expansion-panel-text')
      await expect(summary.locator('[data-cy="Concept ID"]')).toHaveText(
        exactly('CTCodelist_PINE_1')
      )
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(summary.locator('.v-label')).toHaveText([
          m.CodelistSummary.concept_id,
          m._global.name,
          m._global.label,
          m._global.definition,
          m._global.library,
          m.CtCatalogueTable.template_parameter,
          m.CtCatalogueTable.extensible,
          m.CodeListDetail.is_ordinal,
        ])
        for (const [hook, value] of [
          ['Name', 'Pine Dosing Frequency <fir>'],
          ['Label', 'Pine dosing frequency <pine>'],
          ['Definition', 'How often pinetide is taken <oak>'],
          ['Library', 'Sponsor'],
          ['Template parameter', m._global.yes],
          ['Extensible', m._global.yes],
          ['Ordinal', m._global.no],
        ])
          await expect(summary.locator(`[data-cy="${hook}"]`)).toHaveText(exactly(value))
      }
      assert.equal((await o.reads()).length, count)

      // The two histories of a term: titled with the term as read, columns in the reader's language, no new read
      // on a language change.
      const history = page.locator('[data-cy="version-history-window"]')
      for (const [action, read, title, columns, cells] of [
        [
          (m) => m.CodelistTermTable.open_sponsor_history,
          'termNamesVersions:CTTerm_PINE_QD',
          (m) => m.CodelistTermTable.history_label_name,
          (m) => [
            m.CodeListDetail.sponsor_pref_name,
            m.CodelistTermDetail.sentence_case_name,
            m.CodelistTermDetail.order,
            m._global.status,
            m._global.version,
          ],
          (m) => ['Once daily <pine>', 'once daily', '1', m.RecordStates.final, '1.0'],
        ],
        [
          (m) => m.CodelistTermTable.open_ct_history,
          'termAttributesVersions:CTTerm_PINE_QD',
          (m) => m.CodelistTermTable.history_label_attributes,
          (m) => [
            m.CodelistTermDetail.concept_id,
            m.CodeListDetail.nci_pref_name,
            m._global.definition,
            m.CodelistTermDetail.algorithm,
            m._global.status,
            m._global.version,
          ],
          (m) => ['', 'Once Daily', 'Taken once each day <oak>', 'Once in 24 hours <pine>', m.RecordStates.draft, '0.1'],
        ],
      ]) {
        await o.setLanguage('ja')
        await button(page, JA._global.actions).first().click()
        await menuItems(page).filter({ hasText: exactly(action(JA)) }).click()
        await expect(history).toBeVisible()
        await expect.poll(async () => (await o.reads()).at(-1)).toBe(read)
        const reads = await o.settled()
        for (const [language, m] of LANGUAGES) {
          await o.setLanguage(language)
          await expect(history.locator('.dialog-title')).toHaveText(
            fill(title(m), { term: 'CTTerm_PINE_QD' })
          )
          const historyTable = history.locator('table')
          const shown = columns(m)
          await expect.poll(() => headers(historyTable)).toEqual([
            ...shown,
            m.HistoryTable.change_type,
            m._global.user,
            m.HistoryTable.start_date,
            m.HistoryTable.end_date,
          ])
          assert.deepEqual(
            (await rows(historyTable)).map((row) => row.slice(0, shown.length)),
            [cells(m)]
          )
        }
        assert.equal((await o.reads()).length, reads)
        await button(history, EN._global.close).click()
        await expect(history).toBeHidden()
      }

      // Remove a term: the request, the notice in the reader's language and a new read of the list.
      await o.setLanguage('ja')
      await button(page, JA._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(JA.CtCatalogueTable.remove_term) })
        .click()
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CodelistTermCreationForm.remove_success }])
      assert.deepEqual(await o.writes(), [
        { name: 'removeTerm:CTCodelist_PINE_1:CTTerm_PINE_QD', data: null },
      ])
      await expect.poll(async () => (await o.reads()).at(-1)).toBe(termsRead(false))
      // Show removed terms: the list is read again with removed terms; the switch stays on through a language
      // change.
      await toggle(page, JA.CodelistTermsView.show_removed).check()
      await expect.poll(async () => (await o.reads()).at(-1)).toBe(termsRead(true))
      const reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(toggle(page, m.CodelistTermsView.show_removed)).toBeChecked()
      }
      assert.equal((await o.reads()).length, reads)
      // View or edit details opens the term's page.
      await button(page, EN._global.actions).first().click()
      await menuItems(page)
        .filter({ hasText: exactly(EN.CodelistTermTable.edit) })
        .click()
      await expect.poll(() => o.route()).toBe('/terms/CTTerm_PINE_QD')
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()

      // A refused term list: the notice, the server's reason as read and a retry.
      const r = await open('termsRefused')
      await r.settled()
      const alert = r.page.locator('.v-alert[role="alert"]')
      for (const [language, m] of LANGUAGES) {
        await r.setLanguage(language)
        await expect(alert.locator('p').first()).toHaveText(m.CodelistTermTable.read_failed)
        await expect(alert.locator('p').nth(1)).toHaveText('Refused for PS-PINE-204 <oak>')
        await expect(button(alert, m._global.retry)).toBeVisible()
        await expect(r.page.locator('.v-skeleton-loader')).toHaveCount(0)
        await expect(r.page.locator('.page-title')).toHaveText(exactly(termsTitle(m)))
      }
      await r.setFlag('refuseTerms', false)
      await button(alert, EN._global.retry).click()
      await expect(alert).toHaveCount(0)
      await expect.poll(async () => (await rows(dataTable(r.page))).length).toBe(2)
      assert.deepEqual(r.errors, [])
      await r.page.close()

      // The code list's attributes refused: the title names the code list by its ID, the list says some details
      // could not be loaded, and the terms are listed.
      const u = await open('termsUnread')
      await u.settled()
      for (const [language, m] of LANGUAGES) {
        await u.setLanguage(language)
        await expect(u.page.locator('.page-title')).toHaveText(
          exactly(
            fill(m.CodelistTermsView.page_title_unread, {
              codelist: 'CTCodelist_PINE_1',
            })
          )
        )
        await expect(u.page.locator('.v-alert')).toHaveText(
          exactly(m.Workspace.detail_unavailable)
        )
        await expect.poll(() => headers(dataTable(u.page))).toEqual(termColumns(m))
      }
      assert.equal((await rows(dataTable(u.page))).length, 2)
      assert.deepEqual(u.errors, [])
      await u.page.close()
    }
  )

  await t.test(
    'code list terms page: the add term wizard, adding existing terms and creating a new one; steps, named fields, messages and typed text follow the language',
    async () => {
      const o = await open('terms')
      const { page } = o
      await expect.poll(async () => (await rows(dataTable(page))).length).toBe(2)
      await o.settled()
      await o.setLanguage('ja')
      const title = (m) =>
        fill(m.CodelistTermCreationForm.title, {
          codelist: 'Pine dosing frequency <pine>',
        })
      await button(page, addTermTitle(JA)).click()
      const form = dialog(page)
      // The code list's name is drawn as read (it was escaped twice before: '&lt;pine&gt;').
      await expect(form.locator('.dialog-title')).toHaveText(title(JA))
      const selectSteps = (m) => [
        m.CodelistTermCreationForm.creation_mode_label,
        m.CodelistTermCreationForm.select_term_label,
        m.CodelistTermCreationForm.order_and_submval_label,
      ]
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(form.locator('.dialog-title')).toHaveText(title(m))
        assert.deepEqual(await stepTitles(form), selectSteps(m))
        await expect(
          radiogroup(form, m.CodelistTermCreationForm.creation_mode_label)
        ).toBeVisible()
        await expect(radio(form, m.CodelistTermCreationForm.select_mode)).toBeChecked()
        await expect(radio(form, m.CodelistTermCreationForm.create_mode)).not.toBeChecked()
      }

      // Existing terms: the columns in the reader's language, each term's submission values listed as read.
      await button(currentStep(form), EN._global.continue).click()
      const choices = currentStep(form).locator('[data-cy="data-table"] table')
      await expect.poll(async () => (await rows(choices)).length).toBe(1)
      let reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect.poll(async () => (await headers(choices)).slice(1)).toEqual([
          m.CodelistTermCreationForm.concept_id,
          m.CodelistTermCreationForm.submission_value,
          m.CodelistTermCreationForm.sponsor_name,
          m.CodelistTermCreationForm.nci_pref_name,
          m._global.definition,
        ])
        assert.deepEqual((await rows(choices)).map((row) => row.slice(1)), [
          [
            'C64525',
            '● QOD ● Q2D <pine>',
            'Every other day <fir>',
            'Every Other Day',
            'Every second day <oak>',
          ],
        ])
        assert.deepEqual(await stepTitles(form), selectSteps(m))
      }
      assert.equal((await o.reads()).length, reads)
      // Saving with no term chosen says so in the reader's language and sends nothing.
      await button(currentStep(form), EN._global.continue).click()
      await o.setLanguage('ja')
      await button(currentStep(form), JA._global.save).click()
      await expect
        .poll(() => o.notices())
        .toEqual([{ msg: JA.CodelistTermCreationForm.no_selection, type: 'error' }])
      assert.deepEqual(await o.writes(), [])
      // Choose the term, then give its order: the submission value offered first is chosen; typed text, the
      // choice and focus stay through a language change.
      await button(currentStep(form), JA._global.previous).click()
      await choices.locator('tbody input[type="checkbox"]').first().check()
      await button(currentStep(form), JA._global.continue).click()
      const step = currentStep(form)
      await expect(step).toContainText('Every other day <fir>')
      await expect(step).toContainText('C64525')
      await textbox(step, JA._global.order).fill('3')
      await textbox(step, JA._global.order).focus()
      reads = await o.settled()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        assert.equal(await chosen(combobox(step, m._global.submission_value)), 'QOD')
        await expect(textbox(step, m._global.order)).toHaveValue('3')
        await expect(textbox(step, m._global.order)).toBeFocused()
        assert.deepEqual(await stepTitles(form), selectSteps(m))
      }
      assert.equal((await o.reads()).length, reads)
      await button(step, EN._global.save).click()
      await expect(form).toBeHidden()
      assert.deepEqual(await o.writes(), [
        {
          name: 'addTerm:CTCodelist_PINE_1',
          data: { term_uid: 'CTTerm_PINE_QOD', submission_value: 'QOD', order: '3' },
        },
      ])
      await expect
        .poll(async () => (await o.notices()).at(-1))
        .toEqual({ msg: EN.CodelistTermCreationForm.add_success })
      await expect.poll(async () => (await o.reads()).at(-1)).toBe(termsRead(false))

      // A new sponsor term: its names, attributes, order and submission value; required and sentence case
      // messages follow the language. The wizard reopens fresh on its first way (the dialog drops its content
      // once closed, as before); the way chosen then stays checked through a language change.
      await o.setLanguage('ja')
      await button(page, addTermTitle(JA)).click()
      await expect(form).toBeVisible()
      const createSteps = (m) => [
        m.CodelistTermCreationForm.creation_mode_label,
        m.CodelistTermCreationForm.create_sponsor_name,
        m.CodelistTermCreationForm.create_term_attributes,
        m.CodelistTermCreationForm.order_and_submval_label,
      ]
      await expect(radio(form, JA.CodelistTermCreationForm.select_mode)).toBeChecked()
      assert.deepEqual(await stepTitles(form), selectSteps(JA))
      await radio(form, JA.CodelistTermCreationForm.create_mode).check()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(radio(form, m.CodelistTermCreationForm.create_mode)).toBeChecked()
        await expect(radio(form, m.CodelistTermCreationForm.select_mode)).not.toBeChecked()
        assert.deepEqual(await stepTitles(form), createSteps(m))
      }
      await o.setLanguage('ja')
      await button(currentStep(form), JA._global.continue).click()
      await button(currentStep(form), JA._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = currentStep(form)
        assert.deepEqual(await stepTitles(form), createSteps(m))
        assert.equal(await chosen(combobox(s, m.CodelistTermCreationForm.library)), 'Sponsor')
        for (const label of [
          m.CodelistTermCreationForm.sponsor_pref_name,
          m.CodelistTermCreationForm.sponsor_sentence_case_name,
        ])
          await expect(messages(fieldOf(textbox(s, label)))).toHaveText(m._errors.required)
      }
      const prefName = (m) =>
        textbox(currentStep(form), m.CodelistTermCreationForm.sponsor_pref_name)
      const sentenceCase = (m) =>
        textbox(currentStep(form), m.CodelistTermCreationForm.sponsor_sentence_case_name)
      await prefName(EN).fill('Every Third Day <pine>')
      await expect(sentenceCase(EN)).toHaveValue('every third day <pine>')
      await sentenceCase(EN).fill('every fourth day')
      await sentenceCase(EN).blur()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        await expect(prefName(m)).toHaveValue('Every Third Day <pine>')
        await expect(messages(fieldOf(sentenceCase(m)))).toHaveText(m._errors.identical_name)
      }
      await sentenceCase(EN).fill('every third day <pine>')
      await button(currentStep(form), EN._global.continue).click()
      await button(currentStep(form), EN._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = currentStep(form)
        await expect(textbox(s, m.CodelistTermCreationForm.concept_id)).toBeVisible()
        await expect(textbox(s, m.CodelistTermCreationForm.nci_pref_name)).toBeVisible()
        await expect(
          messages(fieldOf(textbox(s, m.CodelistTermCreationForm.definition)))
        ).toHaveText(m._errors.required)
      }
      await textbox(currentStep(form), EN.CodelistTermCreationForm.definition).fill(
        'Every third day <oak>'
      )
      await textbox(currentStep(form), EN.CodelistTermCreationForm.nci_pref_name).fill(
        'Every Three Days'
      )
      await button(currentStep(form), EN._global.continue).click()
      for (const [language, m] of LANGUAGES) {
        await o.setLanguage(language)
        const s = currentStep(form)
        await expect(textbox(s, m.CodelistTermCreationForm.submission_value)).toBeVisible()
        await expect(textbox(s, m.CodelistTermCreationForm.order)).toBeVisible()
        await expect(button(s, m._global.save)).toBeVisible()
      }
      await textbox(currentStep(form), EN.CodelistTermCreationForm.submission_value).fill('Q3D')
      await textbox(currentStep(form), EN.CodelistTermCreationForm.order).fill('4')
      await o.setLanguage('ja')
      await button(currentStep(form), JA._global.save).click()
      await expect(form).toBeHidden()
      assert.deepEqual((await o.writes()).slice(1), [
        {
          name: 'createTerm',
          data: {
            catalogue_names: ['PINE CT <oak>'],
            library_name: 'Sponsor',
            nci_preferred_name: 'Every Three Days',
            definition: 'Every third day <oak>',
            sponsor_preferred_name: 'Every Third Day <pine>',
            sponsor_preferred_name_sentence_case: 'every third day <pine>',
            codelists: [
              { codelist_uid: 'CTCodelist_PINE_1', submission_value: 'Q3D', order: '4' },
            ],
          },
        },
      ])
      // The new term's page opens; both the wizard and the list say the term was added.
      await expect.poll(() => o.route()).toBe('/terms/CTTerm_PINE_NEW')
      assert.deepEqual((await o.notices()).slice(2), [
        { msg: JA.CodelistTermCreationForm.add_success },
        { msg: JA.CodelistTermCreationForm.add_success },
      ])
      assert.equal(await o.injected(), 0)
      assert.deepEqual(o.errors, [])
      await page.close()
    }
  )
})


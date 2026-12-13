import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, createServerModuleRunner } from 'vite'
import vue from '@vitejs/plugin-vue'
import { helpLanguageLink } from '../src/locales/language.js'

test('Help links send only the UI language to configured web pages', () => {
  assert.equal(
    helpLanguageLink('/doc/guides/visits.html?study=fake&ui=en#new', 'ja'),
    '/doc/guides/visits.html?ui=ja#new'
  )
  for (const invalid of [
    undefined,
    '//other.invalid',
    'javascript:void(0)',
    'https://user:secret@example.invalid',
  ]) {
    assert.equal(helpLanguageLink(invalid, 'ja'), undefined)
  }
})

// Owner decision, 11 December 2026: English is the default and nobody sees Japanese without choosing it. The
// interface language is the Command Center launch hand-off, then the stored preference, then English; the browser's
// language is never followed, nor is it in a relative date ("3 hours ago"). This runs the real start-up path (the
// i18n plugin and the app store's initialize, then the date filter) with typed doubles for the preferences API and
// the store's other dependencies. Each start is a fresh module runner, as a page load is.
const root = fileURLToPath(new URL('../', import.meta.url))
const src = posix.join(root.replace(/\\/g, '/'), 'src')
const HAND_OFF = 'accuratrials.uiLocale'

// The preferences API reads and writes one synthetic account on the fake backend of the running scenario.
const hiddenDialog = 'export default { render: () => null }'
const doubles = {
  'components/layout/AboutPage.vue': hiddenDialog,
  'components/layout/BackgroundJobsDialog.vue': hiddenDialog,
  'components/tools/ConfirmDialog.vue': hiddenDialog,
  'components/studies/StudyQuickSelectForm.vue': hiddenDialog,
  'views/user/UserPreferences.vue': hiddenDialog,
  'composables/accessGuard':
    'export const useAccessGuard = () => ({checkPermission: () => true})',
  'stores/auth':
    'export const useAuthStore = () => ({identityResolved:true, userInfo:{name:"Test user", roles:[]}})',
  'fixture-login': `import { createSSRApp, h } from 'vue'
    import { renderToString } from 'vue/server-renderer'
    import { routerKey } from 'vue-router'
    import plugin from '@/plugins/i18n'
    import DemoLogin from '@/demo/DemoLoginPage.vue'
    import Login from '@/views/LoginPage.vue'
    import AuthCallback from '@/views/AuthCallback.vue'
    export function renderLogin(page, state = {}) {
      const component = { demo: DemoLogin, login: Login, callback: AuthCallback }[page]
      const app = createSSRApp(page === 'callback'
        ? { ...component, data: () => ({ ...component.data(), ...state }) }
        : component)
      app.use(plugin)
      app.provide(routerKey, {})
      app.component('v-container', {setup(_, {slots}) {return () => h('main', slots.default?.())}})
      app.component('v-alert', {setup(_, {attrs}) {return () => h('div', attrs.text)}})
      return renderToString(app)
    }
    export async function callback(oauthLoginCallback) {
      const redirects = []
      const state = {
        ...AuthCallback.data(), $auth: { oauthLoginCallback },
        $router: { push: route => redirects.push(route) },
      }
      await AuthCallback.mounted.call(state)
      return {failed: state.failed, redirects}
    }`,
  'fixture-topbar': `import { createSSRApp, h } from 'vue'
    import { renderToString } from 'vue/server-renderer'
    import { routerKey } from 'vue-router'
    import plugin from '@/plugins/i18n'
    import TopBar from '@/components/layout/TopBar.vue'
    export async function renderBar() {
      // Render the real top bar and collect its actions. No Vuetify layout or network.
      const actions = new Map()
      const links = new Map()
      const messages = []
      const app = createSSRApp(TopBar)
      app.use(plugin)
      app.provide(routerKey, {})
      app.provide('roles', {})
      app.provide('notificationHub', {add: message => messages.push(message)})
      const config = {
        OAUTH_ENABLED: true,
        API_BASE_URL: 'https://api.invalid/api/',
        DOC_BASE_URL: '/doc/',
      }
      app.provide('$config', config)
      app.config.globalProperties.$config = config
      for (const name of ['v-app-bar','v-app-bar-nav-icon','v-btn','v-icon','v-toolbar-items','v-spacer','v-menu','v-list','v-list-item','v-list-item-title','v-list-item-subtitle','v-dialog','v-divider']) {
        app.component(name, {inheritAttrs:false, setup(_, {attrs,slots}) {
          if (attrs['data-cy']) actions.set(attrs['data-cy'],attrs.onClick)
          if (attrs.href) links.set(attrs['data-cy'], attrs)
          return () => h('div', {}, slots.default?.())
        }})
      }
      return {html: await renderToString(app), actions, messages, links}
    }`,
  'api/preferences': `export default {
    getUserPreferences: () => globalThis.osbPreferenceBackend.get(),
    updateUserPreferences: (payload) => globalThis.osbPreferenceBackend.update(payload),
  }`,
  'api/libraries':
    'export default { getEditable: async () => ({ data: { items: [] } }) }',
  'plugins/vuetify': `export const DEFAULT_THEME = 'NNCustomLightTheme'
    export const THEME_NAMES = ['NNCustomLightTheme']
    export function setApplicationTheme() {}`,
  'utils/generalUtils':
    'export const getAppEnv = () => null; export default { extractStudyUidFromUrl: () => null }',
  'stores/studies-general': `import { defineStore } from 'pinia'
    export const useStudiesGeneralStore = defineStore('studiesGeneral', {
      state: () => ({ selectedStudy: null }),
      actions: { async initialize() {} },
    })`,
  'fixture-start': `import { createPinia, setActivePinia } from 'pinia'
    import { Settings } from 'luxon'
    import { i18n } from '@/plugins/i18n'
    import { useAppStore } from '@/stores/app'
    import preferencesApi from '@/api/preferences'
    import filters from '@/filters'
    export async function start() {
      const startup = i18n.locale.value
      setActivePinia(createPinia())
      const store = useAppStore()
      await store.initialize()
      return { startup, store, i18n, preferencesApi, filters, Settings }
    }`,
}

function doubleFor(id, importer) {
  let path = id.replace(/\\/g, '/')
  if (path.startsWith('@/')) path = posix.join(src, path.slice(2))
  else if (path.startsWith('/src/')) path = posix.join(src, path.slice(5))
  else if (path.startsWith('.') && importer)
    path = posix.join(posix.dirname(importer.replace(/\\/g, '/')), path)
  if (!path.startsWith(src + '/')) return undefined
  const name = path.slice(src.length + 1).replace(/\.(js|mjs)$/, '')
  return Object.hasOwn(doubles, name) ? name : undefined
}

// Synthetic accounts: the global default, then the account's own values, as the API merges them.
function backend({
  global = { language: 'en' },
  user = {},
  fail = false,
} = {}) {
  const writes = []
  const read = () => ({
    data: {
      preferences: { rows_per_page: 10, ...global, ...user },
      overrides: Object.fromEntries(
        Object.keys(user).map((key) => [key, global[key]])
      ),
    },
  })
  return {
    writes,
    get: async () => {
      if (fail) throw new Error('preferences unavailable')
      return read()
    },
    update: async (payload) => {
      writes.push(payload)
      Object.assign(user, payload)
      return read()
    },
  }
}

function storage(map) {
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  }
}

const hoursAgo = (hours) =>
  new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()

// The page's lang follows the language through Vue's scheduler: let queued watchers run.
const settled = () => new Promise((resolve) => setImmediate(resolve))

const GLOBALS = [
  'navigator',
  'window',
  'document',
  'sessionStorage',
  'localStorage',
  'osbPreferenceBackend',
]

// One browser: its language preference, this tab's session storage (where a hand-off waits) and the page.
function browser(languages, session = new Map()) {
  const page = {
    documentElement: { lang: '' },
    location: { pathname: '/' },
    // Vue's DOM runtime makes one template element when it is first imported.
    createElement: () => ({ content: {} }),
  }
  const values = {
    navigator: { language: languages[0], languages },
    // vue-i18n times message resolution through window.performance when a window exists.
    window: { sessionStorage: storage(session), performance },
    document: page,
    sessionStorage: storage(session),
    localStorage: storage(new Map()),
  }
  for (const [name, value] of Object.entries(values))
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    })
  return { page, session }
}

test('the interface starts in English unless the reader chose Japanese', async (t) => {
  const saved = Object.fromEntries(
    GLOBALS.map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ])
  )
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-language-default-'))
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    publicDir: false,
    logLevel: 'error',
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: {
      alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      vue(),
      {
        name: 'language-default-doubles',
        enforce: 'pre',
        resolveId(id, importer) {
          const name = doubleFor(id, importer)
          if (name) return '\0double:' + name
        },
        load(id) {
          if (id.startsWith('\0double:'))
            return doubles[id.slice('\0double:'.length)]
        },
      },
    ],
  })
  const runners = []
  t.after(async () => {
    for (const runner of runners) await runner.close()
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  })
  // A page load: a fresh module runner evaluates the i18n plugin (which takes the hand-off) and the store again.
  async function load(account) {
    // A replacement page releases the previous module runner and its Vite listeners.
    await runners.pop()?.close()
    globalThis.osbPreferenceBackend = account
    const runner = createServerModuleRunner(server.environments.ssr, {
      hmr: false,
    })
    runners.push(runner)
    const { start } = await runner.import('/src/fixture-start.js')
    return {
      ...(await start()),
      topbar: () => runner.import('/src/fixture-topbar.js'),
      login: () => runner.import('/src/fixture-login.js'),
    }
  }
  const english = 'My Preferences'
  const japanese = '個人設定'
  // A side menu entry is worded when it is drawn: the Study Data Suppliers entry follows the chosen language.
  const catalog = (language) =>
    JSON.parse(
      readFileSync(
        new URL(`../src/locales/${language}/app.json`, import.meta.url),
        'utf8'
      )
    )
  const suppliersEntry = (loaded) =>
    loaded.store.findMenuItemPath('Studies', 'StudyDataSuppliers')[1]?.title

  await t.test(
    'a browser preferring Japanese, with nothing chosen and no hand-off, reads English',
    async (t) => {
      const cases = [
        ['the global default is English', backend()],
        ['no language is stored at all', backend({ global: {} })],
        ['the preferences cannot be read', backend({ fail: true })],
      ]
      for (const [name, account] of cases) {
        const { page } = browser(['ja-JP', 'ja'])
        const logged = t.mock.method(console, 'error', () => {})
        const { startup, i18n, filters, Settings } = await load(account)
        const errors = logged.mock.callCount()
        logged.mock.restore()
        assert.equal(startup, 'en', name)
        assert.equal(i18n.locale.value, 'en', name)
        assert.equal(page.documentElement.lang, 'en', name)
        assert.equal(i18n.t('UserPreferencesView.title'), english, name)
        assert.equal(account.writes.length, 0, name)
        assert.equal(errors, name.includes('cannot') ? 1 : 0, name)
        // A date given no locale takes luxon's default, then the browser's own: stand in a Japanese one.
        Settings.defaultLocale = 'ja-JP'
        try {
          assert.equal(filters.dateRelative(hoursAgo(3)), '3 hours ago', name)
        } finally {
          Settings.defaultLocale = undefined
        }
      }
    }
  )

  await t.test(
    'sign-in pages reword the controls without changing demo permissions or exposing a provider failure',
    async () => {
      const account = backend()
      const { session } = browser(['en'])
      const { login, store } = await load(account)
      const { renderLogin, callback } = await login()
      const english = await renderLogin('demo')
      assert.match(english, /Demo sign-in/)
      assert.match(await renderLogin('login'), /Loading/)
      const codes = (html) =>
        Array.from(
          html.matchAll(/value="((?:Study|Library|Admin)\.[^"]+)"/g),
          (match) => match[1]
        )
      assert.equal(codes(english).length, 6)
      const next = { name: 'Study', params: { study_id: 'SYN-試験' } }
      session.set('next', next.name)
      session.set('nextParams', JSON.stringify(next.params))
      const failure = await callback(async () => {
        throw { response: { data: { error_description: 'private details' } } }
      })
      assert.deepEqual(failure, { failed: true, redirects: [] })
      assert.match(
        await renderLogin('callback', failure),
        /Sign-in could not be completed/
      )
      await store.selectInterfaceLanguage('ja', false)
      assert.match(await renderLogin('login'), /読み込み中/)
      const japanese = await renderLogin('demo')
      for (const label of [
        'デモにログイン',
        '試験編集者',
        'ライブラリの閲覧',
        '管理設定の編集',
      ])
        assert.ok(japanese.includes(label), label)
      assert.deepEqual(codes(japanese), codes(english))
      const alert = await renderLogin('callback', failure)
      assert.match(alert, /ログインできませんでした/)
      assert.doesNotMatch(alert, /private details/)
      assert.match(await renderLogin('callback'), /ログイン処理中/)
      assert.equal(
        (
          await callback(() => {
            throw new Error('offline')
          })
        ).failed,
        true
      )
      assert.deepEqual(await callback(async () => {}), {
        failed: false,
        redirects: [next],
      })
      assert.equal(session.has('nextParams'), false)
      assert.deepEqual(account.writes, [])
    }
  )

  await t.test(
    'the rendered top bar rewords navigation and retains the active language on a failed save',
    async () => {
      const account = backend()
      browser(['en-US'])
      const { topbar, i18n, store } = await load(account)
      store.helpPath = 'visits.html#new'
      const { renderBar } = await topbar()
      const first = await renderBar()
      assert.equal(
        first.links.get('topbar-documentation-portal').href,
        '/doc/?ui=en'
      )
      assert.match(first.html, /日本語/)
      assert.match(first.html, /Studies/)
      await first.actions.get('topbar-language')()
      assert.equal(i18n.locale.value, 'ja')
      const next = await renderBar()
      for (const [menu, target] of [
        ['topbar-api', 'https://api.invalid/api/?ui=ja'],
        ['topbar-documentation-portal', '/doc/?ui=ja'],
        ['topbar-user-guide', '/doc/guides/visits.html?ui=ja#new'],
      ]) {
        const link = next.links.get(menu)
        assert.equal(link.href, target)
        assert.equal(link.rel, 'noopener noreferrer')
        assert.equal(link.referrerpolicy, 'no-referrer')
      }
      for (const label of ['English', '試験', 'ライブラリ', '管理'])
        assert.ok(next.html.includes(label), label)
      assert.deepEqual(account.writes, [{ language: 'ja' }])
      account.update = async () => {
        throw new Error('unavailable')
      }
      await next.actions.get('topbar-language')()
      assert.equal(i18n.locale.value, 'en')
      assert.deepEqual(next.messages, [
        { type: 'error', msg: 'Failed to save preferences' },
      ])
    }
  )

  await t.test(
    'top bar updates only language, persists signed-in choices and retains the page on failure',
    async () => {
      const account = backend({ user: { rows_per_page: 37 } })
      const { page } = browser(['ja-JP'])
      const { store, i18n } = await load(account)
      await store.selectInterfaceLanguage('ja', true)
      await settled()
      assert.equal(page.documentElement.lang, 'ja')
      assert.equal(i18n.t('_global.studies'), '試験')
      assert.equal(store.rowsPerPage, 37)
      assert.deepEqual(account.writes, [{ language: 'ja' }])
      const second = await load(account)
      assert.equal(second.i18n.locale.value, 'ja')
      account.update = async () => {
        throw new Error('unavailable')
      }
      await assert.rejects(
        second.store.selectInterfaceLanguage('en', true),
        /unavailable/
      )
      assert.equal(second.store.savingLanguage, false)
      assert.equal(second.i18n.locale.value, 'en')
      assert.equal(second.store.rowsPerPage, 37)
    }
  )

  await t.test(
    'top bar signed-out choice survives a redirect once without saving to an account',
    async () => {
      const account = backend()
      const { session } = browser(['en-US'])
      const first = await load(account)
      await first.store.selectInterfaceLanguage('ja', false)
      assert.equal(first.i18n.locale.value, 'ja')
      assert.equal(session.get(HAND_OFF), 'ja')
      browser(['en-US'], session)
      assert.equal((await load(account)).i18n.locale.value, 'ja')
      assert.equal(session.has(HAND_OFF), false)
      assert.deepEqual(account.writes, [])
    }
  )

  await t.test(
    'a signed-in choice replaces a pending sign-in handoff in the same page',
    async () => {
      const account = backend()
      const { session } = browser(['en-US'])
      const first = await load(account)
      await first.store.selectInterfaceLanguage('ja', false)
      await first.store.selectInterfaceLanguage('en', true)
      assert.equal(session.has(HAND_OFF), false)
      browser(['ja-JP'], session)
      assert.equal((await load(account)).i18n.locale.value, 'en')
      assert.deepEqual(account.writes, [{ language: 'en' }])
    }
  )

  await t.test(
    'a stale preferences response cannot undo a later toggle',
    async () => {
      const account = backend()
      browser(['en-US'])
      const { store, i18n } = await load(account)
      const old = await account.get()
      account.get = async () => old
      const initializing = store.initialize()
      await store.selectInterfaceLanguage('ja', true)
      await initializing
      assert.equal(i18n.locale.value, 'ja')
    }
  )

  await t.test(
    'an explicit Japanese choice gives Japanese and survives a reload',
    async () => {
      const account = backend()
      const { page } = browser(['en-US', 'en'])
      const first = await load(account)
      assert.equal(first.i18n.locale.value, 'en')
      assert.equal(suppliersEntry(first), 'Study Data Suppliers')
      // As My Preferences saves: write the account's choice, then apply what was saved.
      const saved = await first.preferencesApi.updateUserPreferences({
        language: 'ja',
      })
      first.store.applyPreferences(saved.data.preferences)
      assert.equal(first.i18n.locale.value, 'ja')
      await settled()
      assert.equal(page.documentElement.lang, 'ja')
      assert.equal(first.i18n.t('UserPreferencesView.title'), japanese)
      assert.equal(
        suppliersEntry(first),
        catalog('ja').Sidebar.study.data_suppliers
      )
      assert.equal(
        catalog('en').Sidebar.study.data_suppliers,
        'Study Data Suppliers'
      )

      // Reload, in a browser that still prefers English: the stored choice wins.
      const reload = browser(['en-US', 'en'])
      const second = await load(account)
      assert.equal(second.i18n.locale.value, 'ja')
      assert.equal(reload.page.documentElement.lang, 'ja')
      assert.equal(second.i18n.t('UserPreferencesView.title'), japanese)
      assert.equal(second.filters.dateRelative(hoursAgo(3)), '3 時間前')
      assert.deepEqual(account.writes, [{ language: 'ja' }])

      // Choosing English again is just as explicit, and also survives a reload.
      second.store.applyPreferences(
        (await second.preferencesApi.updateUserPreferences({ language: 'en' }))
          .data.preferences
      )
      assert.equal(second.i18n.locale.value, 'en')
      browser(['ja-JP', 'ja'])
      const third = await load(account)
      assert.equal(third.i18n.locale.value, 'en')
    }
  )

  await t.test(
    'the Command Center hand-off applies once and is not saved as the account setting',
    async (t) => {
      const account = backend()
      const { page, session } = browser(
        ['en-US', 'en'],
        new Map([[HAND_OFF, 'ja']])
      )
      const launched = await load(account)
      assert.equal(launched.startup, 'ja')
      assert.equal(launched.i18n.locale.value, 'ja')
      assert.equal(page.documentElement.lang, 'ja')
      assert.equal(session.has(HAND_OFF), false)
      assert.deepEqual(account.writes, [])

      // The next page load has no hand-off: the account's English.
      browser(['en-US', 'en'], session)
      const next = await load(account)
      assert.equal(next.i18n.locale.value, 'en')

      // A hand-off to English is followed over a stored Japanese choice and a Japanese browser, as before.
      const chosen = backend({ user: { language: 'ja' } })
      browser(['ja-JP', 'ja'], new Map([[HAND_OFF, 'en']]))
      const english = await load(chosen)
      assert.equal(english.startup, 'en')
      assert.equal(english.i18n.locale.value, 'en')
      assert.deepEqual(chosen.writes, [])

      // The hand-off still applies when the preferences cannot be read.
      browser(['en-US', 'en'], new Map([[HAND_OFF, 'ja']]))
      const offline = backend({ fail: true })
      const logged = t.mock.method(console, 'error', () => {})
      const unread = await load(offline)
      const errors = logged.mock.callCount()
      logged.mock.restore()
      assert.equal(unread.i18n.locale.value, 'ja')
      assert.equal(errors, 1)
    }
  )
})

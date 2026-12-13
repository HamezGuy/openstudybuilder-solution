import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, shallowRef } from 'vue'
import config from '../docs/.vitepress/config.mjs'
import {
  createLanguageSwitch,
  portalData,
  updateNavigationLabels
} from '../docs/.vitepress/theme/language.mjs'

function browser(search = '', previous) {
  const session = new Map([['osb.docs.uiLanguage', previous]])
  const location = new URL('https://test.invalid/doc/guides/visits.html' + search + '#visit')
  return {
    location,
    sessionStorage: {
      getItem: (key) => session.get(key),
      setItem: (key, value) => session.set(key, value)
    },
    history: {
      state: { scrollPosition: 42 },
      replaceState(state, title, destination) {
        assert.equal(state, this.state)
        location.href = destination.href
      }
    }
  }
}

test('an explicit Help language wins over session choices, with English as default', () => {
  const { language, start } = createLanguageSwitch(shallowRef({ lang: 'en-US' }))
  assert.equal(language.value, 'en')
  start(browser())
  assert.equal(language.value, 'en')
  start(browser('', 'ja'))
  assert.equal(language.value, 'ja')
  start(browser('?ui=ja', 'en'))
  assert.equal(language.value, 'ja')
  for (const query of ['?ui=en', '?ui=xx', '?ui=ja&ui=en', '?ui=ja&ui=ja']) {
    start(browser(query, 'ja'))
    assert.equal(language.value, 'en')
  }
})

test('the switch preserves the active guide, history and fragment even without storage', () => {
  const client = browser('?ui=ja')
  const defaults = Object.freeze({ lang: 'en-US', themeConfig: config.themeConfig })
  const siteData = shallowRef(defaults)
  const { language, start, switchLanguage } = createLanguageSwitch(siteData)
  Object.defineProperty(client, 'sessionStorage', {
    get() {
      throw new Error('blocked')
    }
  })
  start(client)
  assert.equal(siteData.value.lang, 'ja')
  assert.equal(siteData.value.themeConfig, config.themeConfig)
  assert.equal(defaults.lang, 'en-US')
  switchLanguage()
  assert.equal(language.value, 'en')
  assert.equal(siteData.value.lang, 'en')
  assert.equal(client.location.href, 'https://test.invalid/doc/guides/visits.html?ui=en#visit')
  switchLanguage()
  assert.equal(siteData.value.lang, 'ja')
  assert.equal(client.location.href, 'https://test.invalid/doc/guides/visits.html?ui=ja#visit')
})

test('VitePress navigation landmarks and controls follow the language after navigation', () => {
  const landmark = () => ({ hasAttribute: () => false, textContent: '' })
  const button = () => ({
    hasAttribute: (key) => key === 'aria-label',
    setAttribute(key, value) {
      this[key] = value
    }
  })
  const main = landmark()
  const sidebar = landmark()
  const mobile = button()
  const caret = button()
  const elements = {
    '#main-nav-aria-label': [main],
    '.VPNavBarHamburger[aria-label]': [mobile]
  }
  const page = { querySelectorAll: (selector) => elements[selector] ?? [] }
  updateNavigationLabels(page, 'ja')
  assert.equal(main.textContent, 'メインナビゲーション')
  assert.equal(mobile['aria-label'], 'モバイルメニュー')
  elements['#sidebar-aria-label'] = [sidebar]
  elements['.VPSidebarItem .caret[aria-label]'] = [caret]
  updateNavigationLabels(page, 'ja')
  assert.equal(sidebar.textContent, 'サイドバーナビゲーション')
  assert.equal(caret['aria-label'], 'セクションを開閉')
  updateNavigationLabels(page, 'en')
  assert.equal(main.textContent, 'Main Navigation')
  assert.equal(sidebar.textContent, 'Sidebar Navigation')
  assert.equal(mobile['aria-label'], 'mobile navigation')
  assert.equal(caret['aria-label'], 'toggle section')
})

function checkNavigation(source, translated) {
  assert.equal(translated.length, source.length)
  for (const [index, item] of source.entries()) {
    const target = translated[index]
    assert.match(target.text, /[ぁ-んァ-ン一-龯]/u, item.text)
    assert.equal(target.link, item.link)
    assert.equal(target.collapsed, item.collapsed)
    if (item.items) checkNavigation(item.items, target.items)
  }
}

test('the entire configured navigation changes in place without changing guide destinations or source content', () => {
  const theme = shallowRef(config.themeConfig)
  const article = { title: 'A synthetic English guide', outline: [2, 3] }
  const frontmatter = shallowRef(article)
  const language = ref('en')
  const data = portalData({ theme, frontmatter }, language)
  assert.equal(data.theme.value, theme.value)
  language.value = 'ja'
  const translated = data.theme.value
  checkNavigation(theme.value.nav, translated.nav)
  for (const [prefix, items] of Object.entries(theme.value.sidebar)) {
    checkNavigation(items, translated.sidebar[prefix])
  }
  assert.equal(translated.search.provider, 'local')
  assert.equal(translated.search.options.translations.button.buttonText, '検索')
  assert.equal(translated.docFooter.next, '次のページ')
  assert.equal(translated.notFound.title, 'ページが見つかりません')
  assert.equal(data.frontmatter.value, article)
  const home = { layout: 'home', hero: { actions: [{ link: '/guides/', text: 'Get Started' }] } }
  frontmatter.value = home
  assert.equal(data.frontmatter.value.hero.actions[0].link, '/guides/')
  assert.match(data.frontmatter.value.hero.tagline, /本文は英語/)
  language.value = 'en'
  assert.equal(data.frontmatter.value, home)
  assert.equal(data.theme.value.nav[0].text, 'Home')
  assert.equal(home.hero.actions[0].text, 'Get Started')
})

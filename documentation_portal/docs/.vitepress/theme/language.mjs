import { computed } from 'vue'

// Use the configured navigation tree so that labels never change guide paths,
// anchors, ordering or expansion defaults.
const labels = {
  Home: 'ホーム',
  'Introduction to documentation': 'ドキュメントの概要',
  'Navigating This Documentation Portal': 'このポータルの使い方',
  'User Guides': 'ユーザーガイド',
  Introduction: 'はじめに',
  'Study User Guides': '試験の操作ガイド',
  'Manage Studies': '試験管理',
  'Study Properties': '試験の特性',
  'Study Structure - Structural Study Design': '試験構造：試験デザインの構成',
  'Study Structure - Study Visits': '試験構造：試験来院',
  'Study Population': '試験対象集団',
  'Protocol SoA Milestones': '治験実施計画書のSoAマイルストーン',
  'Study Activities': '試験活動',
  'Study Data Specifications': '試験のデータ仕様',
  'Library User Guides': 'ライブラリの操作ガイド',
  'Activity Concepts': '活動概念',
  'CRF Library': 'CRF ライブラリ',
  'Import new CT Package': '新しい統制用語（CT）パッケージのインポート',
  'Reports and Dashboards': 'レポートとダッシュボード',
  'Activity Instance Export': '活動インスタンスのエクスポート',
  'Activity Library Dashboard': '活動ライブラリのダッシュボード',
  'Activity Metadata Check': '活動のメタデータチェック',
  'Audit Trail Report': '監査証跡レポート',
  'Codelist / Terms history': 'コードリストと用語の履歴',
  'CRF Impact Analysis': 'CRF への影響分析',
  'CRF Library Versions': 'CRF ライブラリのバージョン',
  'Data Exchange Data Models': 'データ交換用のデータモデル',
  'Laboratory Data Specification': '臨床検査データ仕様',
  'Pre-Define': 'Pre-Define レポート',
  'Study Metadata Comparison': '試験メタデータの比較',
  'Syntax Template Dashboard': '構文テンプレートのダッシュボード',
  'Solution Architecture': 'ソリューションアーキテクチャ',
  'Introduction to 4+1 architectural views': '4+1 アーキテクチャビューの概要',
  'Conceptual Architecture': '概念アーキテクチャ',
  'System Component Architecture': 'システム構成要素のアーキテクチャ',
  'Architectural Decision Records': 'アーキテクチャ決定記録',
  'Integration Architecture': '連携アーキテクチャ',
  'System Data Flows': 'システムのデータフロー',
  'System Workflows': 'システムのワークフロー',
  'Cloud Architecture': 'クラウドアーキテクチャ',
  'Application Architecture': 'アプリケーションアーキテクチャ',
  'API architecture': 'API アーキテクチャ',
  'Clinical MDR Database Architecture': 'Clinical MDR データベースのアーキテクチャ',
  'Authentication and Authorisation Architecture': '認証と認可のアーキテクチャ',
  Glossary: '用語集'
}

function navigation(items) {
  return items.map((item) => ({
    ...item,
    text: labels[item.text] ?? item.text,
    ...(item.items && { items: navigation(item.items) })
  }))
}

const translations = {
  button: { buttonText: '検索', buttonAriaLabel: '英語のガイドを検索' },
  modal: {
    displayDetails: '詳細を表示',
    resetButtonTitle: '検索をクリア',
    backButtonTitle: '戻る',
    noResultsText: '該当する項目がありません。英語で検索してください。',
    footer: {
      selectText: '選択',
      selectKeyAriaLabel: 'Enter キー',
      navigateText: '移動',
      navigateUpKeyAriaLabel: '上矢印キー',
      navigateDownKeyAriaLabel: '下矢印キー',
      closeText: '閉じる',
      closeKeyAriaLabel: 'Esc キー'
    }
  }
}

function japaneseTheme(theme) {
  return {
    ...theme,
    siteTitle: 'OpenStudyBuilder ドキュメント',
    nav: navigation(theme.nav),
    sidebar: Object.fromEntries(
      Object.entries(theme.sidebar).map(([prefix, items]) => [prefix, navigation(items)])
    ),
    outline: { ...theme.outline, label: 'このページの内容' },
    search: { ...theme.search, options: { ...theme.search.options, translations } },
    lastUpdated: { ...theme.lastUpdated, text: '最終更新' },
    docFooter: { prev: '前のページ', next: '次のページ' },
    darkModeSwitchLabel: '外観',
    lightModeSwitchTitle: 'ライトモードに切り替える',
    darkModeSwitchTitle: 'ダークモードに切り替える',
    sidebarMenuLabel: 'メニュー',
    returnToTopLabel: 'ページ上部に戻る',
    skipToContentLabel: '本文に移動',
    notFound: {
      title: 'ページが見つかりません',
      quote: 'リンクを確認するか、ホームに戻ってください。',
      linkLabel: 'ホームに戻る',
      linkText: 'ホームに戻る'
    }
  }
}

function japaneseHome(home) {
  return {
    ...home,
    hero: {
      ...home.hero,
      text: 'ドキュメントポータル',
      tagline:
        'Clinical MDR と OpenStudyBuilder の操作ガイド、システム構成、データモデルを紹介します。ガイドの本文は英語です。',
      actions: home.hero.actions.map((action) => ({ ...action, text: 'ガイドを開く（英語）→' }))
    },
    features: [
      {
        title: '試験の全工程を支援',
        details:
          '概念に基づくデータ標準を活用し、実施計画書の作成から試験仕様の策定、臨床システムの設定、申請用データの準備までを支援します。試験管理、臨床報告、データ管理、生物統計の各担当者が試験仕様を作成できます。'
      },
      {
        title: '主な利点',
        details:
          'CDISC などの業界標準に沿ってマスターデータと定義を管理し、臨床システムの設定、データ連携、試験概要の作成から申請までの自動化を支援します。'
      },
      {
        title: '技術的な特長',
        details:
          'グラフデータベースで標準（コードリスト）や試験の内外にある関連項目を結び付けます。API によるシステム連携や専用アプリでの拡張に対応し、直感的に操作できます。'
      }
    ]
  }
}

// Scope the translated view to the theme. The source pages, search index and
// server-rendered defaults stay in English.
export function portalData(source, language) {
  const theme = computed(() =>
    language.value === 'ja' ? japaneseTheme(source.theme.value) : source.theme.value
  )
  const frontmatter = computed(() => {
    const page = source.frontmatter.value
    return language.value === 'ja' && page.layout === 'home' ? japaneseHome(page) : page
  })
  return { ...source, lang: language, theme, frontmatter }
}

// VitePress 2 hardcodes these names outside themeConfig. Only update its
// navigation labels, never article headings, search results or guide text.
const navLabels = [
  ['#main-nav-aria-label', 'Main Navigation', 'メインナビゲーション'],
  ['#sidebar-aria-label', 'Sidebar Navigation', 'サイドバーナビゲーション'],
  ['#doc-footer-aria-label', 'Pager', 'ページ移動'],
  ['.VPNavBarHamburger[aria-label]', 'mobile navigation', 'モバイルメニュー'],
  ['.VPNavBarExtra > .button[aria-label]', 'extra navigation', 'その他のメニュー'],
  ['.VPSidebarItem .caret[aria-label]', 'toggle section', 'セクションを開閉']
]

export function updateNavigationLabels(root, language) {
  for (const [selector, en, ja] of navLabels) {
    for (const element of root.querySelectorAll(selector)) {
      const label = language === 'ja' ? ja : en
      if (element.hasAttribute('aria-label')) element.setAttribute('aria-label', label)
      else element.textContent = label
    }
  }
}

export const languageSwitchKey = Symbol('portal language')
const languageKey = 'osb.docs.uiLanguage'

// The client is supplied on mount. SSR stays in English and never needs a
// browser or a shared language preference between readers.
export function createLanguageSwitch(siteData) {
  const language = computed(() => (siteData.value.lang === 'ja' ? 'ja' : 'en'))
  let client

  function apply(next) {
    // VitePress sets <html lang> after mounting its theme. Update the source
    // it observes so direct links and subsequent navigation agree.
    if (siteData.value.lang !== next) siteData.value = { ...siteData.value, lang: next }
    try {
      client.sessionStorage.setItem(languageKey, next)
    } catch {
      // The current view still switches if storage is unavailable.
    }
  }

  function start(browser) {
    client = browser
    const choices = new URLSearchParams(client.location.search).getAll('ui')
    if (choices.length) {
      apply(choices.length === 1 && choices[0] === 'ja' ? 'ja' : 'en')
      return
    }
    let previous
    try {
      previous = client.sessionStorage.getItem(languageKey)
    } catch {
      // Private contexts can disallow storage. Explicit links still work.
    }
    apply(previous === 'ja' ? 'ja' : 'en')
  }

  function switchLanguage() {
    apply(language.value === 'ja' ? 'en' : 'ja')
    const url = new URL(client.location.href)
    url.searchParams.set('ui', language.value)
    client.history.replaceState(client.history.state, '', url)
  }

  return { language, start, switchLanguage }
}

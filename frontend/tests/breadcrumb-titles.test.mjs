import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computed, reactive, ref } from 'vue'
import { menuBreadcrumbTitles } from '../src/utils/breadcrumbTitles.js'

// The menu as the app store holds it: titles that follow the interface language.
const locale = ref('en')
const says = (en, ja) => computed(() => (locale.value === 'ja' ? ja : en))
const menuItems = reactive({
  Library: {
    items: [
      {
        title: says('About Library', 'ライブラリについて'),
        url: { name: 'LibrarySummary' },
      },
      {
        title: says('Concepts', 'コンセプト'),
        children: [
          {
            title: says('Activities', 'アクティビティ'),
            url: { name: 'Activities' },
          },
        ],
      },
    ],
  },
  Studies: {
    items: [
      {
        title: says('Study List', '試験一覧'),
        url: { name: 'SelectOrAddStudy' },
      },
    ],
  },
})
const titles = (crumbs) =>
  menuBreadcrumbTitles(crumbs, menuItems).map((crumb) => crumb.title)

test('menu levels recorded in English are drawn in the language chosen since', () => {
  const summary = [
    { title: 'Library' },
    { title: 'About Library', to: { name: 'LibrarySummary' } },
  ]
  // A group has no screen of its own: its level is found through the screen below it.
  const activity = [
    { title: 'Library' },
    { title: 'Concepts', to: {}, disabled: true },
    { title: 'Activities', to: { name: 'Activities' } },
    {
      title: 'Heart Rate',
      to: { name: 'ActivityOverview', params: { id: 'Activity_1' } },
    },
  ]
  locale.value = 'en'
  assert.deepEqual(titles(activity), [
    'Library',
    'Concepts',
    'Activities',
    'Heart Rate',
  ])
  locale.value = 'ja'
  assert.deepEqual(titles(summary), ['Library', 'ライブラリについて'])
  // A record's own name is never reworded.
  assert.deepEqual(titles(activity), [
    'Library',
    'コンセプト',
    'アクティビティ',
    'Heart Rate',
  ])
})

test("a tab's level keeps the tab's words, though it links to its menu screen", () => {
  locale.value = 'ja'
  assert.deepEqual(
    titles([
      { title: 'Studies' },
      { title: 'Study List', to: { name: 'SelectOrAddStudy' } },
      {
        title: '削除済みの試験',
        to: { name: 'SelectOrAddStudy', params: { tab: 'deleted' } },
      },
    ]),
    ['Studies', '試験一覧', '削除済みの試験']
  )
})

test('a trail outside the menu is returned as it is', () => {
  for (const crumbs of [
    [],
    [{ title: 'Administration' }, { title: 'Users', to: { name: 'Users' } }],
  ]) {
    assert.deepEqual(menuBreadcrumbTitles(crumbs, menuItems), crumbs)
  }
})

// PLAN-42: screens whose interface text was moved into the English and Japanese catalogs keep it there. A
// template text node, a static user-facing attribute or a script label written as English text would show
// English in the Japanese interface, so the files listed here must not contain any.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { babelParse, parse, walk } from 'vue/compiler-sfc'

const SRC = new URL('../../src/', import.meta.url)

// Screens that reword live after a language change, and the shared modules they draw with.
const LIVE_LANGUAGE = [
  'components/tools/NNTable.vue',
  'components/tools/HistoryTable.vue',
  'components/tools/ConfirmDialog.vue',
  'components/tools/HelpButton.vue',
  'components/tools/HelpButtonWithPanels.vue',
  'constants/tables.js',
  'components/library/ActivitiesTable.vue',
  'components/library/NonStandardVariablesTable.vue',
  'components/library/ActivityItemClassTable.vue',
  'components/library/ActivityInstanceClassTable.vue',
  'components/library/ActivityInstanceOverview.vue',
  'components/library/ActivityGroupingsSummary.vue',
  'components/library/ActivitySummary.vue',
  'components/library/ActivityItemsTable.vue',
]

// Finished screens and the modules that supply their labels.
const FINISHED = [
  'views/studies/EdcExport.vue',
  'components/studies/EdcLegacyComparison.vue',
  'utils/edcReleaseReview.js',
  'views/studies/SelectOrAddStudy.vue',
  'components/tools/FilterAutocomplete.vue',
  'components/library/TermTable.vue',
  'components/studies/StudyStructureOverview.vue',
  ...LIVE_LANGUAGE,
]

const ATTRIBUTES =
  'label|title|placeholder|hint|text|aria-label|alt|subtitle|no-data-text|loading-text|items-per-page-text'

function hardCodedText(source) {
  const found = []
  const template = source.match(/<template>([\s\S]*)<\/template>/)?.[1] ?? ''
  const markup = template
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\{[\s\S]*?\}\}/g, ' ')
  for (const [, text] of markup.matchAll(/>([^<>]*)</g)) {
    if (/[A-Za-z]{2,}/.test(text.replace(/&\w+;/g, ''))) found.push(text.trim())
  }
  for (const [, , text] of markup.matchAll(
    new RegExp(`\\s(${ATTRIBUTES})="([^"]*)"`, 'g')
  )) {
    if (/[A-Za-z]{2,}/.test(text)) found.push(text)
  }
  const script =
    source.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1] ??
    (template ? '' : source)
  for (const [, text] of script.matchAll(
    /\b(?:title|label|text|detail|msg|message|tooltip|hint)\s*:\s*'([A-Z][a-z]+(?: [^']*)?)'/g
  )) {
    found.push(text)
  }
  return found
}

test('the scan finds English written into a template, an attribute or a script label', () => {
  assert.deepEqual(
    hardCodedText(
      `<template><p>Release held</p><v-btn label="Refresh review" :title="$t('x')">{{ $t('y') }}</v-btn></template>
       <script setup>const rows = [{ key: 'arms', label: 'Arms' }, { title: 'Design cells' }]</script>`
    ),
    ['Release held', 'Refresh review', 'Arms', 'Design cells']
  )
  assert.deepEqual(
    hardCodedText(
      `<template><code>{{ hash }}</code>&nbsp;<v-icon>mdi-plus</v-icon></template>`
    ),
    ['mdi-plus']
  )
})

test('finished PLAN-42 screens take every interface text from the catalogs', () => {
  for (const file of FINISHED) {
    const found = hardCodedText(readFileSync(new URL(file, SRC), 'utf8'))
      // Icon names are not interface text.
      .filter((text) => !/^mdi-[a-z-]+$/.test(text))
    assert.deepEqual(found, [], file)
  }
})

// A message looked up once, when a component's setup or a module runs, keeps the language of that moment: a
// header list or an action menu built that way stays in the old language after the user changes it. Returns
// the line of every translation call made outside a function, getter or computed.
const FUNCTIONS = new Set([
  'ArrowFunctionExpression',
  'FunctionExpression',
  'FunctionDeclaration',
  'ObjectMethod',
  'ClassMethod',
])
function setupTimeMessages(source, path) {
  let code = source
  let offset = 0
  if (path.endsWith('.vue')) {
    const block = parse(source).descriptor.scriptSetup
    if (!block) return []
    code = block.content
    offset = block.loc.start.line - 1
  }
  const found = []
  let depth = 0
  walk(babelParse(code, { sourceType: 'module' }), {
    enter(node) {
      if (FUNCTIONS.has(node.type)) depth += 1
      const callee = node.type === 'CallExpression' ? node.callee : null
      const name =
        callee?.type === 'Identifier'
          ? callee.name
          : callee?.type === 'MemberExpression'
            ? callee.property.name
            : null
      if (depth === 0 && ['t', '$t', 'tc', 'te'].includes(name)) {
        found.push(node.loc.start.line + offset)
      }
    },
    leave(node) {
      if (FUNCTIONS.has(node.type)) depth -= 1
    },
  })
  return found
}

test('the check finds a message looked up once when setup runs', () => {
  const sfc = `<template><p>{{ $t('a') }}</p></template>
<script setup>
const { t } = useI18n()
const headers = [{ title: t('b') }]
const live = computed(() => [{ title: t('c') }])
function open() { return t('d') }
const tab = { get title() { return i18n.t('e') } }
const once = i18n.t('f')
</script>`
  assert.deepEqual(setupTimeMessages(sfc, 'x.vue'), [4, 8])
  assert.deepEqual(
    setupTimeMessages(
      `export const all = i18n.t('g')\nexport const f = () => i18n.t('h')`,
      'x.js'
    ),
    [1]
  )
})

test('screens that reword live look up no message when setup runs', () => {
  for (const file of LIVE_LANGUAGE) {
    assert.deepEqual(
      setupTimeMessages(readFileSync(new URL(file, SRC), 'utf8'), file),
      [],
      file
    )
  }
})

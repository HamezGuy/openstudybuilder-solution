// PLAN-42: a literal English label in a template, attribute or script would stay in English in Japanese.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { babelParse, parse, walk } from 'vue/compiler-sfc'

const SRC = new URL('../../src/', import.meta.url)

// Exercise every screen, including new dialogs and subsections, and the shared modules that supply labels.
const SCREENS = readdirSync(SRC, { recursive: true })
  .map((file) => String(file).replace(/\\/g, '/'))
  .filter((file) => file.endsWith('.vue'))
const LIVE_LANGUAGE = [
  ...SCREENS,
  'constants/tables.js',
  'filters.js',
  'composables/validationLanguage.js',
  'utils/dataFormating.js',
  'utils/quillEditorNames.js',
  'utils/analysisMetadata.js',
  'utils/edcReleaseReview.js',
]

const ATTRIBUTES =
  'label|close-label|title|placeholder|hint|text|aria-label|alt|subtitle|no-data-text|loading-text|items-per-page-text'
// An English word or phrase written as a string literal: "Yes", "Not configured", "MODIFIED BY", "NAME".
const ENGLISH_LITERAL =
  /'([A-Z][a-z]+(?: [^']*)?|[A-Z]{2,}(?: [A-Z]+)+|[A-Z]{3,})'/g

function hardCodedText(source) {
  const found = []
  const template =
    source.match(/<template\b[^>]*>([\s\S]*)<\/template>/)?.[1] ?? ''
  const withoutComments = template.replace(/<!--[\s\S]*?-->/g, '')
  const markup = withoutComments.replace(/\{\{[\s\S]*?\}\}/g, ' ')
  for (const [, text] of markup.matchAll(/>([^<>]*)</g)) {
    if (/[A-Za-z]{2,}/.test(text.replace(/&\w+;/g, ''))) found.push(text.trim())
  }
  for (const [, , text] of markup.matchAll(
    new RegExp(`\\s(${ATTRIBUTES})="([^"]*)"`, 'g')
  )) {
    if (/[A-Za-z]{2,}/.test(text)) found.push(text)
  }
  // English literals inside {{ }} and inside a bound user-facing attribute, e.g. {{ x ? 'Yes' : 'No' }}.
  for (const [expression] of withoutComments.matchAll(/\{\{[\s\S]*?\}\}/g)) {
    for (const [, text] of expression.matchAll(ENGLISH_LITERAL)) {
      found.push(text)
    }
  }
  for (const [, , expression] of withoutComments.matchAll(
    new RegExp(`\\s:(${ATTRIBUTES})="([^"]*)"`, 'g')
  )) {
    for (const [, text] of expression.matchAll(ENGLISH_LITERAL)) {
      found.push(text)
    }
  }
  const script =
    source.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1] ??
    (template ? '' : source)
  for (const [, text] of script.matchAll(
    /\b(?:title|label|text|detail|msg|message|tooltip|hint)\s*:\s*'([A-Z][a-z]+(?: [^']*)?|[A-Z]{2,}(?: [A-Z]+)*)'/g
  )) {
    found.push(text)
  }
  // A choice between two English words, a breadcrumb title and an English fallback written in the script.
  for (const [, yes, no] of script.matchAll(
    /\?\s*'([A-Z][a-z]+(?: [^']*)?)'\s*:\s*'([A-Z][a-z]+(?: [^']*)?)'/g
  )) {
    found.push(yes, no)
  }
  for (const [, text] of script.matchAll(
    /addBreadcrumbsLevel\(\s*'([^']*)'/g
  )) {
    found.push(text)
  }
  for (const [, text] of script.matchAll(
    /\|\|\s*'([A-Z][a-z]+(?: [^']*)?)'/g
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
  assert.deepEqual(
    hardCodedText(
      `<template><td>{{ item.on ? 'Yes' : 'No' }}</td><p :title="x || 'Not configured'">{{ $t('Some.key') }}</p></template>
       <script setup>
       const headers = [{ title: 'MODIFIED BY', key: 'modified_by' }, { title: t('a.b'), key: 'b' }]
       const shown = { domain: on ? 'Yes' : 'No', name: name || 'Activity', status: 'Final' }
       onMounted(() => { addBreadcrumbsLevel('Concepts', { name: 'Library' }, 1); addBreadcrumbsLevel(t('c'), {}, 2) })
       </script>`
    ),
    [
      'Yes',
      'No',
      'Not configured',
      'MODIFIED BY',
      'Yes',
      'No',
      'Concepts',
      'Activity',
    ]
  )
})

// Acronyms read the same in both languages (RULES: ID, UID and the like stay in Latin letters), and so do the
// product's name and the export file formats (the SoA export menus offer CSV, EXCEL and DOCX).
const ACRONYMS = ['UID', 'StudyBuilder', 'CSV', 'EXCEL', 'DOCX', 'CT', 'JSON']

test('all PLAN-42 screens take every interface text from the catalogs', () => {
  for (const file of LIVE_LANGUAGE) {
    const found = hardCodedText(readFileSync(new URL(file, SRC), 'utf8'))
      // Icon names are not interface text.
      .filter((text) => !/^mdi-[a-z-]+$/.test(text))
      .filter((text) => !ACRONYMS.includes(text))
    assert.deepEqual(found, [], file)
  }
})

// A clickable icon can have an accessible name from the surrounding Vuetify
// activator or a named slot. A standalone icon needs its own localized label.
test('standalone icon buttons have named actions across all screens', () => {
  const missing = []
  for (const file of SCREENS) {
    const source = readFileSync(new URL(file, SRC), 'utf8')
    const template = parse(source).descriptor.template
    function visit(node) {
      if (node?.tag === 'v-btn') {
        const props = node.props.map((p) => p.arg?.content || p.name)
        const iconOnly =
          (props.includes('icon') ||
            node.children.some((child) => child.tag === 'v-icon')) &&
          node.children.every(
            (child) => child.type === 3 || child.tag === 'v-icon'
          )
        if (
          iconOnly &&
          props.includes('click') &&
          !props.some((p) =>
            ['aria-label', 'aria-labelledby', 'title', 'text', 'bind'].includes(
              p
            )
          )
        ) {
          missing.push(`${file}:${node.loc.start.line}`)
        }
      }
      for (const child of node?.children ?? []) visit(child)
    }
    visit(template?.ast)
  }
  assert.deepEqual(missing, [])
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
// The callback of an array method runs at once, so its messages are looked up with the code around it.
const ARRAY_METHODS = new Set([
  'map',
  'flatMap',
  'filter',
  'forEach',
  'reduce',
  'from',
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
  const isDeferred = (node, parent) =>
    FUNCTIONS.has(node.type) &&
    !(
      parent?.type === 'CallExpression' &&
      parent.arguments.includes(node) &&
      ARRAY_METHODS.has(parent.callee.property?.name)
    )
  walk(babelParse(code, { sourceType: 'module' }), {
    enter(node, parent) {
      if (isDeferred(node, parent)) depth += 1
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
    leave(node, parent) {
      if (isDeferred(node, parent)) depth -= 1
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
const items = KINDS.map((kind) => ({ title: t(kind) }))
const liveItems = computed(() => KINDS.map((kind) => ({ title: t(kind) })))
</script>`
  assert.deepEqual(setupTimeMessages(sfc, 'x.vue'), [4, 8, 9])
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

// The Options API counterpart: data() runs once, when the component is created, so a message looked up there
// (a stepper's step titles, a table's headers) keeps the language of that moment. Returns the line of every
// translation call inside the data() of a component's default export.
const DATA_KEYS = new Set(['ObjectMethod', 'ObjectProperty'])
function dataTimeMessages(source) {
  const block = parse(source).descriptor.script
  if (!block) return []
  const offset = block.loc.start.line - 1
  const found = []
  let component = null
  let depth = 0
  const isData = (node, parent) =>
    parent === component &&
    DATA_KEYS.has(node.type) &&
    node.key?.name === 'data'
  walk(babelParse(block.content, { sourceType: 'module' }), {
    enter(node, parent) {
      if (node.type === 'ExportDefaultDeclaration') {
        const declaration = node.declaration
        component =
          declaration.type === 'CallExpression'
            ? declaration.arguments[0]
            : declaration
      }
      if (isData(node, parent)) depth += 1
      const callee = node.type === 'CallExpression' ? node.callee : null
      const name =
        callee?.type === 'Identifier'
          ? callee.name
          : callee?.type === 'MemberExpression'
            ? callee.property.name
            : null
      if (depth > 0 && ['t', '$t', 'tc', 'te'].includes(name)) {
        found.push(node.loc.start.line + offset)
      }
    },
    leave(node, parent) {
      if (isData(node, parent)) depth -= 1
    },
  })
  return found
}

test('the check finds a message looked up once in data()', () => {
  const sfc = `<template><p /></template>
<script>
export default {
  data() {
    return { steps: [{ title: this.$t('a') }], n: 1 }
  },
  computed: { live() { return [{ title: this.$t('b') }] } },
  methods: { open() { return this.$t('c') } },
}
</script>`
  assert.deepEqual(dataTimeMessages(sfc), [5])
  assert.deepEqual(
    dataTimeMessages(
      `<script>\nexport default defineComponent({ data: () => ({ x: this.$t('d') }) })\n</script>`
    ),
    [2]
  )
})

test('screens that reword live look up no message in data()', () => {
  for (const file of SCREENS) {
    assert.deepEqual(
      dataTimeMessages(readFileSync(new URL(file, SRC), 'utf8')),
      [],
      file
    )
  }
})

// A Cypress hook is a stable name: one bound to a translated message or to a label drawn from one changes value
// when the reader chooses Japanese, and the end-to-end features that select it by its English value stop finding it.
// Returns every data-cy binding that calls a translation function or reads a label.
function translatedHooks(source) {
  return [...source.matchAll(/\s:data-cy="([^"]*)"/g)]
    .map(([, binding]) => binding)
    .filter(
      (binding) =>
        /(?:\$t|\$tc|\$te|\bt|\btc|\bte)\(/.test(binding) ||
        /\.label\b/.test(binding)
    )
}

test('the check finds a Cypress hook bound to a translated message', () => {
  assert.deepEqual(
    translatedHooks(
      `<template><v-btn :data-cy="$t('A.copy')" /><v-radio :data-cy="'radio-' + option.label" />
       <v-text-field :data-cy="cypressHook(key)" data-cy="Copy item" :data-cy="\`row-\${index}\`" /></template>`
    ),
    ["$t('A.copy')", "'radio-' + option.label"]
  )
})

// Still to do: the row actions menu names each action's hook by its label, which every table words through the
// catalog; a stable hook needs a code from each of the tables that build the actions.
const HOOKS_TO_DO = ['components/tools/ActionsMenu.vue']

test('no Cypress hook is bound to a translated message', () => {
  const found = SCREENS.filter((file) => !HOOKS_TO_DO.includes(file)).flatMap(
    (file) =>
      translatedHooks(readFileSync(new URL(file, SRC), 'utf8')).map(
        (binding) => `${file}: ${binding}`
      )
  )
  assert.deepEqual(found, [])
})

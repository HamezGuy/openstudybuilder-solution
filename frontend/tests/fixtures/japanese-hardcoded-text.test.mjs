// PLAN-42: screens whose interface text was moved into the English and Japanese catalogs keep it there. A
// template text node, a static user-facing attribute or a script label written as English text would show
// English in the Japanese interface, so the files listed here must not contain any.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const SRC = new URL('../../src/', import.meta.url)

// Finished screens and the modules that supply their labels.
const FINISHED = [
  'views/studies/EdcExport.vue',
  'components/studies/EdcLegacyComparison.vue',
  'utils/edcReleaseReview.js',
  'views/studies/SelectOrAddStudy.vue',
  'components/tools/FilterAutocomplete.vue',
  'components/library/TermTable.vue',
  'components/studies/StudyStructureOverview.vue',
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

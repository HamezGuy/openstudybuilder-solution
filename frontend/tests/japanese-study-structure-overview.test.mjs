import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { chromium, expect } from '@playwright/test'

// PLAN-42: the shipped study structure overview, drawn from the shipped English and Japanese catalogs with a
// synthetic study. Values read from the server stay exactly as read, and a language change rewords the screen
// from what it already read: no new read, and the open detail panel stays open.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const fill = (message, values) =>
  message.replace(/\{(\w+)\}/g, (_, name) => String(values[name]))

function labels(messages) {
  const s = messages.StudyStructureOverview
  const w = messages.Workspace
  return {
    arms: s.arms,
    branchArms: s.branch_arms,
    cohorts: s.cohorts,
    elements: w.elements,
    enrollment: w.enrollment_target,
    unavailable: w.unavailable,
    details: w.design_details,
    designClass: s.study_design_class,
    sourceVariable: s.source_var,
    table: s.table_caption,
    structure: s.study_structure,
    epochs: s.epochs,
    failed: s.design_load_failed,
    retry: messages._global.retry,
    subjectsCount: s.subjects_count,
  }
}

test('the study structure overview reads in Japanese and English and keeps server values as read', async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const harness = `
    import { createApp, h } from 'vue'
    import { createI18n } from 'vue-i18n'
    import { createRouter, createMemoryHistory } from 'vue-router'
    import { createPinia } from 'pinia'
    import PassThrough from '/src/components/layout/PassThrough.vue'
    import Overview from '/src/components/studies/StudyStructureOverview.vue'
    import { useStudiesGeneralStore } from '/src/stores/studies-general.js'
    import en from '/src/locales/en/app.json'
    import ja from '/src/locales/ja/app.json'
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/:study_id', component: Overview, name: 'StudyStructure', meta: {studyRequired:true} },
      { path: '/:study_id/activities', component: Overview, name: 'StudyActivities', meta: {studyRequired:true} }
    ] })
    const i18n = createI18n({ legacy:false, locale:'ja', fallbackLocale:'en', messages:{ en, ja } })
    const app = createApp(PassThrough)
    app.use(createPinia()).use(router).use(i18n)
    for (const tag of ['sheet','alert','btn','row','col','skeleton-loader','progress-linear']) {
      app.component('v-'+tag, { setup(_, {slots}) {return () => h(tag==='btn'?'button':'div',{},slots.default?.())} })
    }
    const store = useStudiesGeneralStore()
    window.fixture = { i18n, reads: [], failDesign: true }
    await store.selectStudy({ uid: 'Study_PINE', version_number: null })
    await router.replace('/Study_PINE')
    app.mount('#app')
  `
  // Typed doubles of the study API modules the screen imports. Every read is counted.
  const api = `
    const read = (name, data) => { fixture.reads.push(name); return Promise.resolve({ data }) }
    export default {
      getStudy(uid) { return read('getStudy', { uid, acronym: 'PS-PINE-204' }) },
      getSoAPreferredTimeUnit(uid) { return read('getSoAPreferredTimeUnit', uid) },
      getStudyPreferredTimeUnit(uid) { return read('getStudyPreferredTimeUnit', uid) },
      getSoAPreferences(uid) { return read('getSoAPreferences', uid) },
      getStudyElements() { return read('getStudyElements', { total: 3 }) },
      getStudyPopulationMetadata() {
        fixture.reads.push('getStudyPopulationMetadata')
        return Promise.reject(new Error('population read refused'))
      },
      getAllForStudy() {
        if (fixture.failDesign) {
          fixture.failDesign = false
          fixture.reads.push('getAllForStudy')
          return Promise.reject(new Error('offline'))
        }
        return read('getAllForStudy', { items: [
          { arm_uid: 'Arm_1', name: 'Arm <b>A</b> & "PINE"', number_of_subjects: 12 },
          { arm_uid: 'Arm_2', name: '試験群B（プラセボ）', number_of_subjects: 10 },
        ] })
      },
      // The count read gives no total (the metric is unavailable); the table read gives one cohort of the first arm.
      getAllCohorts(uid, options) {
        return read('getAllCohorts', options.page_size === 1 ? { items: [], total: undefined } : { items: [
          { cohort_uid: 'Cohort_1', name: 'Cohort <1>', number_of_subjects: 6, arm_roots: [{ arm_uid: 'Arm_1' }] },
        ], total: 1 })
      },
      getStudyEpochs() { return read('getStudyEpochs', { items: [
        { uid: 'Epoch_1', epoch_name: 'Screening <V01>' },
        { uid: 'Epoch_2', epoch_name: '治療期' },
      ] }) },
      getAllStudyCells() { return read('getAllStudyCells', [
        { study_epoch_uid: 'Epoch_1', study_arm_uid: 'Arm_1', study_element_name: 'Run-in & wash-out' },
      ]) },
      getStudyDesignClass() { return read('getStudyDesignClass', { value: 'Parallel' }) },
      getSourceVariable() { return read('getSourceVariable', { source_variable: 'Cohort', source_variable_description: 'Dose level' }) },
    }`
  const server = await createServer({
    configFile: false,
    root,
    publicDir: false,
    optimizeDeps: {
      entries: [],
      include: ['vue', 'vue-router', 'pinia', 'vue-i18n'],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            id === '/fixture.js' ||
            id.startsWith('@/api/') ||
            (id === './app' && importer?.includes('studies-general'))
          )
            return '\0fixture:' + id
          if (id.startsWith('@/'))
            return this.resolve('/src/' + id.slice(2), importer, {
              skipSelf: true,
            })
        },
        load(id) {
          if (id === '\0fixture:/fixture.js') return harness
          if (id === '\0fixture:./app')
            return 'export const useAppStore = () => ({syncStudyMenuParams(){}})'
          if (id.startsWith('\0fixture:@/api/')) return api
        },
        configureServer(s) {
          s.middlewares.use('/index.html', (_, res) => {
            res.setHeader('Content-Type', 'text/html')
            res.end(
              '<div id="app"></div><script type="module" src="/fixture.js"></script>'
            )
          })
        },
      },
      vue(),
    ],
  })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch({
    channel: process.env.M11_BROWSER_CHANNEL,
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(server.resolvedUrls.local[0] + 'index.html')

  const ja = labels(JA)
  const en = labels(EN)
  assert.equal(ja.unavailable, '利用不可')
  assert.equal(ja.arms, '試験群')
  for (const key of Object.keys(ja)) assert.notEqual(ja[key], en[key], key)
  // A count of participants is one message; the English reads as before (number, space, word).
  assert.equal(fill(en.subjectsCount, { count: 12 }), '12 subjects')
  const counts = (expected) =>
    [12, 10, 6].map((count) => fill(expected.subjectsCount, { count }))

  // Error state and recovery, in Japanese.
  await expect(page.getByText(ja.failed)).toBeVisible()
  await page.getByRole('button', { name: ja.retry }).click()

  // Partial state: the cohort count and the enrollment target could not be read.
  const metric = (term) =>
    page.locator('.design-metrics div').filter({
      has: page.locator('dt', { hasText: term }),
    })
  await expect(metric(ja.arms).locator('dd')).toHaveText('2')
  await expect(metric(ja.cohorts).locator('dd')).toHaveText(ja.unavailable)
  await expect(metric(ja.elements).locator('dd')).toHaveText('3')
  await expect(metric(ja.enrollment).locator('dd')).toHaveText(ja.unavailable)

  // Detail panel: accessible table name, server values as read and escaped once.
  await page.getByText(ja.details).click()
  const table = page.getByRole('table', { name: ja.table })
  await expect(table).toBeVisible()
  await expect(table.getByText('Arm <b>A</b> & "PINE"')).toBeVisible()
  assert.equal(await table.locator('b').count(), 0)
  await expect(table.getByText('Screening <V01>')).toBeVisible()
  await expect(table.getByText('Run-in & wash-out')).toBeVisible()
  await expect(table.getByText('試験群B（プラセボ）')).toBeVisible()
  await expect(table.getByText('Cohort <1>', { exact: true })).toBeVisible()
  for (const count of counts(ja))
    await expect(table.getByText(count, { exact: true })).toBeVisible()
  await expect(page.getByText('Parallel', { exact: true })).toBeVisible()
  await expect(page.getByText('Cohort', { exact: true })).toBeVisible()
  await expect(page.getByText(ja.designClass)).toBeVisible()
  await expect(page.getByText(ja.sourceVariable, { exact: true })).toBeVisible()
  await expect(
    table.getByRole('columnheader', { name: ja.structure })
  ).toBeVisible()
  const readsBefore = await page.evaluate(() => window.fixture.reads.length)

  // ja -> en -> ja: the same screen rewords from what it already read.
  for (const [language, expected] of [
    ['en', en],
    ['ja', ja],
  ]) {
    await page.evaluate((l) => {
      window.fixture.i18n.global.locale.value = l
    }, language)
    await expect(metric(expected.cohorts).locator('dd')).toHaveText(
      expected.unavailable
    )
    await expect(metric(expected.enrollment).locator('dd')).toHaveText(
      expected.unavailable
    )
    await expect(
      page.getByRole('table', { name: expected.table })
    ).toBeVisible()
    await expect(page.getByText(expected.details)).toBeVisible()
    await expect(page.getByText(expected.designClass)).toBeVisible()
    await expect(page.getByText('Arm <b>A</b> & "PINE"')).toBeVisible()
    await expect(page.getByText('Cohort', { exact: true })).toBeVisible()
    for (const count of counts(expected))
      await expect(page.getByText(count, { exact: true })).toBeVisible()
    assert.equal(await page.locator('details').evaluate((d) => d.open), true)
  }
  assert.equal(
    await page.evaluate(() => window.fixture.reads.length),
    readsBefore
  )
  assert.deepEqual(errors, [])
})

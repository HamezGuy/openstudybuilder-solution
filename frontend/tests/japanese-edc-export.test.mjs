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

// PLAN-42: the shipped EDC export screen and its legacy migration comparison, drawn from the shipped English
// and Japanese catalogs with a synthetic study (PS-PINE-204) and a typed double of the EDC export API. Every
// state reads in both languages; values read from the server (codes, paths, details, counts, hashes, names)
// are drawn exactly as read and escaped once; a language change rewords what is on screen without a new read.
const catalog = (language) =>
  JSON.parse(
    readFileSync(
      new URL(`../src/locales/${language}/app.json`, import.meta.url),
      'utf8'
    )
  )
const EN = catalog('en')
const JA = catalog('ja')
const words = (messages) => ({
  ...messages.EdcExport,
  count: messages._global.count,
})

const HASH = 'c'.repeat(64)
const BLOCKER = {
  code: 'USDM_ARM_DATA_ORIGIN_AUTHORITY_REQUIRED',
  path: 'study-arms/Arm_1',
  detail: 'Arm <b>A</b> & "PINE" needs a documented origin.',
}
const ISSUE = {
  code: 'UNKNOWN_REQUIRED_FACT',
  message: 'Population <i>age</i> & "sex" are not recorded.',
  sourcePath: '/population/<ages>',
  targetPath: 'study.population.plannedAge',
  resolution: '参加者の年齢範囲を入力してください。',
}
const CENSUS = {
  kind: 'native_study_collection',
  ref: 'studyCohort<1>',
  detail: 'Cohort "A" & B has no EDC slot.',
}

test('the EDC export screen reads in Japanese and English in every state and keeps server values as read', async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const harness = `
    import 'vuetify/styles'
    import { createApp, reactive } from 'vue'
    import { createI18n } from 'vue-i18n'
    import { createVuetify } from 'vuetify'
    import * as components from 'vuetify/components'
    import * as directives from 'vuetify/directives'
    import EdcExport from '/src/views/studies/EdcExport.vue'
    import en from '/src/locales/en/app.json'
    import ja from '/src/locales/ja/app.json'
    const i18n = createI18n({ legacy: false, locale: 'ja', fallbackLocale: 'en', warnHtmlMessage: false, messages: { en, ja } })
    const store = reactive({ selectedStudy: null, studyId: 'PS-PINE-204', selectedStudyVersion: null })
    window.fixture = { i18n, store, reads: [], downloads: [], mode: 'held', bundle: 'complete', hold: null }
    createApp(EdcExport).use(i18n).use(createVuetify({ components, directives })).mount('#app')
  `
  const store = `export const useStudiesGeneralStore = () => window.fixture.store`
  const loader = `export default { downloadFile(data, type, name) { window.fixture.downloads.push(name) } }`
  // A typed double of the EDC export API module. Every read is counted.
  const api = `
    const f = () => window.fixture
    const refuse = (status, message) => Promise.reject({ response: { status, data: { message } } })
    const snapshot = (uid, version, eligible) => ({
      schema_version: 'osb-authority/1.2', mapping_authority: 'OpenStudyBuilder', study_uid: uid,
      study_version: version == null || Number(version) === 0 ? null : String(version),
      authority_mode: eligible ? 'legacy' : 'enforced', release_eligible: eligible,
      blockers: eligible ? [] : [${JSON.stringify(BLOCKER)}], counts: { arms: 2 }, content_hash: '${HASH}',
    })
    export default {
      getAuthoritySnapshot(uid, version) {
        f().reads.push('snapshot ' + f().mode)
        const answer = () => {
          if (f().mode === 'denied') return refuse(403, 'denied')
          if (f().mode === 'signed-out') return refuse(401, 'signed out')
          if (f().mode === 'unavailable') return refuse(500, 'boom')
          return Promise.resolve({ data: snapshot(uid, version, f().mode === 'eligible') })
        }
        if (f().holdNext) { f().holdNext = false; return new Promise((go) => { f().hold = () => go(answer()) }) }
        return answer()
      },
      getWorkingResource(uid, resource) {
        f().reads.push('resource ' + resource.key)
        if (resource.key === 'criteria') return refuse(403, 'denied')
        if (resource.key === 'objectives') return refuse(503, 'unavailable')
        if (resource.key === 'footnotes') return new Promise(() => {})
        return Promise.resolve({ data: resource.list ? [{}, {}, {}] : { items: [{ study_uid: uid }], total: 4 } })
      },
      getStudyBundle(uid, version) {
        f().reads.push('bundle')
        if (f().bundle === 'refused') return refuse(422, 'Study <PINE> has no "design".')
        if (f().bundle === 'incomplete') return Promise.resolve({ data: { formatVersion: '1.0' } })
        return Promise.resolve({ data: {
          formatVersion: '2.0',
          profile: { id: 'edc-study-exchange/2', modelVersion: '4.0.0' },
          definition: {
            selection: { versionId: 'v2', designId: 'retired-design' },
            document: { study: { id: 'study', name: 'PS-PINE-204 <Pine> & "Cone"', instanceType: 'Study', versions: [
              { id: 'v1', instanceType: 'StudyVersion', studyDesigns: [{ id: 'd1', instanceType: 'InterventionalStudyDesign' }] },
              { id: 'v2', instanceType: 'StudyVersion', versionIdentifier: '2.0 <draft>', studyDesigns: [
                { id: 'd2', instanceType: 'InterventionalStudyDesign', objectives: [{ id: 'o', instanceType: 'Objective' }] },
              ] },
            ] } },
          },
          execution: {
            visits: [{ refKey: 'V1' }, { refKey: 'V2' }],
            forms: { forms: [{ fields: [{}, {}, {}] }] },
            visitFormAssignments: [{ visitRef: 'V1', formRef: 'F1' }],
          },
          extensions: { _osbExport: {
            census: { rows: [${JSON.stringify(CENSUS)}] },
            mappingReport: { issues: [${JSON.stringify(ISSUE)}] },
            mappingAuthority: { mode: 'legacy' },
          } },
        } })
      },
      send(uid, dryRun) {
        f().reads.push('send ' + dryRun)
        return Promise.resolve({ data: { statusCode: 200, edcResponse: { note: '<ok> & "valid"' } } })
      },
    }`
  const cacheDir = await mkdtemp(join(tmpdir(), 'osb-edc-export-test-'))
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    publicDir: false,
    optimizeDeps: {
      entries: [],
      include: [
        'vue',
        'vue-i18n',
        'vuetify',
        'vuetify/components',
        'vuetify/directives',
      ],
    },
    logLevel: 'error',
    appType: 'custom',
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'edc-export-fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            [
              '/fixture.js',
              '@/api/edcExport',
              '@/stores/studies-general',
              '@/utils/exportLoader',
            ].includes(id)
          )
            return '\0fixture:' + id
          if (id.startsWith('@/'))
            return this.resolve('/src/' + id.slice(2), importer, {
              skipSelf: true,
            })
        },
        load(id) {
          if (id === '\0fixture:/fixture.js') return harness
          if (id === '\0fixture:@/api/edcExport') return api
          if (id === '\0fixture:@/stores/studies-general') return store
          if (id === '\0fixture:@/utils/exportLoader') return loader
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
  t.after(async () => {
    await server.close()
    await rm(cacheDir, { recursive: true, force: true })
  })
  await server.listen()
  const browser = await chromium.launch({
    channel: process.env.M11_BROWSER_CHANNEL,
  })
  t.after(() => browser.close())

  const en = words(EN)
  const ja = words(JA)
  for (const key of Object.keys(ja)) assert.notEqual(ja[key], en[key], key)
  assert.equal(ja.resource_arms, '試験群')
  assert.equal(ja.count_unavailable, '利用不可')

  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'warning' && /Not found|Fall back/.test(m.text()))
      errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0] + 'index.html')
  const setLanguage = (language) =>
    page.evaluate((l) => {
      window.fixture.i18n.global.locale.value = l
    }, language)
  const fixture = (change) => page.evaluate(change)
  const reads = () => page.evaluate(() => [...window.fixture.reads])
  // The missing-message detector works: a key absent from both catalogs is reported, then cleared.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.evaluate(() => window.fixture.i18n.global.t('EdcExport.probe'))
  await expect.poll(() => errors.length).toBeGreaterThan(0)
  errors.length = 0
  const heading = page.getByRole('heading', { level: 1 })
  const status = page.locator('[data-cy="edc-release-state"]')
  const countRow = (label) =>
    page
      .locator('[data-cy="edc-working-counts"] tbody tr')
      .filter({
        has: page.getByRole('rowheader', { name: label, exact: true }),
      })
      .locator('td')

  // Empty state: no study selected, nothing read.
  await expect(heading).toHaveText(ja.title)
  await expect(page.getByText(ja.select_study)).toBeVisible()
  await setLanguage('en')
  await expect(heading).toHaveText(en.title)
  await expect(page.getByText(en.select_study)).toBeVisible()
  assert.deepEqual(await reads(), [])

  // Loading, then held with blockers and a partial count table, in Japanese.
  await setLanguage('ja')
  await fixture(() => {
    window.fixture.holdNext = true
    window.fixture.store.selectedStudy = { uid: 'Study_PINE' }
  })
  await expect(heading).toHaveText(
    ja.title_with_study.replace('{study}', 'PS-PINE-204')
  )
  await expect(
    page.getByRole('progressbar', { name: ja.reading_snapshot })
  ).toBeVisible()
  await expect(page.getByText(ja.current_working_version)).toBeVisible()
  await expect(
    page.getByRole('button', { name: ja.refresh_review })
  ).toBeDisabled()
  await fixture(() => window.fixture.hold())
  await expect(status).toContainText(ja.held_title)
  await expect(status).toContainText(ja.held_detail)
  const blockers = page.locator('ul li').filter({ hasText: BLOCKER.code })
  await expect(blockers.locator('strong')).toHaveText(BLOCKER.code)
  await expect(blockers).toContainText(BLOCKER.path)
  await expect(blockers).toContainText(BLOCKER.detail)
  assert.equal(await page.locator('b').count(), 0)
  await expect(page.getByText(ja.snapshot_hash)).toBeVisible()
  await expect(page.locator('code.snapshot-hash')).toHaveText(HASH)
  await expect(page.getByText(ja.design_title)).toBeVisible()
  await expect(page.getByText(ja.design_help)).toBeVisible()
  await expect(
    page.getByRole('columnheader', { name: ja.design_record })
  ).toBeVisible()
  await expect(page.getByRole('columnheader', { name: ja.count })).toBeVisible()
  await expect(countRow(ja.resource_arms)).toHaveText('2')
  await expect(countRow(ja.resource_cohorts)).toHaveText('4')
  await expect(countRow(ja.resource_design_cells)).toHaveText('3')
  await expect(countRow(ja.resource_criteria)).toHaveText(ja.access_denied)
  await expect(countRow(ja.resource_objectives)).toHaveText(
    ja.count_unavailable
  )
  await expect(countRow(ja.resource_footnotes)).toHaveText(ja.count_loading)
  for (const key of Object.keys(ja).filter((k) => k.startsWith('resource_')))
    await expect(countRow(ja[key])).toHaveCount(1)
  await expect(
    page.getByRole('button', { name: ja.download_snapshot })
  ).toBeVisible()
  await page.getByRole('button', { name: ja.download_snapshot }).click()
  assert.deepEqual(await page.evaluate(() => window.fixture.downloads), [
    `OpenStudyBuilder-Study_PINE-${HASH}.json`,
  ])

  // ja -> en -> ja rewords the held screen from what it already read.
  const readsBefore = (await reads()).length
  for (const [language, w] of [
    ['en', en],
    ['ja', ja],
  ]) {
    await setLanguage(language)
    await expect(heading).toHaveText(
      w.title_with_study.replace('{study}', 'PS-PINE-204')
    )
    await expect(status).toContainText(w.held_title)
    await expect(status).toContainText(w.held_detail)
    await expect(page.getByText(w.snapshot_hash)).toBeVisible()
    await expect(countRow(w.resource_criteria)).toHaveText(w.access_denied)
    await expect(countRow(w.resource_objectives)).toHaveText(
      w.count_unavailable
    )
    await expect(countRow(w.resource_footnotes)).toHaveText(w.count_loading)
    await expect(countRow(w.resource_epochs)).toHaveText('4')
    await expect(blockers).toContainText(BLOCKER.detail)
    await expect(
      page.getByRole('button', { name: w.refresh_review })
    ).toBeEnabled()
  }
  assert.equal(
    (await reads()).length,
    readsBefore,
    'a language change read again'
  )

  // Denied, signed out and unavailable, each in both languages. The count table is hidden when access fails.
  for (const [mode, title, detail, table] of [
    ['denied', 'access_denied', 'denied_detail', false],
    ['signed-out', 'sign_in_required', 'signed_out_detail', false],
    ['unavailable', 'unavailable_title', 'unavailable_detail', true],
  ]) {
    await page.evaluate((m) => (window.fixture.mode = m), mode)
    await page.getByRole('button', { name: ja.refresh_review }).click()
    await expect(status).toContainText(ja[title])
    await expect(status).toContainText(ja[detail])
    await expect(page.locator('[data-cy="edc-working-counts"]')).toHaveCount(
      table ? 1 : 0
    )
    await setLanguage('en')
    await expect(status).toContainText(en[title])
    await expect(status).toContainText(en[detail])
    await setLanguage('ja')
  }

  // A chosen study version is named in each language.
  await page.evaluate(() => {
    window.fixture.mode = 'eligible'
    window.fixture.store.selectedStudyVersion = '2.0'
  })
  await expect(status).toContainText(ja.eligible_title)
  await expect(status).toContainText(ja.eligible_detail)
  await expect(
    page.getByText(ja.selected_study_version_value.replace('{version}', '2.0'))
  ).toBeVisible()
  await setLanguage('en')
  await expect(
    page.getByText(en.selected_study_version_value.replace('{version}', '2.0'))
  ).toBeVisible()
  await expect(status).toContainText(en.eligible_title)
  await setLanguage('ja')

  // The legacy comparison: a client-side shape refusal rewords; a server refusal is shown as read.
  const comparison = page.getByRole('button', {
    name: JA.EdcExport.preview_action,
  })
  await page.evaluate(() => (window.fixture.bundle = 'incomplete'))
  await comparison.click()
  const failure = page.getByRole('alert')
  await expect(failure).toHaveText(ja.incomplete_exchange)
  await setLanguage('en')
  await expect(failure).toHaveText(en.incomplete_exchange)
  await setLanguage('ja')
  await page.evaluate(() => (window.fixture.bundle = 'refused'))
  await comparison.click()
  await expect(failure).toHaveText('Study <PINE> has no "design".')

  // The built comparison file: selection, mapping issues, census rows and canonical content.
  await page.evaluate(() => (window.fixture.bundle = 'complete'))
  await comparison.click()
  await expect(page.getByText(ja.usdm_draft_note)).toBeVisible()
  const cell = (label) =>
    page
      .locator('tr')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('td')
      .nth(1)
  await expect(cell(ja.study_name)).toHaveText('PS-PINE-204 <Pine> & "Cone"')
  await expect(cell(ja.selected_study_version)).toHaveText('2.0 <draft>')
  await expect(cell(ja.selected_design)).toHaveText(ja.selection_required)
  await expect(cell(ja.acquisition_fields)).toHaveText('3')
  await expect(cell(ja.assignments)).toHaveText('1')
  await expect(
    page.getByText(
      ja.selection_incomplete
        .replace('{versions}', '2')
        .replace('{designs}', '2')
    )
  ).toBeVisible()
  const issues = page.locator('[data-cy="edc-mapping-issues"]')
  await expect(issues).toContainText(ja.mapping_issues_intro)
  const issue = issues.locator('li')
  await expect(issue.locator('strong')).toHaveText(ISSUE.code)
  await expect(issue.locator('span').first()).toHaveText(
    `${ISSUE.code}：${ISSUE.message}`
  )
  await expect(issue).toContainText(
    ja.issue_source.replace('{path}', ISSUE.sourcePath)
  )
  await expect(issue).toContainText(
    ja.issue_target.replace('{path}', ISSUE.targetPath)
  )
  await expect(issue).toContainText(ISSUE.resolution)
  assert.equal(await issue.locator('i').count(), 0)
  const census = page.locator('.v-alert li').filter({ hasText: CENSUS.kind })
  await expect(census.locator('strong')).toHaveText(CENSUS.kind)
  await expect(census).toHaveText(
    `${CENSUS.kind} — ${CENSUS.ref}：${CENSUS.detail}`
  )
  await page.getByRole('button', { name: ja.canonical_title }).click()
  await expect(page.getByText(ja.canonical_help)).toBeVisible()
  await expect(
    page.getByRole('columnheader', { name: ja.study_element })
  ).toBeVisible()
  await expect(
    page.getByRole('cell', { name: 'InterventionalStudyDesign', exact: true })
  ).toBeVisible()
  await expect(page.getByText(ja.dry_run_note)).toBeVisible()
  await page.getByRole('button', { name: JA.EdcExport.dry_run_action }).click()
  await expect(
    page.getByText(JA.EdcExport.dry_run_result.replace('{status}', '200'))
  ).toBeVisible()

  // ja -> en -> ja on the built file: no new read, the open panel stays open, server values unchanged.
  const readsBuilt = (await reads()).length
  for (const [language, w] of [
    ['en', en],
    ['ja', ja],
  ]) {
    await setLanguage(language)
    const colon = language === 'ja' ? '：' : ': '
    await expect(page.getByText(w.usdm_draft_note)).toBeVisible()
    await expect(cell(w.selected_design)).toHaveText(w.selection_required)
    await expect(cell(w.acquisition_fields)).toHaveText('3')
    await expect(issue.locator('span').first()).toHaveText(
      `${ISSUE.code}${colon}${ISSUE.message}`
    )
    await expect(issue).toContainText(
      w.issue_source.replace('{path}', ISSUE.sourcePath)
    )
    await expect(census).toHaveText(
      `${CENSUS.kind} — ${CENSUS.ref}${colon}${CENSUS.detail}`
    )
    await expect(page.getByText(w.canonical_help)).toBeVisible()
    await expect(
      page.getByRole('columnheader', { name: w.study_element })
    ).toBeVisible()
    await expect(page.getByText(w.dry_run_note)).toBeVisible()
  }
  assert.equal(
    (await reads()).length,
    readsBuilt,
    'a language change read again'
  )
  assert.ok((await reads()).includes('send true'))
  assert.deepEqual(errors, [])
})

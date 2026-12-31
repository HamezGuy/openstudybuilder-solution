import { test, expect } from '../helpers/test.js'
import { setupConsoleSpy } from '../helpers/consoleSpy.js'
import { seedDemoAuth } from '../helpers/seedAuth.js'

// Each entry is a route whose primary v-data-table should hold at least one
// data row in demo mode. Catches "the demo paginated wrapper changed shape and
// the table silently empties" regressions that smoke-without-row-assertions
// would miss.
const TABLE_ROUTES = [
  ['Sponsor codelists', '/library/sponsor'],
  ['Activities', '/library/activities/activities'],
  ['Activity instances', '/library/activities/activity-instances'],
  ['Activity item classes', '/library/activities/activity-item-classes'],
  [
    'Activity instance classes',
    '/library/activities/activity-instance-classes',
  ],
  ['Units', '/library/units'],
  ['CT catalogues', '/library/ct_catalogues'],
  ['Compounds', '/library/interventions/compounds'],
  ['Endpoint instances', '/library/endpoints'],
  ['Criteria instances', '/library/criteria_instances'],
  [
    'Study compound dosings',
    '/studies/Study_000001/study_interventions/study_compound_dosings',
  ],
]

test('the first table read is immediate and typing issues only the final search', async ({ page }) => {
  await page.addInitScript(seedDemoAuth)
  await page.addInitScript(() => {
    window.nsvReads = []
    Object.defineProperty(window, '__demoLastRead', {
      set(read) {
        if (read.params?.is_nsv) window.nsvReads.push(read.params)
      },
    })
  })
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'))
  await page.goto('/library/activities/non-standard-variables')
  const table = page.locator('[data-cy="data-table"]')
  await expect(table).toBeAttached()
  await page.clock.runFor(100)
  await expect(table.locator('tbody tr.v-data-table__tr').first()).toBeVisible()
  const search = page.locator('[data-cy="search-field"] input')
  await page.evaluate(() => { window.nsvReads.length = 0 })
  await search.fill('first')
  await page.clock.runFor(150)
  await search.fill('last')
  await page.clock.runFor(150)
  expect(await page.evaluate(() => window.nsvReads)).toEqual([])
  await page.clock.runFor(500)
  const reads = await page.evaluate(() => window.nsvReads)
  expect(reads).toHaveLength(1)
  expect(reads[0].filters).toContain('last')
})

for (const [label, path] of TABLE_ROUTES) {
  test(`smoke: ${label} table loads at least one data row`, async ({
    page,
  }) => {
    await page.addInitScript(seedDemoAuth)

    const spy = setupConsoleSpy(page)

    await page.goto(path)

    const dataRows = page.locator(
      '.v-data-table tbody tr:not(.v-data-table-rows-no-data):not(.v-data-table-rows-loading)'
    )

    await expect(dataRows.first()).toBeVisible({ timeout: 20_000 })
    expect(await dataRows.count()).toBeGreaterThan(0)

    spy.assertClean()
  })
}

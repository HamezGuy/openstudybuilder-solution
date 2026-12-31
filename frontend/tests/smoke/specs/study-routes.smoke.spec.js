import { test, expect } from '../helpers/test.js'
import { setupConsoleSpy } from '../helpers/consoleSpy.js'
import { seedDemoAuth } from '../helpers/seedAuth.js'

const SEED_STUDY_UID = 'Study_000001'
const structure = `/studies/${SEED_STUDY_UID}/study_structure`

test('study structure opens each selected panel and resolves an unknown tab to Overview', async ({ page }) => {
  await page.addInitScript(seedDemoAuth)
  await page.goto(`${structure}/unknown-tab`)
  await expect(page).toHaveURL(new RegExp(structure + '/overview$'))
  await expect(page.locator('.design-metrics dd').first()).toBeVisible()
  for (const key of ['arms', 'branches', 'cohorts', 'epochs', 'elements', 'visits', 'design_matrix', 'disease_milestones']) {
    const link = page.locator(`a[href="${structure}/${key}"]:visible`).first()
    const title = (await link.innerText()).trim()
    await link.click()
    await expect(page).toHaveURL(new RegExp(structure + '/' + key + '$'))
    const panel = page.getByRole('region', { name: title, exact: true })
    // The visits open on their timeline; its table is behind the view switch.
    if (key === 'visits') await panel.locator('[data-cy="visit-view-type-table"]').click()
    await expect(panel.locator('[data-cy="data-table"] tbody tr:not(.v-data-table-rows-loading)').first()).toBeVisible()
  }
})

test('an unavailable structure panel offers to reload the same selected tab', async ({ page }) => {
  await page.addInitScript(seedDemoAuth)
  await page.goto(`${structure}/overview`)
  await expect(page.locator('.design-metrics dd').first()).toBeVisible()
  // The rest of the application is already running. Only the newly selected
  // panel's uncached module is unavailable in this simulated deployment change.
  await page.route('**/assets/*.js', route => route.abort())
  await page.locator(`a[href="${structure}/arms"]:visible`).first().click()
  await expect(page.getByRole('alert').filter({ hasText: 'could not be loaded' })).toBeVisible()
  await page.unroute('**/assets/*.js')
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page).toHaveURL(new RegExp(structure + '/arms$'))
  await expect(page.getByRole('region', {name:'Study Arms'}).locator('[data-cy="data-table"] tbody tr.v-data-table__tr').first()).toBeVisible()
})

test('smoke: StudyStatus (study-required route) renders without crashes', async ({
  page,
}) => {
  await page.addInitScript(seedDemoAuth)

  const spy = setupConsoleSpy(page)

  await page.goto(`/studies/${SEED_STUDY_UID}/study_status`)

  await expect(page.locator('.page-title').first()).toBeVisible({
    timeout: 15_000,
  })

  spy.assertClean()
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import { sbomSources } from '../../scripts/sbomAssets.mjs'

const frontend = new URL('../../', import.meta.url)

// A file the page asks for and the server does not have comes back as the
// application's own index.html, so the page would show markup and no error.
test('every component on the About page has a license and an inventory to show', async () => {
  const page = await readFile(
    new URL('src/components/layout/AboutPage.vue', frontend),
    'utf8'
  )
  const listed = [...page.matchAll(/component: '([^']+)'/g)].map((m) => m[1])
  const [, block] = page.match(/const components = \[([^\]]+)\]/)
  const fetched = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1])

  assert.ok(listed.length > 0)
  assert.deepEqual(fetched.toSorted(), listed.toSorted())
  for (const component of fetched) {
    const license = await readFile(
      new URL(`public/LICENSE-${component}.md`, frontend),
      'utf8'
    )
    assert.match(license, /^## NOTICE/, `LICENSE-${component}.md`)
    assert.ok(sbomSources[`sbom-${component}.md`], `sbom-${component}.md`)
  }
})

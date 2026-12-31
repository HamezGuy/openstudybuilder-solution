import { test } from 'node:test'

import {
  createContract,
  loadSpec,
  resolveSpecPath,
} from '../shared/openapiContract.mjs'
import { studyHandlers } from '../../src/demo/fixtures/studies.js'
import { libraryHandlers } from '../../src/demo/fixtures/library.js'
import { crfHandlers } from '../../src/demo/fixtures/crfs.js'

// Validate that every hand-tuned demo handler returns a payload that conforms
// to the success-response schema declared by the OpenAPI spec. This catches
// drift when the API renames a field, adds a required property, or tightens
// an enum — the schema walker happily generates from the new shape, but the
// hand-tuned overrides are frozen until somebody updates them.
//
// Validates only what we care about for drift detection: required props,
// type compatibility, enum membership, $ref resolution. Skips numeric
// constraints, string formats, and additionalProperties — schemas that
// change on those axes don't tend to break demo mode in practice.
//
// The walker is shared with the smoke suite's request check; see
// tests/shared/openapiContract.mjs.

const spec = loadSpec(resolveSpecPath())
const { findOp, validate } = createContract(spec)

/* ----- regex → sample path ----- */

function sampleForParam(name) {
  if (name === 'uid') return 'Study_000001'
  return `Demo_${name}`
}

function regexToSamplePath(re) {
  let s = re.source
  if (s.startsWith('^')) s = s.slice(1)
  if (s.endsWith('$')) s = s.slice(0, -1)
  s = s.replaceAll(String.raw`\/`, '/').replaceAll(String.raw`\.`, '.')
  s = s.replaceAll(/\(\?<([^>]+)>[^)]+\)/g, (_, name) => sampleForParam(name))
  return s
}

function extractRouteParams(re, sample) {
  const m = sample.match(re)
  return m?.groups ?? {}
}

/* ----- test cases ----- */

const codelistTermsHandler = libraryHandlers.find(
  (handler) =>
    handler.method === 'GET' && handler.regex.test('/ct/codelists/terms')
)

const cases = [
  ...studyHandlers.map((h) => ({ ...h, source: 'studyHandlers' })),
  ...libraryHandlers.map((h) => ({ ...h, source: 'libraryHandlers' })),
  ...crfHandlers.map((h) => ({ ...h, source: 'crfHandlers' })),
  ...['SEMTCDT', 'CODMDT', 'AGE_AT_BASELINE_RL', 'AGE_GRP_RL'].map(
    (submissionValue) => ({
      ...codelistTermsHandler,
      source: 'libraryHandlers',
      params: { codelist_submission_value: submissionValue },
    })
  ),
]

// A handler that answers only some queries or uids returns undefined for the
// rest, and mockBackend falls through to the spec-generated walker. Such a
// handler names the query that reaches its hand-tuned case in `sampleParams`
// and the path that does in `samplePath`.
function syntheticCtx(handler, samplePath) {
  return {
    method: handler.method,
    path: samplePath,
    params: structuredClone(handler.params ?? handler.sampleParams ?? {}),
    data: {},
    state: {},
    persist: () => {},
    clone: (v) => (v == null ? v : structuredClone(v)),
    specInfo: spec.info,
    routeParams: extractRouteParams(handler.regex, samplePath),
  }
}

for (const handler of cases) {
  const samplePath = handler.samplePath ?? regexToSamplePath(handler.regex)
  const query = handler.params ? `?${new URLSearchParams(handler.params)}` : ''
  const label = `${handler.method} ${samplePath}${query} (${handler.source})`

  test(label, async (t) => {
    const op = findOp(handler.method, samplePath)
    if (op === null) {
      t.skip(`no OpenAPI operation matches ${handler.method} ${samplePath}`)
      return
    }
    if (op.responseSchema == null) {
      t.skip(`OpenAPI op for ${label} has no JSON success-response schema`)
      return
    }

    const result = await handler.respond(syntheticCtx(handler, samplePath))
    if (result === undefined) {
      throw new Error(
        `${label} fell through to the schema walker, so its hand-tuned ` +
          'payload was not checked: give the handler sampleParams or a ' +
          'samplePath that reach it'
      )
    }
    const status = result?.status ?? 200
    if (status >= 400) {
      t.skip(`handler returned status ${status} (skipped — error path)`)
      return
    }

    // A listing asked for some fields leaves out the others, as on the API.
    const sparse = Boolean(handler.sampleParams?.fields)
    const errors = validate(
      result?.data ?? null,
      op.responseSchema,
      '$',
      [],
      0
    ).filter((e) => !(sparse && e.msg === 'required property missing'))
    if (errors.length > 0) {
      const shown = errors
        .slice(0, 15)
        .map((e) => `  ${e.path}: ${e.msg}`)
        .join('\n')
      const more =
        errors.length > 15 ? `\n  ... and ${errors.length - 15} more` : ''
      throw new Error(
        `${errors.length} schema mismatch(es) for ${label}\n` +
          `against ${op.method} ${op.template}:\n${shown}${more}`
      )
    }
  })
}

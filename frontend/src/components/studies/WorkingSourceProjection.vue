<template>
  <section v-if="problem || (page && page.status !== 'unbound')" class="mb-4">
    <v-alert v-if="problem" type="warning" variant="tonal" role="status">
      {{ $t('WorkingSourceSchedule.read_failed') }}
      <v-btn variant="text" @click="read(offset)">{{
        $t('WorkingSourceSchedule.retry')
      }}</v-btn>
    </v-alert>
    <details
      v-if="page && page.status !== 'unbound'"
      class="pa-3 border rounded"
    >
      <summary>
        <!-- One message around the title, the number of records and the rows with warnings, all counted by the server. -->
        <i18n-t
          :keypath="
            page.rowsWithWarnings
              ? 'WorkingSourceSchedule.summary_with_warnings'
              : 'WorkingSourceSchedule.summary'
          "
          tag="span"
          scope="global"
        >
          <template #title>{{
            $t(
              scheduleOnly
                ? 'WorkingSourceSchedule.title'
                : 'WorkingSourceSchedule.all_title'
            )
          }}</template>
          <template #total>{{ page.total }}</template>
          <template #warnings>
            <span class="text-warning">{{
              $t('WorkingSourceSchedule.warning_count', {
                count: page.rowsWithWarnings,
              })
            }}</span>
          </template>
        </i18n-t>
      </summary>
      <p v-if="page.status === 'awaiting-source'" class="mt-2">
        {{ $t('WorkingSourceSchedule.awaiting') }}
      </p>
      <template v-else>
        <p
          v-if="page.retained || page.withdrawn || page.missing"
          class="mt-2"
          role="status"
        >
          {{
            $t('WorkingSourceSchedule.coverage', {
              retained: page.retained,
              withdrawn: page.withdrawn,
              missing: page.missing,
            })
          }}
        </p>
        <p v-if="linksUnavailable" class="text-warning" role="status">
          {{ $t('WorkingSourceSchedule.links_unavailable') }}
        </p>
        <v-table density="compact">
          <thead>
            <tr>
              <th>
                {{
                  $t(
                    scheduleOnly
                      ? 'WorkingSourceSchedule.visit'
                      : 'WorkingSourceSchedule.family'
                  )
                }}
              </th>
              <th>
                {{
                  $t(
                    scheduleOnly
                      ? 'WorkingSourceSchedule.activity'
                      : 'WorkingSourceSchedule.record'
                  )
                }}
              </th>
              <th>{{ $t('WorkingSourceSchedule.evidence') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in page.items" :key="row.unitId">
              <td>
                {{
                  scheduleOnly
                    ? row.fields.visitLabel ||
                      (row.kind === 'STUDY_VISIT' && row.label) ||
                      row.visitId ||
                      '—'
                    : row.kind === 'sourceReview'
                      ? $t('WorkingSourceSchedule.review_record')
                      : row.kind
                }}
              </td>
              <td>
                {{
                  scheduleOnly
                    ? row.activity || row.activityId || '—'
                    : row.label || row.unitId
                }}
              </td>
              <td>
                <p v-if="row.sourceStatus === 'retained'" class="text-warning">
                  {{ $t('WorkingSourceSchedule.retained') }}
                </p>
                <p v-if="row.sourceStatus === 'withdrawn'" class="text-warning">
                  {{
                    $t(
                      row.kind === 'sourceReview'
                        ? 'WorkingSourceSchedule.historical_review'
                        : 'WorkingSourceSchedule.withdrawn'
                    )
                  }}
                </p>
                <div
                  v-for="warning in row.warnings"
                  :key="warning"
                  class="text-warning"
                >
                  {{ warningText(warning) }}
                </div>
                <details v-if="placements[row.unitId]">
                  <summary>
                    {{ $t('WorkingSourceSchedule.draft_links') }}
                  </summary>
                  <div v-for="role in ['visit', 'activity']" :key="role">
                    <i18n-t
                      keypath="WorkingSourceSchedule.link_line"
                      tag="span"
                      scope="global"
                    >
                      <template #role
                        ><strong>{{
                          $t('WorkingSourceSchedule.' + role)
                        }}</strong></template
                      >
                      <template #state>{{
                        $t(
                          'WorkingSourceSchedule.link_' +
                            placements[row.unitId][role].state
                        )
                      }}</template>
                    </i18n-t>
                    <ul v-if="placements[row.unitId][role].candidates.length">
                      <li
                        v-for="candidate in placements[row.unitId][role]
                          .candidates"
                        :key="candidate.unitId"
                      >
                        {{ candidate.label || candidate.unitId }} ·
                        {{ candidate.citation.sourceLocator }}
                        <span v-if="candidate.epoch?.candidates.length">
                          ·
                          {{
                            $t('WorkingSourceSchedule.epoch_candidates', {
                              epochs: candidate.epoch.candidates
                                .map((epoch) => epoch.label || epoch.epochId)
                                .join(' / '),
                              state: $t(
                                'WorkingSourceSchedule.link_' +
                                  candidate.epoch.state
                              ),
                            })
                          }}
                        </span>
                        <span
                          v-for="(state, field) in candidate.prerequisiteStates"
                          :key="field"
                        >
                          · {{ field }} ({{ state }})</span
                        >
                      </li>
                    </ul>
                  </div>
                </details>
                <details>
                  <summary>
                    {{ $t('WorkingSourceSchedule.view_evidence') }}
                  </summary>
                  <blockquote v-if="row.exactQuote">
                    {{ row.exactQuote }}
                  </blockquote>
                  <div
                    v-else-if="
                      row.kind === 'sourceReview' && row.fields.sourceText
                    "
                  >
                    <strong>{{
                      $t('WorkingSourceSchedule.reported_reading')
                    }}</strong>
                    <p>{{ row.fields.sourceText }}</p>
                  </div>
                  <div
                    v-if="
                      row.kind === 'sourceReview' &&
                      row.fields.sourceReview?.originalPassage
                    "
                  >
                    <strong>{{
                      $t('WorkingSourceSchedule.cited_passage')
                    }}</strong>
                    <blockquote>
                      {{ row.fields.sourceReview.originalPassage.text }}
                    </blockquote>
                  </div>
                  <pre class="source-proof">{{
                    JSON.stringify(row, null, 2)
                  }}</pre>
                </details>
              </td>
            </tr>
          </tbody>
        </v-table>
        <div v-if="page.total > size" class="d-flex align-center ga-3 mt-2">
          <v-btn
            variant="text"
            :disabled="loading || offset === 0"
            @click="read(Math.max(0, offset - size))"
            >{{ $t('WorkingSourceSchedule.previous') }}</v-btn
          >
          <span>{{
            $t('WorkingSourceSchedule.range_of_total', {
              first: offset + 1,
              last: offset + page.items.length,
              total: page.total,
            })
          }}</span>
          <v-btn
            variant="text"
            :disabled="loading || page.nextOffset == null"
            @click="read(page.nextOffset)"
            >{{ $t('WorkingSourceSchedule.next') }}</v-btn
          >
        </div>
      </template>
    </details>
  </section>
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import study from '@/api/study'

const props = defineProps({
  studyUid: { type: String, required: true },
  scheduleOnly: { type: Boolean, default: false },
})
const { t } = useI18n()
const page = ref(null)
const offset = ref(0)
const problem = ref(false)
const loading = ref(false)
const placements = ref({})
const linksUnavailable = ref(false)
const size = 25
let controller

function warningText(reason) {
  if (reason === 'SOURCE_REVIEW_REQUIRED')
    return t('WorkingSourceSchedule.review_required')
  if (reason === 'SOURCE_QUOTATION_NORMALIZED')
    return t('WorkingSourceSchedule.normalized_quote')
  if (reason === 'SOURCE_QUOTATION_MISMATCH')
    return t('WorkingSourceSchedule.mismatched_quote')
  if (reason === 'SOURCE_QUOTATION_UNASSESSED')
    return t('WorkingSourceSchedule.unassessed_quote')
  if (reason.startsWith('DEPENDENCY_UNRESOLVED:visit:'))
    return t('WorkingSourceSchedule.unplaced_visit')
  if (reason.startsWith('VISIT_SOURCE_PREREQUISITES_UNRESOLVED:'))
    return t('WorkingSourceSchedule.unresolved_visit')
  return reason.replaceAll('_', ' ').replaceAll('+', ', ').replace(':', ' · ')
}

async function read(start) {
  controller?.abort()
  const request = new AbortController()
  controller = request
  loading.value = true
  problem.value = false
  try {
    const params = { offset: start, limit: size }
    if (start && page.value) params.generation = page.value.generation
    const result = await study.getWorkingSourceProjection(
      props.studyUid,
      props.scheduleOnly,
      params,
      request.signal
    )
    if (!request.signal.aborted) {
      page.value = result.data
      offset.value = start
      placements.value = {}
      linksUnavailable.value = false
      const units = props.scheduleOnly
        ? result.data.items
            .filter(
              (row) =>
                row.kind === 'STUDY_ACTIVITY_SCHEDULE' &&
                row.sourceStatus === 'observed'
            )
            .map((row) => row.unitId)
        : []
      if (units.length) {
        try {
          const { data } = await study.getWorkingSchedulePlacements(
            props.studyUid,
            result.data.generation,
            units,
            request.signal
          )
          if (
            data.generation !== result.data.generation ||
            data.digest !== result.data.digest
          )
            throw new Error('SOURCE_EDITION_CHANGED')
          if (!request.signal.aborted)
            placements.value = Object.fromEntries(
              data.items.map((item) => [item.assignmentUnitId, item])
            )
        } catch {
          if (!request.signal.aborted) linksUnavailable.value = true
        }
      }
    }
  } catch (error) {
    if (request.signal.aborted) return
    if (start && error.response?.status === 409) return read(0)
    problem.value = true
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}
watch(
  [() => props.studyUid, () => props.scheduleOnly],
  () => {
    page.value = null
    offset.value = 0
    read(0)
  },
  { immediate: true }
)
onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.source-proof {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 20rem;
  overflow-y: auto;
}
summary {
  cursor: pointer;
}
</style>

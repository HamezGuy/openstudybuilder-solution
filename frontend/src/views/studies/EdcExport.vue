<template>
  <div class="px-4">
    <h1 class="page-title">
      {{
        studyUid
          ? $t('EdcExport.title_with_study', { study: studyId || studyUid })
          : $t('EdcExport.title')
      }}
    </h1>
    <p v-if="!studyUid">{{ $t('EdcExport.select_study') }}</p>
    <template v-else>
      <v-card class="mb-4" elevation="1">
        <v-card-title>{{ $t('EdcExport.release_snapshot') }}</v-card-title>
        <v-card-text>
          <p class="mb-3">{{ versionLabel }}</p>
          <v-progress-linear
            v-if="!review"
            indeterminate
            :aria-label="$t('EdcExport.reading_snapshot')"
          />
          <template v-else>
            <v-alert
              :type="presentation.type"
              :title="$t(presentation.title)"
              role="status"
              data-cy="edc-release-state"
            >
              {{ $t(presentation.detail) }}
            </v-alert>
            <ul v-if="review.blockers?.length" class="ml-5 mt-3">
              <li
                v-for="(blocker, index) in review.blockers"
                :key="index"
                class="mb-2"
              >
                <strong>{{ blocker.code }}</strong>
                <div v-if="blocker.path">{{ blocker.path }}</div>
                <div>{{ blocker.detail }}</div>
              </li>
            </ul>
            <div v-if="review.hash" class="mt-3 text-wrap">
              {{ $t('EdcExport.snapshot_hash') }}
              <code class="snapshot-hash">{{ review.hash }}</code>
            </div>
          </template>
          <v-btn
            class="mt-4"
            variant="outlined"
            :disabled="!review"
            @click="refresh++"
            >{{ $t('EdcExport.refresh_review') }}</v-btn
          >
          <v-btn
            v-if="snapshot"
            class="mt-4 ml-2"
            variant="outlined"
            @click="downloadSnapshot"
          >
            {{ $t('EdcExport.download_snapshot') }}
          </v-btn>
        </v-card-text>
      </v-card>
      <v-card
        v-if="review && !['denied', 'signed-out'].includes(review.state)"
        class="mb-4"
        elevation="1"
      >
        <v-card-title>{{ $t('EdcExport.design_title') }}</v-card-title>
        <v-card-text>
          <p>{{ $t('EdcExport.design_help') }}</p>
          <v-table density="compact" class="mt-3" data-cy="edc-working-counts">
            <thead>
              <tr>
                <th scope="col">{{ $t('EdcExport.design_record') }}</th>
                <th scope="col">{{ $t('_global.count') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="resource in workingResources" :key="resource.key">
                <th scope="row">{{ $t(resource.labelKey) }}</th>
                <td>{{ displayCount(resource.key) }}</td>
              </tr>
            </tbody>
          </v-table>
        </v-card-text>
      </v-card>
      <EdcLegacyComparison
        v-if="review?.mode === 'legacy'"
        :key="studyUid + '/' + studyVersion"
      />
    </template>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useStudiesGeneralStore } from '@/stores/studies-general'
import edcExport from '@/api/edcExport'
import exportLoader from '@/utils/exportLoader'
import EdcLegacyComparison from '@/components/studies/EdcLegacyComparison.vue'
import {
  loadWorkingCounts,
  readFailure,
  reviewSnapshot,
  workingResources,
} from '@/utils/edcReleaseReview'

const { t } = useI18n()
const store = useStudiesGeneralStore()
const studyUid = computed(() => store.selectedStudy?.uid)
const studyId = computed(() => store.studyId)
const studyVersion = computed(() => store.selectedStudyVersion)
const versionLabel = computed(() =>
  studyVersion.value == null || Number(studyVersion.value) === 0
    ? t('EdcExport.current_working_version')
    : t('EdcExport.selected_study_version_value', {
        version: studyVersion.value,
      })
)
const refresh = ref(0)
const review = ref(null)
const snapshot = shallowRef(null)
const counts = ref({})

// Message keys per review state; the state codes come from edcReleaseReview and never from display text.
const presentations = {
  eligible: {
    type: 'success',
    title: 'EdcExport.eligible_title',
    detail: 'EdcExport.eligible_detail',
  },
  held: {
    type: 'warning',
    title: 'EdcExport.held_title',
    detail: 'EdcExport.held_detail',
  },
  denied: {
    type: 'error',
    title: 'EdcExport.access_denied',
    detail: 'EdcExport.denied_detail',
  },
  'signed-out': {
    type: 'warning',
    title: 'EdcExport.sign_in_required',
    detail: 'EdcExport.signed_out_detail',
  },
  unavailable: {
    type: 'error',
    title: 'EdcExport.unavailable_title',
    detail: 'EdcExport.unavailable_detail',
  },
}
const presentation = computed(() => presentations[review.value?.state])

const countStates = {
  denied: 'EdcExport.access_denied',
  'signed-out': 'EdcExport.sign_in_required',
  unavailable: 'EdcExport.count_unavailable',
}

function displayCount(key) {
  const count = review.value?.counts?.[key] ?? counts.value[key]?.count
  if (count != null) return count
  const state = counts.value[key]?.state
  return t(countStates[state] ?? 'EdcExport.count_loading')
}

function downloadSnapshot() {
  if (!snapshot.value) return
  exportLoader.downloadFile(
    JSON.stringify(snapshot.value, null, 2),
    'application/json',
    `OpenStudyBuilder-${snapshot.value.study_uid}-${snapshot.value.content_hash}.json`
  )
}

watch(
  [studyUid, studyVersion, refresh],
  async ([uid, version], previous, onCleanup) => {
    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    review.value = null
    snapshot.value = null
    counts.value = {}
    if (!uid) return
    let result
    try {
      const { data } = await edcExport.getAuthoritySnapshot(
        uid,
        version,
        signal
      )
      result = reviewSnapshot(data, uid, version)
      if (!signal.aborted) snapshot.value = data
    } catch (error) {
      result = readFailure(error)
    }
    if (signal.aborted) return
    review.value = result
    await loadWorkingCounts(
      edcExport,
      uid,
      version,
      result,
      signal,
      (key, value) => {
        counts.value[key] = value
      }
    )
  },
  { immediate: true }
)
</script>

<style scoped>
.snapshot-hash {
  overflow-wrap: anywhere;
}
</style>

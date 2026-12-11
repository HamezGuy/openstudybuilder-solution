<template>
  <div>
    <v-card class="mb-4" elevation="1">
      <v-card-title>{{ $t('EdcExport.preview_title') }}</v-card-title>
      <v-card-text>
        <p class="mb-4">{{ $t('EdcExport.preview_help') }}</p>
        <v-btn
          color="primary"
          :loading="loadingBundle"
          :disabled="!studyUid"
          data-cy="edc-preview-bundle"
          @click="loadBundle"
        >
          {{ $t('EdcExport.preview_action') }}
        </v-btn>
        <v-btn
          v-if="bundle"
          class="ml-4"
          variant="outlined"
          data-cy="edc-download-bundle"
          @click="downloadBundle"
        >
          {{ $t('EdcExport.download_action') }}
        </v-btn>
        <v-alert
          v-if="bundleError"
          type="error"
          class="mt-4"
          :text="bundleError"
          role="alert"
        />

        <template v-if="bundle && review">
          <v-alert type="info" class="mt-4">
            {{ $t('EdcExport.usdm_draft_note') }}
          </v-alert>
          <v-table class="mt-6" density="compact">
            <tbody>
              <tr>
                <td>{{ $t('EdcExport.study_name') }}</td>
                <td>{{ review.name }}</td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.selected_study_version') }}</td>
                <td>
                  {{ review.version ?? $t('EdcExport.selection_required') }}
                </td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.selected_design') }}</td>
                <td>
                  {{ review.design ?? $t('EdcExport.selection_required') }}
                </td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.visits') }}</td>
                <td>{{ review.counts.visits }}</td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.forms') }}</td>
                <td>{{ review.counts.forms }}</td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.acquisition_fields') }}</td>
                <td>{{ review.counts.fields }}</td>
              </tr>
              <tr>
                <td>{{ $t('EdcExport.assignments') }}</td>
                <td>{{ review.counts.assignments }}</td>
              </tr>
            </tbody>
          </v-table>
          <v-alert v-if="!review.selectionComplete" type="warning" class="mt-4">
            {{
              $t('EdcExport.selection_incomplete', {
                versions: review.counts.versions,
                designs: review.counts.designs,
              })
            }}
          </v-alert>
          <v-alert
            v-if="review.mappingReport?.issues?.length"
            type="warning"
            class="mt-4"
            data-cy="edc-mapping-issues"
          >
            <p>{{ $t('EdcExport.mapping_issues_intro') }}</p>
            <ul>
              <li
                v-for="(issue, index) in review.mappingReport.issues"
                :key="index"
              >
                <i18n-t
                  keypath="EdcExport.issue_line"
                  tag="span"
                  scope="global"
                >
                  <template #code>
                    <strong>{{ issue.code }}</strong>
                  </template>
                  <template #message>{{ issue.message }}</template>
                </i18n-t>
                <div v-if="issue.sourcePath">
                  {{ $t('EdcExport.issue_source', { path: issue.sourcePath }) }}
                </div>
                <div v-if="issue.targetPath">
                  {{ $t('EdcExport.issue_target', { path: issue.targetPath }) }}
                </div>
                <div v-if="issue.resolution">{{ issue.resolution }}</div>
              </li>
            </ul>
          </v-alert>
          <v-expansion-panels class="mt-4">
            <v-expansion-panel :title="$t('EdcExport.canonical_title')">
              <v-expansion-panel-text>
                <p>{{ $t('EdcExport.canonical_help') }}</p>
                <v-table density="compact">
                  <thead>
                    <tr>
                      <th scope="col">{{ $t('EdcExport.study_element') }}</th>
                      <th scope="col">{{ $t('_global.count') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="entity in review.entities" :key="entity.name">
                      <td>{{ entity.name }}</td>
                      <td>{{ entity.count }}</td>
                    </tr>
                  </tbody>
                </v-table>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>

          <v-alert
            v-if="censusRows.length === 0"
            type="info"
            class="mt-4"
            :text="$t('EdcExport.census_clean')"
          />
          <v-alert v-else type="warning" class="mt-4">
            <div class="mb-2">
              {{
                $t('EdcExport.census_warnings', { count: censusRows.length })
              }}
            </div>
            <ul>
              <li v-for="(row, index) in censusRows" :key="index">
                <i18n-t
                  keypath="EdcExport.census_row"
                  tag="span"
                  scope="global"
                >
                  <template #kind>
                    <strong>{{ row.kind }}</strong>
                  </template>
                  <template #reference>{{ row.ref }}</template>
                  <template #detail>{{ row.detail }}</template>
                </i18n-t>
              </li>
            </ul>
          </v-alert>
        </template>
      </v-card-text>
    </v-card>

    <v-card elevation="1">
      <v-card-title>{{ $t('EdcExport.send_title') }}</v-card-title>
      <v-card-text>
        <p class="mb-4">{{ $t('EdcExport.send_help') }}</p>
        <v-btn
          color="secondary"
          :loading="sendingDryRun"
          :disabled="!review || review.authority?.mode !== 'legacy'"
          data-cy="edc-dry-run"
          @click="compareBundle"
        >
          {{ $t('EdcExport.dry_run_action') }}
        </v-btn>
        <p class="mt-4">{{ $t('EdcExport.dry_run_note') }}</p>

        <v-alert v-if="sendError" type="error" class="mt-4" :text="sendError" />
        <template v-if="sendResult">
          <v-alert
            :type="sendResult.statusCode < 300 ? 'success' : 'error'"
            class="mt-4"
          >
            <div>
              {{
                $t('EdcExport.dry_run_result', {
                  status: sendResult.statusCode,
                })
              }}
            </div>
          </v-alert>
          <v-expansion-panels class="mt-4">
            <v-expansion-panel :title="$t('EdcExport.edc_response')">
              <v-expansion-panel-text>
                <pre class="edc-response">{{
                  JSON.stringify(sendResult.edcResponse, null, 2)
                }}</pre>
              </v-expansion-panel-text>
            </v-expansion-panel>
          </v-expansion-panels>
        </template>
      </v-card-text>
    </v-card>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import edcExport from '@/api/edcExport'
import { useStudiesGeneralStore } from '@/stores/studies-general'
import { edcStudyReview, INCOMPLETE_EXCHANGE } from '@/utils/edcStudyReview'

const { t } = useI18n()
const studiesGeneralStore = useStudiesGeneralStore()
const studyUid = computed(() => studiesGeneralStore.selectedStudy?.uid)
const studyVersion = computed(() => studiesGeneralStore.selectedStudyVersion)

const bundle = ref(null)
const review = ref(null)
// A server message is shown as read. The incomplete-exchange check keeps a code, so it rewords with the language.
const bundleFailure = ref(null)
const bundleError = computed(() =>
  bundleFailure.value?.code === INCOMPLETE_EXCHANGE
    ? t('EdcExport.incomplete_exchange')
    : (bundleFailure.value?.text ?? null)
)
const loadingBundle = ref(false)
const sendingDryRun = ref(false)
const sendResult = ref(null)
const sendError = ref(null)
let requestGeneration = 0

const censusRows = computed(() => review.value?.censusRows ?? [])
watch([studyUid, studyVersion], () => {
  requestGeneration++
  bundle.value = null
  review.value = null
  bundleFailure.value = null
  sendResult.value = null
  sendError.value = null
  loadingBundle.value = false
  sendingDryRun.value = false
})

async function loadBundle() {
  const generation = ++requestGeneration
  loadingBundle.value = true
  bundle.value = null
  review.value = null
  bundleFailure.value = null
  sendResult.value = null
  sendError.value = null
  try {
    const resp = await edcExport.getStudyBundle(
      studyUid.value,
      studyVersion.value
    )
    const projection = edcStudyReview(resp.data)
    if (generation !== requestGeneration) return
    bundle.value = resp.data
    review.value = projection
  } catch (error) {
    if (generation === requestGeneration) {
      bundleFailure.value = {
        code: error.code,
        text: error.response?.data?.message ?? error.message ?? String(error),
      }
    }
  } finally {
    if (generation === requestGeneration) loadingBundle.value = false
  }
}

function downloadBundle() {
  const blob = new Blob([JSON.stringify(bundle.value, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'study.ecrfstudy'
  link.click()
  URL.revokeObjectURL(url)
}

async function compareBundle() {
  if (review.value?.authority?.mode !== 'legacy') return
  const generation = requestGeneration
  sendingDryRun.value = true
  sendError.value = null
  try {
    const resp = await edcExport.send(studyUid.value, true, studyVersion.value)
    if (generation !== requestGeneration) return
    sendResult.value = resp.data
  } catch (error) {
    if (generation === requestGeneration) {
      sendError.value =
        error.response?.data?.message ?? error.message ?? String(error)
    }
  } finally {
    if (generation === requestGeneration) sendingDryRun.value = false
  }
}
</script>

<style scoped>
.edc-response {
  max-height: 400px;
  overflow: auto;
  font-size: 0.8rem;
}
</style>

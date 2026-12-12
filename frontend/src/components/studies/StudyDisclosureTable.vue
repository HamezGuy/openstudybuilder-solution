<template>
  <div>
    <v-row>
      <v-col cols="5">
        <v-select
          v-model="selected"
          :items="items"
          :label="$t('_global.select')"
          item-title="title"
          item-value="value"
          data-cy="select-specification"
          multiple
          color="nnBaseBlue"
          bg-color="nnWhite"
          hide-details
          single-line
          class="mt-4 ml-4 mb-4"
        >
          <template #prepend-item>
            <v-list-item :title="$t('_global.view_all')" @click="toggle">
              <template #prepend>
                <v-checkbox-btn :model-value="selectAll" />
              </template>
            </v-list-item>
          </template>
        </v-select>
      </v-col>
      <v-spacer />
      <v-btn
        rounded="xl"
        size="large"
        class="mt-10 mr-10 text-none"
        color="nnBaseBlue"
        prepend-icon="mdi-download-outline"
        data-cy="export-xml-pharma-cm"
        :loading="downloadLoading"
        @click="getPharmaCmXml"
      >
        {{ $t('StudyDisclosure.download_xml') }}
      </v-btn>
    </v-row>
    <div v-for="section of shownSections" :key="section.value">
      <div class="page-title ml-4">
        {{ section.title }}
      </div>
      <div
        v-if="section.value === 'arms'"
        class="text-headline-small font-weight-bold ml-4 mb-1"
      >
        {{
          $t('StudyDisclosure.intervention_type_value', {
            value: data.intervention_type ?? '',
          })
        }}
      </div>
      <v-data-table
        :headers="tables[section.index].headers"
        :items="tables[section.index].data"
        :loading="loading"
        data-cy="data-table"
        class="table mb-4 ml-4 mr-4"
      >
        <template #bottom />
      </v-data-table>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import study from '@/api/study'
import { useStudiesGeneralStore } from '@/stores/studies-general'
import exportLoader from '@/utils/exportLoader'

const studiesGeneralStore = useStudiesGeneralStore()

const currentStudyId = computed(() => studiesGeneralStore.studyId)

const { t } = useI18n()

// The sections the reader may show, by code; their titles are worded each time they are drawn. The eligibility
// table (index 5) is prepared but not offered, as before.
const SECTIONS = [
  { key: 'StudyDisclosure.table_1', value: 'identification', index: 0 },
  { key: 'StudyDisclosure.table_2', value: 'secondary_ids', index: 1 },
  { key: 'StudyDisclosure.table_8', value: 'conditions', index: 6 },
  { key: 'StudyDisclosure.table_4', value: 'design', index: 2 },
  { key: 'StudyDisclosure.table_5', value: 'arms', index: 3 },
  { key: 'StudyDisclosure.table_6', value: 'measures', index: 4 },
]
const data = ref({})
const loaded = ref(false)
const loading = ref(false)
const downloadLoading = ref(false)
const items = computed(() =>
  SECTIONS.map(({ key, value, index }) => ({ title: t(key), value, index }))
)
// The chosen sections, by code, in the order the reader chose them; drawn once the data has been read.
const selected = ref([])
const shownSections = computed(() =>
  loaded.value
    ? selected.value
        .map((value) => items.value.find((item) => item.value === value))
        .filter(Boolean)
    : []
)

// The rows that compare an OpenStudyBuilder term with its PharmaCM term: the two labels and the field read.
const IDENTIFICATION = [
  ['study_id', 'unique_id', 'unique_protocol_identification_number'],
  ['short_title', 'brief_title', 'brief_title'],
  ['study_acronym', 'acronym', 'acronym'],
  ['study_title', 'official_title', 'official_title'],
]
const DESIGN = [
  ['study_type', 'study_type', 'study_type'],
  ['intent_type', 'primary_purpose', 'primary_purpose'],
  ['study_phase_class', 'study_phase', 'study_phase'],
  [
    'intervention_model',
    'intervention_study_model',
    'interventional_study_model',
  ],
  ['arms_num', 'arms_num', 'number_of_arms'],
  ['study_randomised', 'allocation', 'allocation'],
]
const ELIGIBILITY = [
  ['min_age', 'minimum_age'],
  ['max_age', 'maximum_age'],
  ['healthy_volunteers', 'accepts_healthy_volunteers'],
  ['inc_criteria', 'inclusion_criteria'],
  ['exc_criteria', 'exclusion_criteria'],
]

// A value as read; a list of values is joined with the catalog's separator (", " in English, as before).
function shown(value) {
  return value && typeof value === 'object'
    ? value.join(t('StudyMetadataSummary.value_separator'))
    : value
}
const termRows = (rows) =>
  rows.map(([sbLabel, pharmaLabel, field]) => ({
    sbLabel: t(`StudyDisclosure.${sbLabel}`),
    pharmaLabel: t(`StudyDisclosure.${pharmaLabel}`),
    value: shown(data.value[field]),
  }))

// Each table's columns and rows, worded each time they are drawn from what was read.
const tables = computed(() => {
  if (!loaded.value) return []
  const defaultHeaders = [
    { title: t('StudyDisclosure.sb_term'), key: 'sbLabel' },
    { title: t('StudyDisclosure.pharma_term'), key: 'pharmaLabel' },
    { title: t('_global.values'), key: 'value' },
  ]
  return [
    { data: termRows(IDENTIFICATION), headers: defaultHeaders },
    {
      data: data.value.secondary_ids,
      headers: [
        { title: t('StudyDisclosure.secondary_id'), key: 'secondary_id' },
        { title: t('StudyDisclosure.secondary_id_type'), key: 'id_type' },
        { title: t('StudyDisclosure.registry_id'), key: 'description' },
      ],
    },
    { data: termRows(DESIGN), headers: defaultHeaders },
    {
      data: data.value.study_arms,
      headers: [
        { title: t('StudyDisclosure.arm_title'), key: 'arm_title' },
        { title: t('_global.type'), key: 'arm_type' },
        { title: t('_global.description'), key: 'arm_description' },
      ],
    },
    {
      data: data.value.outcome_measures,
      headers: [
        { title: t('StudyDisclosure.outcome_measure'), key: 'title' },
        { title: t('StudyDisclosure.timeframe'), key: 'timeframe' },
        { title: t('_global.description'), key: 'description' },
      ],
    },
    {
      data: ELIGIBILITY.map(([label, field]) => ({
        title: t(`StudyDisclosure.${label}`),
        value: shown(data.value[field]),
      })),
      headers: [
        { title: t('_global.title'), key: 'title' },
        { title: t('_global.values'), key: 'value' },
      ],
    },
    {
      data: [
        {
          sbLabel: t('StudyDisclosure.indication_dict'),
          pharmaLabel: t('StudyDisclosure.studied_trial'),
          value: (
            data.value.primary_disease_or_condition_being_studied || []
          ).join(t('StudyMetadataSummary.value_separator')),
        },
      ],
      headers: defaultHeaders,
    },
  ]
})

const selectAll = computed(() => {
  return selected.value.length === items.value.length
})

onMounted(() => {
  getPharmaCm()
})

function toggle() {
  if (selectAll.value) {
    selected.value = []
  } else {
    selected.value = SECTIONS.map((section) => section.value)
  }
}

function getPharmaCm() {
  loading.value = true
  // A refused read is reported by the application's notifications; the page then offers no table.
  study
    .getPharmaCm(studiesGeneralStore.selectedStudy.uid)
    .then((resp) => {
      data.value = resp.data
      loaded.value = true
      selected.value = SECTIONS.map((section) => section.value)
    })
    .catch(() => {})
    .finally(() => {
      loading.value = false
    })
}

function getPharmaCmXml() {
  downloadLoading.value = true
  study
    .getPharmaCmXml(studiesGeneralStore.selectedStudy.uid)
    .then((resp) => {
      exportLoader.downloadFile(
        resp.data,
        'text/xml',
        t('StudyDisclosure.download_file_name', {
          study: currentStudyId.value,
        })
      )
    })
    .catch(() => {})
    .finally(() => {
      downloadLoading.value = false
    })
}
</script>
<style>
.table {
  width: auto !important;
}
</style>

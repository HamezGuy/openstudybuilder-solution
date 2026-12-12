<template>
  <div class="mt-6 d-flex align-center">
    <v-card-title class="text-headline-small">
      {{ $t('StudyProtocolElementsView.title_page') }}
    </v-card-title>
  </div>
  <v-data-table
    class="mt-2"
    :headers="headers"
    :items="items"
    :loading="loading"
    hide-default-footer
  />
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import study from '@/api/study'
import { useStudiesGeneralStore } from '@/stores/studies-general'

const { t } = useI18n()
const studiesGeneralStore = useStudiesGeneralStore()

// Each title page element: the catalog row that names it and how its value is read from the response.
const ELEMENTS = [
  ['protocol_title', (data) => data.study_title],
  ['protocol_short_title', (data) => data.study_short_title],
  ['substance_name', (data) => data.substance_name],
  ['utn', (data) => data.universal_trial_number_utn],
  ['eudract_number', (data) => data.eudract_id],
  ['ind_number', (data) => data.ind_number],
  ['study_phase', (data) => data.trial_phase_code?.name],
  ['development_stage', (data) => data.development_stage_code?.name],
  ['protocol_version', (data) => data.protocol_header_version],
]

// Worded when drawn, so the column titles and the element names follow a language change; the values are drawn as
// read.
const headers = computed(() => [
  {
    title: t('ProtocolTitlePage.title_page_elements'),
    key: 'label',
    width: '30%',
  },
  { title: t('ProtocolTitlePage.values'), key: 'value' },
])
const titlePage = ref(null)
const items = computed(() =>
  titlePage.value
    ? ELEMENTS.map(([key, value]) => ({
        label: t(`ProtocolTitlePage.${key}`),
        value: value(titlePage.value),
      }))
    : []
)
const loading = ref(false)

onMounted(() => {
  loading.value = true
  study
    .getStudyProtocolTitle(studiesGeneralStore.selectedStudy.uid)
    .then((resp) => {
      titlePage.value = resp.data
    })
    .finally(() => {
      // A refused read ends the loading state too: the table then shows that it has no data.
      loading.value = false
    })
})
</script>

<template>
  <div class="px-4">
    <div class="page-title d-flex align-center">
      {{
        $t('StudyPurposeView.title_with_study', {
          study: studiesGeneralStore.studyId ?? '',
        })
      }}
      <HelpButtonWithPanels
        :help-text="$t('_help.StudyPurposeView.general')"
        :items="helpItems"
      />
    </div>
    <NavigationTabs :tabs="tabs" @tab-changed="currentTab = $event">
      <template #default="{ tabKeys, activePanel }">
        <v-window-item value="objectives">
          <template v-if="activePanel === 'objectives'">
            <ObjectiveTable :key="`objectives-${tabKeys.objectives}`" />
          </template>
        </v-window-item>
        <v-window-item value="endpoints">
          <template v-if="activePanel === 'endpoints'">
            <EndpointTable :key="`endpoints-${tabKeys.endpoints}`" />
          </template>
        </v-window-item>
        <v-window-item value="estimands">
          <template v-if="activePanel === 'estimands'">
            <UnderConstruction />
          </template>
        </v-window-item>
      </template>
    </NavigationTabs>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EndpointTable from '@/components/studies/EndpointTable.vue'
import ObjectiveTable from '@/components/studies/ObjectiveTable.vue'
import UnderConstruction from '@/components/layout/UnderConstruction.vue'
import HelpButtonWithPanels from '@/components/tools/HelpButtonWithPanels.vue'
import NavigationTabs from '@/components/tools/NavigationTabs.vue'
import { useStudiesGeneralStore } from '@/stores/studies-general'

const { t } = useI18n()
const studiesGeneralStore = useStudiesGeneralStore()

const currentTab = ref(null)
// Worded when drawn, so the tab names follow a language change.
const tabs = computed(() => [
  { tab: 'objectives', name: t('StudyPurposeView.study_objectives') },
  { tab: 'endpoints', name: t('StudyPurposeView.study_endpoints') },
  // { tab: 'estimands', name: t('StudyPurposeView.study_estimands') },
])
const tabHelpItems = {
  objectives: [
    'StudyObjectivesTable.objective_level',
    'StudyObjectivesTable.endpoint_count',
    'StudyObjectivesTable.objective',
  ],
  endpoints: [
    'StudyEndpointsTable.endpoint_title',
    'StudyEndpointsTable.objective',
    'StudyEndpointsTable.time_frame',
    'StudyEndpointsTable.units',
  ],
}
const helpItems = computed(() => [
  'StudyPurposeView.study_objectives',
  'StudyPurposeView.study_endpoints',
  'StudyPurposeView.study_estimands',
  ...(tabHelpItems[currentTab.value] ?? []),
])
</script>

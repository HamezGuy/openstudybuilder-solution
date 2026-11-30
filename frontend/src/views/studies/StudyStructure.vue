<template>
  <div class="px-4">
    <div class="page-title d-flex align-center">
      {{ $t('Sidebar.study.study_structure') }} ({{ studyId }})
      <HelpButtonWithPanels
        :help-text="$t('_help.StudyStructure.general')"
        :items="helpItems"
      />
    </div>
    <NavigationTabs :tabs="tabs" @tab-changed="onTabChanged">
      <template #default="{ tabKeys, activePanel }">
        <v-window-item
          v-for="item in tabs"
          :key="item.tab"
          :value="item.tab"
          role="region"
          :aria-label="item.name"
        >
          <component
            :is="item.panel"
            v-if="activePanel === item.tab"
            :key="`${item.tab}-${tabKeys[item.tab]}`"
          />
        </v-window-item>
      </template>
    </NavigationTabs>
    <!-- <comment-thread-list :topicPath="topicPath" :isTransparent="true"></comment-thread-list> -->
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import HelpButtonWithPanels from '@/components/tools/HelpButtonWithPanels.vue'
import NavigationTabs from '@/components/tools/NavigationTabs.vue'
// import CommentThreadList from '@/components/tools/CommentThreadList.vue'
import { useStudiesGeneralStore } from '@/stores/studies-general'
import { computed, defineAsyncComponent, ref } from 'vue'
import { VSkeletonLoader } from 'vuetify/components'
import StudyStructurePanelError from '@/components/studies/StudyStructurePanelError.vue'

const { t } = useI18n()
const studiesGeneralStore = useStudiesGeneralStore()
const selectedStudy = computed(() => studiesGeneralStore.selectedStudy)
const studyId = computed(() => studiesGeneralStore.studyId)

const helpItems = [
  'StudyStructure.study_arms',
  'StudyStructure.study_branches',
  'StudyStructure.study_cohorts',
  'StudyStructure.study_epochs',
  'StudyStructure.study_elements',
  'StudyStructure.study_visits',
  'StudyStructure.design_matrix',
  'StudyStructure.edit_visit_tableview',
]

const topicPath = ref('')

function panel(loader) {
  return defineAsyncComponent({
    loader,
    loadingComponent: VSkeletonLoader,
    errorComponent: StudyStructurePanelError,
  })
}

const tabs = [
  {
    tab: 'overview',
    name: t('_global.overview'),
    panel: panel(() => import('@/components/studies/StudyStructureOverview.vue')),
  },
  {
    tab: 'arms',
    name: t('Sidebar.study.study_arms'),
    panel: panel(() => import('@/components/studies/StudyArmsTable.vue')),
  },
  {
    tab: 'branches',
    name: t('Sidebar.study.study_branches'),
    panel: panel(() => import('@/components/studies/StudyBranchesTable.vue')),
  },
  {
    tab: 'cohorts',
    name: t('Sidebar.study.study_cohorts'),
    panel: panel(() => import('@/components/studies/StudyCohortsTable.vue')),
  },
  {
    tab: 'epochs',
    name: t('Sidebar.study.study_epochs'),
    panel: panel(() => import('@/components/studies/StudyEpochTable.vue')),
  },
  {
    tab: 'elements',
    name: t('Sidebar.study.study_elements'),
    panel: panel(() => import('@/components/studies/StudyElementsTable.vue')),
  },
  {
    tab: 'visits',
    name: t('Sidebar.study.study_visits'),
    panel: panel(() => import('@/components/studies/StudyVisitTable.vue')),
  },
  {
    tab: 'design_matrix',
    name: t('Sidebar.study.design_matrix'),
    panel: panel(() => import('@/components/studies/DesignMatrixTable.vue')),
  },
  {
    tab: 'disease_milestones',
    name: t('Sidebar.study.disease_milestones'),
    panel: panel(() => import('@/components/studies/DiseaseMilestoneTable.vue')),
  },
]

const onTabChanged = (value) => {
  if (value !== undefined) {
    topicPath.value =
      '/studies/' + selectedStudy.value.uid + '/study_structure/' + value
  }
}
</script>

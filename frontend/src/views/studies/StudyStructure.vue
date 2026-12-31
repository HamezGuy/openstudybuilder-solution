<template>
  <div class="px-4">
    <div class="page-title d-flex align-center">
      {{ $t('StudyStructure.title_with_study', { study: studyId ?? '' }) }}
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
            v-bind="item.props"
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

// The panels are made once, so a language change rewords the tab names without loading or remounting a panel.
const panels = {
  overview: panel(
    () => import('@/components/studies/StudyStructureOverview.vue')
  ),
  arms: panel(() => import('@/components/studies/StudyArmsTable.vue')),
  branches: panel(() => import('@/components/studies/StudyBranchesTable.vue')),
  cohorts: panel(() => import('@/components/studies/StudyCohortsTable.vue')),
  factor_levels: panel(
    () => import('@/components/studies/StudyFactorLevels.vue')
  ),
  epochs: panel(() => import('@/components/studies/StudyEpochTable.vue')),
  elements: panel(() => import('@/components/studies/StudyElementsTable.vue')),
  visits: panel(
    () => import('@/components/studies/visits/StudyVisitTable.vue')
  ),
  design_matrix: panel(
    () => import('@/components/studies/DesignMatrixTable.vue')
  ),
  disease_milestones: panel(
    () => import('@/components/studies/DiseaseMilestoneTable.vue')
  ),
}

// Only the open tab is mounted, so every tab reads the current design when it is opened.
const tabs = computed(() => [
  { tab: 'overview', name: t('_global.overview'), panel: panels.overview },
  { tab: 'arms', name: t('Sidebar.study.study_arms'), panel: panels.arms },
  {
    tab: 'branches',
    name: t('Sidebar.study.study_branches'),
    panel: panels.branches,
  },
  {
    tab: 'cohorts',
    name: t('Sidebar.study.study_cohorts'),
    panel: panels.cohorts,
  },
  {
    tab: 'subgroups',
    name: t('Sidebar.study.study_subgroups'),
    panel: panels.factor_levels,
    props: { kind: 'subgroup' },
  },
  {
    tab: 'stratifications',
    name: t('Sidebar.study.study_stratifications'),
    panel: panels.factor_levels,
    props: { kind: 'stratification' },
  },
  {
    tab: 'epochs',
    name: t('Sidebar.study.study_epochs'),
    panel: panels.epochs,
  },
  {
    tab: 'elements',
    name: t('Sidebar.study.study_elements'),
    panel: panels.elements,
  },
  {
    tab: 'visits',
    name: t('Sidebar.study.study_visits'),
    panel: panels.visits,
  },
  {
    tab: 'design_matrix',
    name: t('Sidebar.study.design_matrix'),
    panel: panels.design_matrix,
  },
  {
    tab: 'disease_milestones',
    name: t('Sidebar.study.disease_milestones'),
    panel: panels.disease_milestones,
  },
])

const onTabChanged = (value) => {
  if (value !== undefined) {
    topicPath.value =
      '/studies/' + selectedStudy.value.uid + '/study_structure/' + value
  }
}
</script>

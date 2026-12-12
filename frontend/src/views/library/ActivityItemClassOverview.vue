<template>
  <div v-if="loading && !itemOverview" class="text-center mt-10">
    <v-progress-circular indeterminate color="primary" size="128" />
  </div>
  <div v-if="itemOverview" class="px-4">
    <div class="d-flex page-title">
      {{ itemOverview.activity_item_class.name }}
      <HelpButtonWithPanels
        :help-text="$t('_help.ActivityItemClassOverview.general')"
        :items="helpItems"
      />
    </div>
    <ActivityItemClassOverview ref="overviewComponent" />
  </div>
</template>

<script setup>
import { ref, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import ActivityItemClassOverview from '@/components/library/ActivityItemClassOverview.vue'
import activityItemClasses from '@/api/activityItemClasses'
import HelpButtonWithPanels from '@/components/tools/HelpButtonWithPanels.vue'
import { useAppStore } from '@/stores/app'

const { t } = useI18n()
const route = useRoute()
const appStore = useAppStore()

const itemOverview = ref(null)
const overviewComponent = ref(null)
const loading = ref(false)

const helpItems = [
  'ActivityItemClassOverview.nci_code',
  'ActivityItemClassOverview.adam_param_specific',
  'ActivityItemClassOverview.mandatory',
]

const fetchOverview = async () => {
  loading.value = true
  try {
    // Fetch main overview data
    const resp = await activityItemClasses.getOverview(
      route.params.id,
      route.params.version
    )

    itemOverview.value = resp.data

    // Pass the data to the child component
    if (overviewComponent.value) {
      overviewComponent.value.itemOverview = resp.data
    }

    // Update breadcrumb with the item name
    appStore.addBreadcrumbsLevel(
      itemOverview.value.activity_item_class.name,
      { name: 'ActivityItemClassOverview', params: route.params },
      4,
      true
    )
  } catch (error) {
    console.error('Error fetching activity item class overview:', error)
  } finally {
    loading.value = false
  }
}

// Set up breadcrumbs, worded in the interface language like the other activity pages
onMounted(() => {
  appStore.addBreadcrumbsLevel(
    t('Sidebar.library.concepts'),
    { name: 'Library' },
    1,
    true
  )

  appStore.addBreadcrumbsLevel(
    t('Sidebar.library.activities'),
    { name: 'Activities' },
    2,
    true
  )

  appStore.addBreadcrumbsLevel(
    t('ActivityTable.activity_item_classes'),
    { name: 'Activities', params: { tab: 'activity-item-classes' } },
    3,
    true
  )
})

watch(
  () => route.params,
  () => {
    fetchOverview()
  },
  { immediate: true, deep: true }
)

// Watch for overviewComponent to be available and pass data
watch(overviewComponent, (newVal) => {
  if (newVal && itemOverview.value) {
    newVal.itemOverview = itemOverview.value
  }
})
</script>

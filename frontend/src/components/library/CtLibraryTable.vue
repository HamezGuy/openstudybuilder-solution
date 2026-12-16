<template>
  <div v-if="allCatalogues.length">
    <NavigationTabs :tabs="allCatalogues" tab-key="name" tab-title="title">
      <template #default="{ tabKeys, activePanel }">
        <v-window-item
          v-for="catalogue in allCatalogues"
          :key="`${catalogue.name}-${tabKeys[catalogue.name]}`"
          :value="catalogue.name"
        >
          <template v-if="activePanel === catalogue.name">
            <CodelistTable
              :catalogue="catalogue.name"
              column-data-resource="ct/codelists"
              :library="library"
              @open-codelist-terms="openCodelistTerms"
            />
          </template>
        </v-window-item>
      </template>
    </NavigationTabs>
  </div>
</template>

<script setup lang="js">
import { useCtCataloguesStore } from '@/stores/library-ctcatalogues'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import CodelistTable from './CodelistTable.vue'
import NavigationTabs from '@/components/tools/NavigationTabs.vue'

defineProps({
  library: {
    type: String,
    required: true,
  },
})

const router = useRouter()
const ctCataloguesStore = useCtCataloguesStore()
const { t } = useI18n()
// 'All' is the tab's code (its route parameter); the tab reads _global.all. A catalogue's tab shows its name as read.
const allCatalogues = computed(() =>
  [{ name: 'All', title: t('_global.all') }].concat(
    ctCataloguesStore.catalogues.map((catalogue) => ({
      ...catalogue,
      title: catalogue.name,
    }))
  )
)

const openCodelistTerms = ({ codelist, catalogueName }) => {
  router.push({
    name: 'CodelistTerms',
    params: {
      codelist_id: codelist.codelist_uid,
      catalogue_name: catalogueName,
    },
  })
}

ctCataloguesStore.fetchCatalogues()
</script>

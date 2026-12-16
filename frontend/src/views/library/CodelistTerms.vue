<template>
  <div class="px-4">
    <div class="page-title">
      {{
        codelistAttributes.name == null
          ? $t('CodelistTermsView.page_title_unread', {
              codelist: $route.params.codelist_id,
            })
          : $t('CodelistTermsView.page_title', {
              name: codelistAttributes.name,
              codelist: $route.params.codelist_id,
              submission_value: codelistAttributes.submission_value ?? '',
            })
      }}
    </div>
    <CodelistTermTable
      :catalogue-name="$route.params.catalogue_name"
      :codelist-uid="$route.params.codelist_id"
    />
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAppStore } from '@/stores/app'
import { useRoute } from 'vue-router'
import controlledTerminology from '@/api/controlledTerminology'
import CodelistTermTable from '@/components/library/CodelistTermTable.vue'

const { t } = useI18n()
const appStore = useAppStore()
const route = useRoute()

// Until the attributes are read (or when they cannot be), the title names the code list by its ID alone (in English
// the same text as before, "(ID) - / Terms listing"); the term list below says when the code list's details could not
// be loaded.
const codelistAttributes = ref({})

onMounted(() => {
  appStore.addBreadcrumbsLevel(
    route.params.codelist_id,
    { name: 'CodeListDetail', params: route.params },
    4
  )
  appStore.addBreadcrumbsLevel(t('CodelistTermsView.terms'), {
    name: 'CodelistTerms',
    params: route.params,
  })
  controlledTerminology
    .getCodelistAttributes(route.params.codelist_id)
    .then((resp) => {
      codelistAttributes.value = resp.data
    })
    .catch(() => {})
})
</script>

<template>
  <v-alert type="error" variant="tonal" role="alert">
    {{ $t('StudyStructureOverview.design_load_failed') }}
    <v-btn variant="text" @click="reload">{{ $t('_global.reload') }}</v-btn>
  </v-alert>
</template>

<script setup>
function reload() {
  window.location.reload()
}
</script>

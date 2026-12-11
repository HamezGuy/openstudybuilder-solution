<template>
  <div>
    {{ props.pageTitle }}
    <v-btn
      data-cy="help-button"
      icon="mdi-help-circle-outline"
      color="primary"
      variant="text"
      :aria-label="helpTitle"
      @click="showHelp = true"
    />
    <v-dialog
      v-model="showHelp"
      :width="props.width"
      persistent
      hide-overlay
      content-class="upperRight"
      class="rounded-0"
      @keydown.esc="showHelp = false"
    >
      <v-card>
        <v-card-title class="d-flex dialog-title align-center">
          {{ helpTitle }}
          <v-spacer />
          <v-btn
            color="secondary"
            icon="mdi-close"
            variant="text"
            :aria-label="$t('_global.close')"
            @click="showHelp = false"
          />
        </v-card-title>
        <v-card-text>
          <slot>
            <div v-html="sanitizeHTML(props.helpText)" />
          </slot>
        </v-card-text>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { sanitizeHTML } from '@/utils/sanitize'

const { t } = useI18n()

const props = defineProps({
  pageTitle: {
    type: String,
    default: null,
  },
  helpText: {
    type: String,
    default: '',
  },
  // Without one, the dialog is titled "Online help" in the current language.
  title: {
    type: String,
    default: null,
  },
  width: {
    type: String,
    default: '495px',
  },
})

const showHelp = ref(false)
const helpTitle = computed(() => props.title ?? t('_global.online_help_title'))
</script>
<style>
.upperRight {
  position: absolute;
  top: 50px;
  right: 0;
  border-radius: 0px;
}
</style>

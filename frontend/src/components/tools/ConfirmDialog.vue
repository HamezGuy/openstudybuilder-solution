<template>
  <v-dialog
    :model-value="dialog"
    :max-width="options.width"
    persistent
    scrollable
    :style="{ zIndex: options.zIndex }"
    @keydown.esc="cancel"
  >
    <v-card :border="cardClasses" class="pa-1" style="border-radius: 20px">
      <v-card-title v-if="options.title" class="dialogText">
        {{ options.title }}
      </v-card-title>
      <template v-if="savedMessage">
        <v-card-text class="pt-2 dialogText">
          <v-row no-gutters class="align-center pa-2">
            <v-col cols="12">
              <slot name="body">
                <div
                  class="text-body-large mt-1"
                  v-html="sanitizeHTML(savedMessage)"
                />
              </slot>
            </v-col>
          </v-row>
        </v-card-text>
        <v-divider class="pa-2" />
        <v-card-actions>
          <v-row>
            <v-col class="text-center">
              <v-btn
                v-if="!options.noCancel"
                :color="options.cancelIsPrimaryAction ? btnClasses : ''"
                :variant="
                  options.cancelIsPrimaryAction ? 'elevated' : 'outlined'
                "
                :disabled="props.cancelDisabled"
                data-cy="cancel-popup"
                class="mr-4"
                rounded="xl"
                @click="cancel"
              >
                {{ options.cancelLabel ?? $t('_global.cancel') }}
              </v-btn>
              <slot name="actions">
                <v-btn
                  v-if="options.redirect === null"
                  :color="options.cancelIsPrimaryAction ? '' : btnClasses"
                  :variant="
                    options.cancelIsPrimaryAction ? 'outlined' : 'elevated'
                  "
                  :disabled="props.agreeDisabled"
                  rounded="xl"
                  data-cy="continue-popup"
                  @click="agree"
                >
                  {{ options.agreeLabel ?? $t('_global.continue') }}
                </v-btn>
                <v-btn
                  v-else
                  data-cy="continue-popup"
                  :color="options.cancelIsPrimaryAction ? '' : btnClasses"
                  :variant="
                    options.cancelIsPrimaryAction ? 'outlined' : 'elevated'
                  "
                  :disabled="props.agreeAndRedirectDisabled"
                  rounded="xl"
                  @click="agreeAndRedirect"
                >
                  {{ options.agreeLabel ?? $t('_global.continue') }}
                </v-btn>
              </slot>
            </v-col>
          </v-row>
        </v-card-actions>
      </template>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { escapeHTML, sanitizeHTML } from '@/utils/sanitize'

const router = useRouter()

const props = defineProps({
  cancelDisabled: { type: Boolean, default: false },
  agreeDisabled: { type: Boolean, default: false },
  agreeAndRedirectDisabled: { type: Boolean, default: false },
})

const dialog = ref(false)
let savedResolve = null
const savedMessage = ref(null)
const DEFAULT_OPTIONS = {
  title: null,
  type: 'success',
  width: 450,
  zIndex: 3000,
  noCancel: false,
  // Without labels from the caller, the buttons are worded in the current language when drawn.
  agreeLabel: null,
  cancelLabel: null,
  cancelIsPrimaryAction: false,
  redirect: null,
}
const options = ref({ ...DEFAULT_OPTIONS })
// Each prompt starts from the defaults: the labels, title and width one prompt was given (worded in the language of
// that moment) never carry over to the next prompt of the same dialog.
const optionsFor = (extraOptions) => ({ ...DEFAULT_OPTIONS, ...extraOptions })

const cardClasses = computed(() => {
  return btnClasses.value + ' lg opacity-100'
})
const btnClasses = computed(() => {
  if (options.value.type === 'error') {
    return 'error'
  } else if (options.value.type === 'warning') {
    return 'warning'
  } else if (options.value.type === 'info') {
    return 'info'
  } else {
    return 'success'
  }
})

const open = (messagePlain, extraOptions, callback) => {
  dialog.value = true
  savedMessage.value = escapeHTML(messagePlain).replace(/\n+/g, '<br />')
  options.value = optionsFor(extraOptions)

  callback?.()

  return new Promise((resolve) => {
    savedResolve = resolve
  })
}
const openHtml = (messageHtml, extraOptions, callback) => {
  dialog.value = true
  savedMessage.value = messageHtml
  options.value = optionsFor(extraOptions)

  callback?.()

  return new Promise((resolve) => {
    savedResolve = resolve
  })
}
const agree = () => {
  savedResolve(true)
  dialog.value = false
}
const agreeAndRedirect = () => {
  dialog.value = false
  router.push(options.value.redirect)
}
const cancel = () => {
  savedResolve(false)
  dialog.value = false
}

defineExpose({
  open,
  openHtml,
  cancel,
})
</script>
<style>
.dialogText {
  color: rgb(var(--v-theme-nnTrueBlue));
}
</style>

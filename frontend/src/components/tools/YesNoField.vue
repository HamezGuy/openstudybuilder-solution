<template>
  <v-radio-group :key="radioKey" v-model="value" v-bind="$attrs">
    <v-row>
      <v-col cols="12">
        <v-radio
          v-for="booleanValue in booleanValues"
          ref="radio"
          :key="booleanValue.id"
          :data-cy="booleanValue.cypressHook"
          class="fixed-width"
          :label="booleanValue.label"
          :value="booleanValue.value"
          @mouseup="clearCurrentRadioValue(booleanValue)"
        />
      </v-col>
    </v-row>
  </v-radio-group>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps({
  modelValue: Boolean,
})
const emit = defineEmits(['update:modelValue'])

// The labels follow the interface language; the Cypress hooks stay radio-Yes and radio-No in every language.
const booleanValues = computed(() => [
  { id: 1, label: t('_global.yes'), value: true, cypressHook: 'radio-Yes' },
  { id: 2, label: t('_global.no'), value: false, cypressHook: 'radio-No' },
])
const radioKey = ref(0)

const value = computed({
  get() {
    return props.modelValue
  },
  set(value) {
    emit('update:modelValue', value)
  },
})

function clearCurrentRadioValue(currentValue) {
  if (value.value !== null && currentValue.value === value.value) {
    emit('update:modelValue', null)
    radioKey.value += 1
  }
}
</script>
<style>
.fixed-width {
  width: 150px;
}
</style>

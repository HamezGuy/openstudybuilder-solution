<template>
  <div class="mt-6 text-center">
    <h2 class="text-headline-large">{{ shownMessage }}</h2>
    <v-btn class="mt-4" color="primary" variant="text" @click="navigateToRoot">
      {{ $t('UnderConstruction.back_home') }}
    </v-btn>
  </div>
</template>

<script>
import { useAppStore } from '@/stores/app'

export default {
  props: {
    // Without a message of its own the page shows the default one, worded when drawn.
    message: {
      type: String,
      default: undefined,
    },
  },
  setup() {
    const appStore = useAppStore()

    return {
      section: appStore.section,
    }
  },
  computed: {
    shownMessage() {
      return this.message ?? this.$t('UnderConstruction.title')
    },
  },
  methods: {
    navigateToRoot() {
      this.section = ''
      this.$router.push('/')
    },
  },
}
</script>

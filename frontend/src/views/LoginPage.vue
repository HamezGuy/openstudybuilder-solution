<template>
  <p role="status" class="pa-4">{{ $t('_global.loading') }}</p>
</template>

<script>
import { useAuthStore } from '@/stores/auth'

export default {
  setup() {
    const authStore = useAuthStore()
    return {
      authStore,
    }
  },
  mounted() {
    if (this.authStore.userInfo) {
      this.$router.push({ name: 'Studies' })
    }
  },
}
</script>

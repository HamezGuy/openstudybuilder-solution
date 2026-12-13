<template>
  <v-container fluid>
    <v-alert
      v-if="failed"
      :text="$t('SignIn.failed')"
      prominent
      type="error"
      icon="mdi-cloud-alert"
    />
    <p v-else role="status">{{ $t('SignIn.checking') }}</p>
  </v-container>
</template>

<script>
export default {
  data() {
    return {
      failed: false,
    }
  },
  async mounted() {
    try {
      await this.$auth.oauthLoginCallback()
      const next = sessionStorage.getItem('next')
      if (next) {
        const params = JSON.parse(sessionStorage.getItem('nextParams'))
        sessionStorage.removeItem('next')
        sessionStorage.removeItem('nextParams')
        await this.$router.push({ name: next, params })
      } else {
        await this.$router.push('/')
      }
    } catch {
      // Provider responses can include private details. Only display our own message.
      this.failed = true
    }
  },
}
</script>

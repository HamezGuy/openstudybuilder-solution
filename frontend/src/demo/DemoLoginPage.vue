<template>
  <div class="demo-login-overlay">
    <div class="demo-login-card">
      <div class="demo-login-header">
        <h1 class="demo-login-title">{{ $t('SignIn.demo_title') }}</h1>
        <div class="demo-login-subtitle">
          {{ $t('SignIn.demo_intro') }}
        </div>
      </div>

      <div class="demo-login-body">
        <label class="demo-login-label" for="demo-displayName">
          {{ $t('SignIn.display_name') }}
        </label>
        <input
          id="demo-displayName"
          v-model="displayName"
          type="text"
          class="demo-login-input"
          autocomplete="off"
        />

        <div class="demo-login-section-label">{{ $t('SignIn.presets') }}</div>
        <div class="demo-login-presets">
          <button
            v-for="preset in presets"
            :key="preset.label"
            type="button"
            class="demo-login-preset"
            @click="applyPreset(preset.roles)"
          >
            {{ $t(preset.label) }}
          </button>
        </div>

        <div class="demo-login-section-label">{{ $t('SignIn.groups') }}</div>
        <div class="demo-login-roles">
          <label v-for="role in allRoles" :key="role" class="demo-login-role">
            <input v-model="selectedRoles" type="checkbox" :value="role" />
            <span>{{ $t(roleLabels[role]) }}</span>
          </label>
        </div>

        <div class="demo-login-hint">
          {{ $t('SignIn.demo_local') }}
        </div>
      </div>

      <div class="demo-login-actions">
        <button
          type="button"
          class="demo-login-submit"
          :disabled="!displayName.trim()"
          @click="signIn"
        >
          {{ $t('SignIn.submit') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { eventBusEmit } from '@/plugins/eventBus'
import roles from '@/constants/roles'
import { saveDemoUser } from '@/demo/demoAuth'

const router = useRouter()
const authStore = useAuthStore()

const roleLabels = {
  [roles.LIBRARY_READ]: 'SignIn.library_read',
  [roles.LIBRARY_WRITE]: 'SignIn.library_write',
  [roles.STUDY_READ]: 'SignIn.study_read',
  [roles.STUDY_WRITE]: 'SignIn.study_write',
  [roles.ADMIN_READ]: 'SignIn.admin_read',
  [roles.ADMIN_WRITE]: 'SignIn.admin_write',
}
const allRoles = Object.keys(roleLabels)

const presets = [
  {
    label: 'SignIn.read_only',
    roles: [roles.LIBRARY_READ, roles.STUDY_READ, roles.ADMIN_READ],
  },
  {
    label: 'SignIn.library_editor',
    roles: [
      roles.LIBRARY_READ,
      roles.LIBRARY_WRITE,
      roles.STUDY_READ,
      roles.ADMIN_READ,
    ],
  },
  {
    label: 'SignIn.study_editor',
    roles: [
      roles.STUDY_READ,
      roles.STUDY_WRITE,
      roles.LIBRARY_READ,
      roles.LIBRARY_WRITE,
      roles.ADMIN_READ,
    ],
  },
  { label: 'SignIn.full_access', roles: [...allRoles] },
]

const displayName = ref('Demo User')
const selectedRoles = ref([...allRoles])

function applyPreset(rolesList) {
  selectedRoles.value = [...rolesList]
}

async function signIn() {
  saveDemoUser({
    name: displayName.value.trim(),
    roles: [...selectedRoles.value],
  })
  await authStore.initialize()
  eventBusEmit('userSignedIn')

  const next = sessionStorage.getItem('next')
  if (next) {
    const params = JSON.parse(sessionStorage.getItem('nextParams') ?? '{}')
    sessionStorage.removeItem('next')
    sessionStorage.removeItem('nextParams')
    router.push({ name: next, params })
  } else {
    router.push('/')
  }
}
</script>

<style scoped>
.demo-login-overlay {
  /* Leave the shared language control in the app bar available on sign-in. */
  min-height: calc(100dvh - var(--v-layout-top, 70px));
  background: #f3f2f1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(12px, 4vw, 24px);
  font-family:
    'Segoe UI',
    system-ui,
    -apple-system,
    sans-serif;
  color: #1f1f1f;
}

.demo-login-card {
  width: 100%;
  max-width: 440px;
  background: #ffffff;
  box-shadow:
    0 2px 6px rgba(0, 0, 0, 0.13),
    0 0.5px 1.8px rgba(0, 0, 0, 0.1);
  padding: clamp(16px, 6vw, 44px) clamp(16px, 6vw, 44px) 32px;
}

.demo-login-header {
  margin-bottom: 24px;
}

.demo-login-title {
  font-size: 24px;
  font-weight: 600;
  line-height: 1.2;
}

.demo-login-subtitle {
  font-size: 15px;
  color: #605e5c;
  margin-top: 6px;
}

.demo-login-body {
  display: flex;
  flex-direction: column;
}

.demo-login-label {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}

.demo-login-input {
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  border: 1px solid #605e5c;
  border-radius: 0;
  font-size: 14px;
  outline: none;
  background: #ffffff;
}
.demo-login-input:focus {
  border-color: #0067b8;
  box-shadow: inset 0 0 0 1px #0067b8;
}

.demo-login-section-label {
  font-size: 13px;
  font-weight: 600;
  color: #323130;
  margin-top: 18px;
  margin-bottom: 8px;
}

.demo-login-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.demo-login-preset {
  background: #f3f2f1;
  border: 1px solid #d2d0ce;
  padding: 5px 12px;
  font-size: 13px;
  cursor: pointer;
  color: #1f1f1f;
}
.demo-login-preset:hover {
  background: #edebe9;
}

.demo-login-roles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
  gap: 6px 12px;
}

.demo-login-role {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  cursor: pointer;
}
.demo-login-role input {
  margin: 0;
}

.demo-login-hint {
  font-size: 12px;
  color: #605e5c;
  margin-top: 18px;
}

.demo-login-actions {
  margin-top: 24px;
  display: flex;
  justify-content: flex-end;
}

.demo-login-submit {
  background: #0067b8;
  color: #ffffff;
  border: none;
  padding: 8px 28px;
  font-size: 14px;
  cursor: pointer;
  min-width: 108px;
}
.demo-login-submit:hover:not(:disabled) {
  background: #005ba1;
}
.demo-login-submit:disabled {
  background: #c8c6c4;
  cursor: not-allowed;
}
</style>

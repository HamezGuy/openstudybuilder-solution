import { createI18n } from 'vue-i18n'
import { watch } from 'vue'
import en from '@/locales/en'
import ja from '@/locales/ja'
import { launchLocale, uiLocale } from '@/locales/language'

// Dynamically load extension translations
const extensionLocales = import.meta.glob(
  '@/extensions/*/locales/{en,ja}/index.js',
  {
    eager: true,
    import: 'default',
  }
)

const messages = { en: { ...en }, ja: { ...ja } }
for (const [path, translations] of Object.entries(extensionLocales)) {
  const language = path.split('/').at(-2)
  Object.assign(messages[language], translations)
}

// The launcher hint is per navigation. Do not save it as an account setting.
let pendingLaunch
try {
  pendingLaunch = launchLocale(window.sessionStorage)
} catch {
  // Accessing the storage property itself can throw.
}
export function takeLaunchLocale() {
  const hint = pendingLaunch
  pendingLaunch = undefined
  return hint
}

// Until the stored preference is read: the launch hand-off, else English. VUE_APP_I18N_LOCALE is upstream's
// expression, kept for parity; Vite does not expose VUE_APP_* variables in this build, so it is always undefined
// here and the start-up language is English. Never the browser's language.
const instance = createI18n({
  legacy: false,
  locale:
    pendingLaunch ?? uiLocale(import.meta.env.VUE_APP_I18N_LOCALE || 'en'),
  fallbackLocale: 'en',
  warnHtmlMessage: false,
  messages,
})

export default instance
export const i18n = instance.global
watch(
  i18n.locale,
  (locale) => {
    document.documentElement.lang = locale
  },
  { immediate: true }
)

import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

// A validation message is worded when its rule runs, so a message already on screen keeps the language of that
// moment. After a language change, run the rules again for the fields of the given forms that show a message:
// the message is then worded in the new language. Fields without a message are left alone (no new message
// appears), nothing is read and nothing is submitted.
export function useValidationLanguage(getForms) {
  const { locale } = useI18n()
  watch(locale, () => {
    for (const form of [getForms()].flat()) {
      // A form's exposed items are unwrapped through its component proxy; a raw form gives the ref.
      const items = form?.items
      const fields = (Array.isArray(items) ? items : items?.value) ?? []
      for (const field of fields) {
        if (field?.isValid === false && typeof field.validate === 'function')
          field.validate()
      }
    }
  })
}

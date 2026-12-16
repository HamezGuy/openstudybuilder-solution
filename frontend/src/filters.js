import dataFormating from '@/utils/dataFormating'
import { i18n } from '@/plugins/i18n'
import { DateTime } from 'luxon'

// Dates follow the interface language: ja-JP in Japanese, otherwise 'en' (dateTimeNumeric keeps the browser's
// numeric layout in English).
// Reading the language here also redraws a date when the language changes.
function dateLocale(englishLocale) {
  return i18n.locale.value === 'ja' ? 'ja-JP' : englishLocale
}

export default {
  /*
   ** Return a human readable version of the given date string.
   */
  date(value) {
    return DateTime.fromISO(value)
      .setLocale(dateLocale('en'))
      .toLocaleString(DateTime.DATETIME_MED)
  },

  /*
   ** Return the date in numbers and the time in hours and minutes (e.g. "6/2/2025, 09:30 AM"), as the activity
   ** class overviews show a modification date. English keeps the browser's own date and time format; Japanese
   ** reads "2025/6/2 09:30". A date-only value keeps its calendar day.
   */
  dateTimeNumeric(value) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00`)
      : new Date(value)
    if (i18n.locale.value === 'ja') {
      return date.toLocaleString('ja-JP', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    }
    return (
      date.toLocaleDateString() +
      ', ' +
      date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    )
  },

  /*
   ** Return a relative human readable version of the given date string (e.g. "3 hours ago").
   */
  dateRelative(value) {
    const relative = DateTime.fromISO(value)
      .setLocale(dateLocale(import.meta.env.VUE_APP_I18N_LOCALE || 'en'))
      .toRelative()
    // The locale data writes "11 か月前"; the interface text has no space between a number and its counter.
    return i18n.locale.value === 'ja'
      ? relative?.replace(/(\d) (?=\D)/g, '$1')
      : relative
  },

  /*
   ** Display a boolean value as a yes/no alternative.
   */
  yesno(value) {
    return dataFormating.yesno(value)
  },

  /*
   ** Display a list of objects names
   */
  names(value) {
    return dataFormating.names(value)
  },

  /*
   ** Display a list of terms
   */
  terms(value) {
    return dataFormating.terms(value)
  },

  /*
   ** Display order as a letter, eg. 1 -> a, 2 ->b. Numbers after 26 (letter z) are converted to z1, z2...
   */
  footnoteSymbol(value) {
    return dataFormating.footnoteSymbol(value)
  },

  /*
   ** Display a list of objects names
   */
  itemNames(value) {
    return dataFormating.itemNames(value)
  },

  /*
   ** Display a list of items separated by a comma (", " in English, "、" in Japanese)
   */
  itemList(value) {
    return Array.isArray(value)
      ? value.join(i18n.t('StudyMetadataSummary.value_separator'))
      : (value ?? '—')
  },
}

// /*
// ** Remove square brackets from the given value.
// */
// Vue.filter('stripBrackets', function (value) {
//   return value.replaceAll(/\[|\]/g, '')
// })

// /*
// ** Display a list of terms
// */
// Vue.filter('terms', dataFormating.terms)

// /*
// ** Display a list of objects names
// */
// Vue.filter('names', dataFormating.names)

// /*
// ** Display a list of objects names
// */
// Vue.filter('itemNames', dataFormating.itemNames)

// /*
// ** Display a list of lag times
// */
// Vue.filter('lagTimes', dataFormating.lagTimes)

// /*
// ** Display a list of substances
// */
// Vue.filter('substances', dataFormating.substances)

// /*
// ** Display a list of pharmacological classes
// */
// Vue.filter('pharmacologicalClasses', dataFormating.pharmacologicalClasses)

// /*
// ** Display a list of items separated by a comma
// */
// Vue.filter('itemList', function (value) {
//   return Array.isArray(value) ? value.join(', ') : value ?? '—'
// })

// /*
// ** Display order as a letter, eg. 1 -> a, 2 ->b. Numbers after 26 (letter z) are converted to z1, z2...
// */
// Vue.filter('footnoteSymbol', dataFormating.footnoteSymbol)

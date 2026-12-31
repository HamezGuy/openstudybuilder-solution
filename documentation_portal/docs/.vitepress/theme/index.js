import DefaultTheme from 'vitepress/theme'
import Layout from './Layout.vue'
import MdiIcon from './MdiIcon.vue'
import { createLanguageSwitch, languageSwitchKey } from './language.mjs'
import SoaPlaybook from './SoaPlaybook.vue'
import './custom.css'

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app, siteData }) {
    app.provide(languageSwitchKey, createLanguageSwitch(siteData))
    app.component('MdiIcon', MdiIcon)
    app.component('SoaPlaybook', SoaPlaybook)
  }
}

<script setup>
import DefaultTheme from 'vitepress/theme'
import { dataSymbol, useData, useRoute } from 'vitepress'
import { inject, nextTick, onMounted, onUnmounted, provide, watch } from 'vue'
import { languageSwitchKey, portalData, updateNavigationLabels } from './language.mjs'
import Viewer from 'viewerjs'
import 'viewerjs/dist/viewer.css'
import { createMermaidRenderer } from 'vitepress-mermaid-renderer'
import 'vitepress-mermaid-renderer/css'

const { Layout } = DefaultTheme
const route = useRoute()
const source = useData()
const { isDark } = source
const { language, start, switchLanguage } = inject(languageSwitchKey)
provide(dataSymbol, portalData(source, language))

function initMermaid() {
  createMermaidRenderer({ theme: isDark.value ? 'dark' : 'default' })
}

// Screenshots are authored as self-links ([![alt](img)](img)) so they still
// open full-size without JS. Viewer.js takes over that click and shows the
// image in an overlay with wheel zoom, drag-pan and pinch instead.
//
// One library owns the transform here, deliberately: an earlier attempt layered
// a lightbox and a pan/zoom library on the same element and they fought over
// the same CSS transform property.
let viewer

function destroyViewer() {
  viewer?.destroy()
  viewer = null
}

function setupViewer() {
  destroyViewer()
  const container = document.querySelector('.vp-doc')
  if (!container) return
  // The English article is independent of the surrounding navigation.
  container.setAttribute('lang', 'en')

  viewer = new Viewer(container, {
    // Only screenshots, not inline icons or badges.
    filter: (image) => !image.classList.contains('no-zoom'),
    navbar: false,
    title: false,
    // Rotate/flip make no sense for screenshots; keep zoom and 1:1, which is
    // what the very wide diagrams need.
    toolbar: {
      zoomIn: true,
      zoomOut: true,
      oneToOne: true,
      reset: true
    },
    // Start fitted to the viewport rather than at natural size.
    zoomRatio: 0.3,
    // The images live inside <a> self-links; stop the anchor from navigating
    // to the raw file when Viewer.js handles the click.
    url(image) {
      return image.src
    }
  })

  // Viewer.js binds to the image click, but the surrounding anchor still
  // navigates. Suppress that — the no-JS fallback only matters when this
  // script never ran.
  container.querySelectorAll('a > img').forEach((img) => {
    const link = img.parentElement
    if (link.children.length === 1 && !link.dataset.viewerPatched) {
      link.dataset.viewerPatched = 'true'
      link.addEventListener('click', (e) => e.preventDefault())
    }
  })
}

// Hot updates and late-rendered content swap in new <img> nodes without a route
// change; rebind when an unpatched screenshot appears. childList only: setupViewer
// writes a data attribute, which must not retrigger the observer.
let observer
let rebindTimer

function hasUnboundImages() {
  return [...document.querySelectorAll('.vp-doc a > img')].some(
    (img) => !img.parentElement.dataset.viewerPatched
  )
}

// Client-only: this runs during SSR otherwise, where `document` is undefined.
onMounted(() => {
  start(window)
  watch(
    [language, () => route.path],
    () => nextTick(() => updateNavigationLabels(document, language.value)),
    { immediate: true }
  )
  initMermaid()
  watch(isDark, initMermaid)
  setupViewer()
  watch(
    () => route.path,
    () => nextTick(setupViewer)
  )
  observer = new MutationObserver(() => {
    clearTimeout(rebindTimer)
    rebindTimer = setTimeout(() => {
      if (hasUnboundImages()) setupViewer()
    }, 100)
  })
  observer.observe(document.getElementById('app'), { childList: true, subtree: true })
})

onUnmounted(() => {
  observer?.disconnect()
  clearTimeout(rebindTimer)
  destroyViewer()
})
</script>

<template>
  <Layout>
    <template #nav-bar-content-after>
      <button
        class="portal-language"
        type="button"
        :lang="language === 'ja' ? 'en' : 'ja'"
        :aria-label="language === 'ja' ? 'Switch to English' : '日本語に切り替える'"
        @click="switchLanguage"
      >
        {{ language === 'ja' ? 'English' : '日本語' }}
      </button>
    </template>
    <template #doc-before>
      <p class="guide-language">
        {{
          language === 'ja'
            ? '本文は英語の原文です。検索には英語のキーワードを使用してください。'
            : 'Original guide in English'
        }}
      </p>
    </template>
  </Layout>
</template>

<style scoped>
.portal-language {
  flex-shrink: 0;
  min-height: 40px;
  padding: 0 0.625rem;
  margin-inline-start: 0.5rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  color: #193074;
  font-size: 0.875rem;
  font-weight: 600;
}

.portal-language:hover,
.portal-language:focus-visible {
  background: var(--vp-c-brand-soft);
}

.guide-language {
  margin-block-end: 1rem;
  color: var(--vp-c-text-2);
  font-size: 0.875rem;
  line-height: 1.6;
}
</style>

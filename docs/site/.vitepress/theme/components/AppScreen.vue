<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import { landingLocale } from './landing-copy.mjs'

// One screen of the app, loaded shortly before it is reached. When it comes into view it
// takes its main step once: review the spec, open the commit, run the Ride.
const props = defineProps({ view: { type: String, required: true }, title: { type: String, required: true } })
const { lang } = useData()
const source = computed(() => `${withBase('/demo/index.html')}?view=${props.view}&lang=${landingLocale(lang.value)}`)
const root = ref(null), frame = ref(null), active = ref(false), ready = ref(false)
let near, inView, seen = false, timer

// Braces, not an expression body: otherwise Safari names the iframe as the sender and the app ignores it.
const play = () => {
  if (seen && ready.value) timer = setTimeout(() => { frame.value?.contentWindow?.postMessage({ channel: 'free-rider-demo', type: 'play' }, location.origin) }, 350)
}
function receive(event) {
  if (event.source !== frame.value?.contentWindow || event.origin !== location.origin) return
  if (event.data?.channel === 'free-rider-demo' && event.data.type === 'ready') { ready.value = true; play() }
}
onMounted(() => {
  addEventListener('message', receive)
  near = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { active.value = true; near.disconnect() } }, { rootMargin: '700px 0px' })
  inView = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { seen = true; play(); inView.disconnect() } }, { threshold: .4 })
  near.observe(root.value); inView.observe(root.value)
})
onBeforeUnmount(() => { near?.disconnect(); inView?.disconnect(); clearTimeout(timer); removeEventListener('message', receive) })
</script>

<template>
  <div ref="root" class="app-screen" :data-view="view">
    <iframe v-if="active" :key="source" ref="frame" :src="source" :title="title" :class="{ 'is-ready': ready }"
      sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer" />
  </div>
</template>

<style scoped>
.app-screen { height: 680px; overflow: hidden; border: 1px solid var(--rule); background: #151718; }
iframe { display: block; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity .3s; }
iframe.is-ready { opacity: 1; }
@media (max-width: 480px) { .app-screen { height: 620px; } }
</style>

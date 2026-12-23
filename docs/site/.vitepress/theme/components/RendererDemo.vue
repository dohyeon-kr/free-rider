<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData, withBase } from 'vitepress'
import { LANDING_COPY, landingLocale } from './landing-copy.mjs'

const emit = defineEmits(['flow'])
const { lang } = useData()
const locale = computed(() => landingLocale(lang.value))
const copy = computed(() => LANDING_COPY[locale.value].demo)
const scenarios = [
  { id: 'login', label: 'Log in', method: 'POST', path: '/auth/login' },
  { id: 'profile', label: 'Get profile', method: 'GET', path: '/users/me' },
  { id: 'orders', label: 'List orders', method: 'GET', path: '/orders' },
]
const root = ref(null)
const frame = ref(null)
const active = ref(false)
const ready = ref(false)
const failed = ref(false)
const busy = ref(false)
const selected = ref('login')
const results = ref({})
const note = ref('')
const revision = ref(0)
const demoUrl = computed(() => `${withBase('/demo/index.html')}?lang=${locale.value}`)
const result = computed(() => results.value[selected.value])
const hint = computed(() => {
  if (failed.value) return copy.value.failed
  if (!ready.value) return copy.value.loading
  if (busy.value) return copy.value.sending
  if (note.value) return copy.value[note.value]
  if (result.value?.status === 401) return copy.value.unauthorized
  if (result.value?.status >= 400) return copy.value.error
  if (selected.value === 'login' && result.value) return copy.value.loginDone
  if (result.value) return copy.value.success
  if (selected.value === 'profile') return results.value.login?.status === 200 ? copy.value.profile : copy.value.unauthorized
  return selected.value === 'orders' ? copy.value.orders : copy.value.ready
})
let observer
let timeout
let shown = false
const clearTimer = () => { if (timeout) window.clearTimeout(timeout); timeout = undefined }
// Not an expression body: when a timer returns postMessage directly, Safari names the iframe as the sender.
function tell(message) {
  frame.value?.contentWindow?.postMessage({ channel: 'free-rider-demo', ...message }, window.location.origin)
}
function armTimeout() {
  clearTimer()
  timeout = window.setTimeout(() => { if (!ready.value) failed.value = true }, 15000)
}
function loadDemo() { active.value = true; armTimeout() }
function reset() {
  ready.value = false; failed.value = false; busy.value = false
  selected.value = 'login'; results.value = {}; note.value = ''; revision.value++
  emit('flow', { type: 'cancelled' })
  loadDemo()
}
function select(id) {
  if (!ready.value || busy.value || !frame.value) return
  note.value = ''
  tell({ type: 'select', scenario: id })
}
function receive(event) {
  if (event.source !== frame.value?.contentWindow || event.origin !== window.location.origin) return
  const data = event.data
  if (!data || data.channel !== 'free-rider-demo') return
  const valid = scenarios.some(scenario => scenario.id === data.scenario)
  if (data.type === 'ready') {
    clearTimer(); ready.value = true; failed.value = false
    if (valid) selected.value = data.scenario
    // The first request sends itself once, so the screen opens with an answer in it.
    if (!shown) { shown = true; window.setTimeout(() => tell({ type: 'play' }), 700) }
  } else if (data.type === 'selection') {
    if (valid) selected.value = data.scenario
    note.value = ''
  } else if (data.type === 'request-start') {
    busy.value = true; note.value = ''
  } else if (data.type === 'response') {
    busy.value = false
    if (valid && Number.isInteger(data.status) && Number.isFinite(data.elapsed) && Number.isFinite(data.bytes)) {
      results.value = { ...results.value, [data.scenario]: { status: data.status, elapsed: Math.max(0, data.elapsed), bytes: Math.max(0, data.bytes) } }
    }
  } else if (data.type === 'cancelled') {
    busy.value = false; note.value = 'cancelled'
  } else if (data.type === 'note' && data.code === 'reset-required') note.value = 'removed'
  else if (data.type === 'error') { clearTimer(); failed.value = true; busy.value = false }
  emit('flow', { type: data.type, scenario: valid ? data.scenario : null, status: data.status })
}
onMounted(() => {
  window.addEventListener('message', receive)
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); loadDemo() }
    })
    observer.observe(root.value)
  } else loadDemo()
})
watch(locale, async () => { if (active.value) { await nextTick(); reset() } })
onBeforeUnmount(() => { observer?.disconnect(); clearTimer(); window.removeEventListener('message', receive) })
</script>

<template>
  <div ref="root" class="renderer-demo" data-testid="renderer-demo" role="region" :aria-label="copy.frame">
    <div class="demo-bar">
      <div class="demo-scenarios" role="group" aria-label="Sample request">
        <button v-for="scenario in scenarios" :key="scenario.id" type="button"
          :data-testid="`demo-scenario-${scenario.id}`" :aria-pressed="selected === scenario.id"
          :disabled="!ready" @click="select(scenario.id)">
          <span>{{ scenario.label }}</span><code>{{ scenario.method }} {{ scenario.path }}</code>
        </button>
      </div>
      <p role="status" aria-live="polite">{{ hint }}</p>
      <button type="button" class="demo-reset" data-testid="demo-reset" @click="reset">Reset</button>
    </div>
    <div class="demo-viewport" :aria-busy="!ready || busy">
      <iframe v-if="active" :key="`${locale}-${revision}`" ref="frame" data-demo-frame :src="demoUrl"
        :title="copy.frame" sandbox="allow-scripts allow-same-origin" allow="clipboard-write"
        referrerpolicy="no-referrer" :class="{ 'is-ready': ready && !failed }" />
    </div>
  </div>
</template>

<style scoped>
/* A container, so the height below follows the width the app itself gets. */
.renderer-demo { container-type: inline-size; margin-inline: var(--gutter); border: 1px solid var(--rule); }
.demo-bar { display: flex; align-items: stretch; min-height: 64px; padding-right: 8px; border-bottom: 1px solid var(--rule); }
.demo-scenarios { display: flex; min-width: 0; }
.demo-scenarios button { position: relative; display: grid; align-content: center; gap: 1px; padding: 8px 20px; color: var(--ink-2); font-size: 14px; line-height: 1.4; text-align: left; transition: color .15s, background-color .15s; }
.demo-scenarios button::before { content: ''; position: absolute; inset: -1px 0 auto; height: 2px; background: var(--mark); transform: scaleX(0); transform-origin: 0 50%; transition: transform .28s cubic-bezier(.2,.7,.2,1); }
.demo-scenarios button:hover { color: var(--ink); }
.demo-scenarios button:active { background: var(--panel-2); }
.demo-scenarios button[aria-pressed="true"] { background: var(--panel); color: var(--ink); }
.demo-scenarios button[aria-pressed="true"]::before { transform: none; }
.demo-scenarios button:disabled { cursor: default; }
.demo-scenarios code { font: 12px/1.4 var(--vp-font-family-mono); color: var(--ink-2); white-space: nowrap; }
.demo-bar p { flex: 1; align-self: center; margin: 0; padding: 8px 20px; color: var(--ink-2); font-size: 14px; line-height: 1.45; text-align: right; }
.demo-reset { align-self: center; min-height: 40px; padding: 0 12px; border-radius: 5px; font-size: 14px; transition: background-color .15s; }
.demo-reset:hover { background: var(--panel-2); }
.demo-reset:active { transform: translateY(1px); }
.renderer-demo button:focus-visible { outline-offset: -3px; }
.demo-viewport { height: clamp(560px, 68vh, 760px); background: #151718; }
.demo-viewport iframe { display: block; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity .3s; }
.demo-viewport iframe.is-ready { opacity: 1; }
@container (max-width: 1199px) { .demo-viewport { height: 800px; } }
@media (max-width: 860px) {
  .demo-bar { flex-wrap: wrap; padding: 0; }
  .demo-scenarios { flex: 1 0 100%; }
  .demo-scenarios button { flex: 1 1 0; min-width: 0; padding: 10px 4px 9px 15px; }
  .demo-bar p { min-height: 52px; display: flex; align-items: center; padding: 8px 0 8px 15px; border-top: 1px solid var(--rule); text-align: left; }
  .demo-reset { align-self: stretch; min-height: 52px; padding: 0 15px; border-top: 1px solid var(--rule); border-radius: 0; }
}
@media (max-width: 480px) { .renderer-demo { margin-inline: 8px; } .demo-viewport { height: 860px; } .demo-scenarios code { font-size: 11px; letter-spacing: -.03em; } }
@media (prefers-reduced-motion: reduce) { .demo-viewport iframe { transition: none; } }
</style>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useData, withBase } from 'vitepress'

const { lang } = useData()
const english = computed(() => lang.value?.startsWith('en'))
const locale = computed(() => english.value ? 'en' : 'ko')
const copy = computed(() => english.value ? {
  select: 'Choose a sample request', login: 'Login', profile: 'Profile', orders: 'Orders',
  reset: 'Reset', expand: 'Open in a new tab',
  loading: 'Loading the app screen…', failed: 'The demo could not load.', retry: 'Try again',
  ready: 'Change the email in Body, then press Send.',
  profileHint: 'Your token is already connected. Press Send to see the profile.',
  ordersHint: 'Change limit to 1 in Params, then press Send. The response changes with it.',
  sending: 'Sending the sample request…', loginDone: 'Token saved. Choose Profile next.',
  unauthorized: 'Send Login first. The next request uses the token it returns.',
  success: 'Response received. Try another request, or change a value and send again.',
  error: 'This is a sample error. Read the response, fix the request and send again.',
  cancelled: 'Request cancelled. Your edits are still here.', removed: 'A sample request was deleted. Reset to bring it back.',
  detail: 'Responses are samples and nothing is sent to an outside API. Edits disappear when you reload. Files, Git, MCP and scripts run in the installed app.',
  frame: 'Free Rider sample workspace', sampleTime: 'Simulated time',
} : {
  select: '샘플 요청 선택', login: '로그인', profile: '내 프로필', orders: '주문 목록',
  reset: '초기화', expand: '새 탭에서 열기',
  loading: '앱 화면을 불러오고 있어요…', failed: '데모를 불러오지 못했어요.', retry: '다시 시도',
  ready: 'Body에서 이메일을 바꾸고 Send를 눌러 보세요.',
  profileHint: '토큰은 이미 연결됐어요. Send를 누르면 프로필이 나와요.',
  ordersHint: 'Params에서 limit을 1로 바꾸고 Send를 눌러 보세요. 응답도 따라 바뀌어요.',
  sending: '샘플 요청을 보내고 있어요…', loginDone: '토큰을 저장했어요. 이제 내 프로필을 골라 보세요.',
  unauthorized: '로그인을 먼저 보내세요. 그때 받은 토큰을 다음 요청에서 써요.',
  success: '응답이 왔어요. 다른 요청을 고르거나 값을 바꿔 다시 보내 보세요.',
  error: '샘플 오류예요. 응답을 읽고 요청을 고쳐 다시 보내 보세요.',
  cancelled: '요청을 취소했어요. 입력한 내용은 그대로 있어요.', removed: '샘플 요청이 삭제됐어요. 초기화하면 다시 나와요.',
  detail: '응답은 샘플이고 외부 API로는 아무것도 보내지 않아요. 새로고침하면 바꾼 내용이 사라져요. 파일, Git, MCP, 스크립트는 설치한 앱에서 쓸 수 있어요.',
  frame: 'Free Rider 샘플 워크스페이스', sampleTime: '모의 실행 시간',
})
const scenarios = [
  { id: 'login', method: 'POST', path: '/auth/login' },
  { id: 'profile', method: 'GET', path: '/users/me' },
  { id: 'orders', method: 'GET', path: '/orders' },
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
  if (selected.value === 'profile') return results.value.login?.status === 200 ? copy.value.profileHint : copy.value.unauthorized
  return selected.value === 'orders' ? copy.value.ordersHint : copy.value.ready
})
let observer
let timeout
const clearTimer = () => { if (timeout) window.clearTimeout(timeout); timeout = undefined }
function armTimeout() {
  clearTimer()
  timeout = window.setTimeout(() => { if (!ready.value) failed.value = true }, 15000)
}
function loadDemo() { active.value = true; armTimeout() }
function reset() {
  ready.value = false; failed.value = false; busy.value = false
  selected.value = 'login'; results.value = {}; note.value = ''; revision.value++
  loadDemo()
}
function select(id) {
  if (!ready.value || busy.value || !frame.value) return
  note.value = ''
  frame.value.contentWindow.postMessage({ channel: 'free-rider-demo', type: 'select', scenario: id }, window.location.origin)
}
function receive(event) {
  if (event.source !== frame.value?.contentWindow || event.origin !== window.location.origin) return
  const data = event.data
  if (!data || data.channel !== 'free-rider-demo') return
  const valid = scenarios.some(scenario => scenario.id === data.scenario)
  if (data.type === 'ready') {
    clearTimer(); ready.value = true; failed.value = false
    if (valid) selected.value = data.scenario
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
    <div class="demo-head">
      <div class="demo-scenarios" role="group" :aria-label="copy.select">
        <button v-for="scenario in scenarios" :key="scenario.id" type="button"
          :data-testid="`demo-scenario-${scenario.id}`" :aria-pressed="selected === scenario.id"
          :disabled="!ready || busy" @click="select(scenario.id)">
          <strong>{{ copy[scenario.id] }}</strong><code>{{ scenario.method }} {{ scenario.path }}</code>
        </button>
      </div>
      <div class="demo-tools">
        <button type="button" data-testid="demo-reset" @click="reset">{{ copy.reset }}</button>
        <a :href="demoUrl" target="_blank" rel="noopener noreferrer">{{ copy.expand }}</a>
      </div>
    </div>
    <div class="demo-guidance">
      <p role="status" aria-live="polite">{{ hint }}</p>
      <span v-if="result && !busy" class="demo-result" :class="{ 'has-error': result.status >= 400 }" :title="copy.sampleTime">{{ result.status }}</span>
    </div>
    <div class="demo-viewport" :aria-busy="!ready || busy">
      <iframe v-if="active" :key="`${locale}-${revision}`" ref="frame" data-demo-frame :src="demoUrl"
        :title="copy.frame" sandbox="allow-scripts allow-same-origin" allow="clipboard-write"
        referrerpolicy="no-referrer" :class="{ 'is-ready': ready && !failed }" />
      <div v-if="!ready || failed" class="demo-loading">
        <p>{{ failed ? copy.failed : copy.loading }}</p>
        <button v-if="failed" type="button" @click="reset">{{ copy.retry }}</button>
      </div>
    </div>
    <p class="demo-caption">{{ copy.detail }}</p>
  </div>
</template>

<style scoped>
.renderer-demo { width: min(100% - var(--gutter) * 2, 1400px); margin: 0 auto; }
.demo-head { display: flex; align-items: stretch; justify-content: space-between; gap: 16px; padding: 0 18px 0 0; border-radius: 12px 12px 0 0; background: var(--asphalt); color: var(--on-asphalt); }
.demo-scenarios { display: flex; min-width: 0; }
.demo-scenarios button { display: grid; gap: 1px; min-height: 68px; padding: 10px 28px 10px 24px; border: 0; border-bottom: 5px solid transparent; background: none; color: var(--on-asphalt); text-align: left; cursor: pointer; }
.demo-scenarios button:first-child { border-radius: 12px 0 0; }
.demo-scenarios button:hover:not(:disabled) { background: var(--asphalt-2); }
.demo-scenarios button[aria-pressed="true"] { border-bottom-color: var(--centre-line); background: var(--asphalt-2); }
.demo-scenarios button:disabled { cursor: default; }
.demo-scenarios strong { font-size: 17px; line-height: 1.4; }
.demo-scenarios code { white-space: nowrap; color: var(--on-asphalt-2); font: 14px/1.4 var(--vp-font-family-mono); }
.demo-tools { display: flex; align-items: center; gap: 6px; }
.demo-tools > * { display: inline-flex; align-items: center; min-height: 44px; padding: 0 12px; border: 0; border-radius: 6px; background: none; color: var(--on-asphalt); font: 600 15px/1.2 var(--vp-font-family-base); text-decoration: none; cursor: pointer; white-space: nowrap; }
.demo-tools > :hover { background: var(--asphalt-2); }
.renderer-demo :is(button, a):focus-visible { outline: 3px solid var(--centre-line); outline-offset: -3px; }
.demo-guidance { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 12px 24px; background: #111516; color: #eef2f1; }
.demo-guidance p { margin: 0; font-size: 17px; line-height: 1.5; font-weight: 600; }
.demo-result { flex-shrink: 0; padding: 3px 10px; border-radius: 4px; background: #123527; color: #8fe0b4; font: 700 15px/1.5 var(--vp-font-family-mono); }
.demo-result.has-error { background: #43201d; color: #ffb1a8; }
.demo-viewport { position: relative; height: 660px; overflow: hidden; border-radius: 0 0 12px 12px; background: #1a2021; }
.demo-viewport iframe { display: block; width: 100%; height: 100%; border: 0; opacity: 0; transition: opacity .2s; }
.demo-viewport iframe.is-ready { opacity: 1; }
.demo-loading { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 16px; padding: 24px; color: #cdd5d3; text-align: center; }
.demo-loading p { margin: 0; }
.demo-loading button { min-height: 44px; padding: 0 20px; border: 0; border-radius: 6px; background: #f6f8f7; color: #141a1b; font: 700 16px var(--vp-font-family-base); cursor: pointer; }
.demo-caption { max-width: 62em; margin: 14px 0 0; color: var(--ink-2); font-size: 15px; line-height: 1.6; }
@media (max-width: 900px) { .demo-scenarios button { padding-inline: 14px; } .demo-tools > * { padding: 0 8px; } }
@media (max-width: 720px) {
  .renderer-demo { width: 100%; }
  .demo-head { flex-direction: column; gap: 0; padding: 0; border-radius: 0; }
  .demo-scenarios button { flex: 1 1 auto; min-width: 0; padding: 10px 6px 8px; text-align: center; }
  .demo-scenarios button:first-child { border-radius: 0; }
  .demo-scenarios strong { font-size: 16px; }
  .demo-scenarios code { white-space: nowrap; font-size: 12px; letter-spacing: -.02em; }
  .demo-tools { justify-content: space-between; padding: 0 8px; border-top: 1px solid #ffffff26; }
  .demo-guidance { min-height: 74px; padding: 12px 20px; }
  .demo-guidance p { font-size: 16px; }
  .demo-viewport { height: 700px; border-radius: 0; }
  .demo-caption { margin-inline: var(--gutter); }
}
@media (prefers-reduced-motion: reduce) { .demo-viewport iframe { transition: none; } }
</style>

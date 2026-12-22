<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import { watchRailActivity } from './rail-activity.mjs'

const props = defineProps({ copy: { type: Object, required: true } })

// `passed` is the only state. Server markup shows the finished ride, so the section
// still reads correctly without scripts or motion.
const steps = props.copy.steps
const root = ref(null)
const passed = ref(steps.length)
const running = ref(false)
let timer = 0
let started = false
let stop = () => {}

const status = computed(() => running.value ? 'running' : passed.value === steps.length ? 'done' : 'idle')
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function advance() {
  passed.value += 1
  if (passed.value >= steps.length) { running.value = false; return }
  timer = window.setTimeout(advance, 850)
}
function ride() {
  window.clearTimeout(timer)
  if (still()) { passed.value = steps.length; return }
  passed.value = 0
  running.value = true
  timer = window.setTimeout(advance, 850)
}

onMounted(() => {
  if (still()) return
  passed.value = 0
  stop = watchRailActivity(root.value, visible => {
    if (visible && !started) { started = true; ride() }
  })
})
onBeforeUnmount(() => { stop(); window.clearTimeout(timer) })
</script>

<template>
  <div class="course">
    <div class="course-bar">
      <div class="course-intro"><slot /></div>
      <p><small>{{ copy.example }}</small><strong>{{ copy.course }}</strong></p>
      <button type="button" class="button button--sign" :disabled="running" @click="ride">{{ running ? copy.running : copy.run }}</button>
      <span class="sr-only" role="status">{{ copy.status[status] }}</span>
    </div>
    <div ref="root" class="course-road" :style="{ '--p': passed / steps.length }" aria-hidden="true">
      <img :class="{ 'is-riding': running }" :src="withBase('/rider.svg')" alt="" width="1288" height="1280" loading="lazy">
    </div>
    <ol class="course-steps">
      <li v-for="(step, index) in steps" :key="step.name" :class="{ 'is-passed': index < passed, 'is-next': running && index === passed }">
        <strong>{{ step.name }}</strong>
        <code><b>{{ step.method }}</b> {{ step.path }}</code>
        <span class="course-result">{{ index < passed ? `PASS · ${step.status}` : copy.waiting }}</span>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.course-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: 1fr auto; gap: 14px 64px; align-items: end; width: min(100% - var(--gutter) * 2, var(--page-width)); margin: 0 auto; }
.course-intro { grid-row: 1 / 3; }
.course-bar > p { display: grid; gap: 2px; margin: 0; }
.course-bar small { color: var(--ink-2); font-size: 14px; }
.course-bar strong { font-size: 18px; }
.course-road { position: relative; height: 190px; margin-top: -4px; overflow: hidden; container-type: inline-size; background: linear-gradient(transparent 104px, var(--asphalt) 104px); }
.course-road::before { content: ''; position: absolute; inset: 143px 0 auto; height: 7px; background: repeating-linear-gradient(90deg, var(--paint) 0 56px, transparent 56px 100px); }
.course-road::after { content: ''; position: absolute; inset: auto 0 0; height: 5px; background: var(--centre-line); }
.course-road img { position: absolute; left: 0; bottom: 14px; width: auto; height: 164px; transform: translateX(calc(max(var(--gutter), (100cqw - var(--page-width)) / 2) + var(--p) * (min(100cqw - var(--gutter) * 2, var(--page-width)) - 165px))); transition: transform .85s cubic-bezier(.45, .05, .35, 1); }
.course-steps { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: min(100% - var(--gutter) * 2, var(--page-width)); margin: 0 auto; padding: 0; list-style: none; }
.course-steps li { display: grid; align-content: start; gap: 6px; padding: 18px 20px 0 0; }
.course-steps strong { font-size: 18px; }
.course-steps code { color: var(--ink-2); font: 14px/1.5 var(--vp-font-family-mono); overflow-wrap: anywhere; }
.course-steps code b { font-weight: 700; color: var(--ink); }
.course-result { justify-self: start; padding: 3px 9px; border-radius: 4px; background: var(--surface-2); color: var(--ink-2); font: 600 14px/1.5 var(--vp-font-family-mono); }
.is-passed .course-result { background: var(--add-bg); color: var(--add); }
.is-next .course-result { box-shadow: inset 0 0 0 1.5px var(--link); }
@media (max-width: 720px) {
  .course-bar { gap: 20px 16px; align-items: center; }
  .course-intro { grid-area: 1 / 1 / 2 / 3; }
  .course-road { margin-top: 14px; }
  .course-road { height: 150px; background: linear-gradient(transparent 84px, var(--asphalt) 84px); }
  .course-road::before { inset-block-start: 112px; height: 6px; }
  .course-road img { height: 128px; transform: translateX(calc(var(--gutter) + var(--p) * (100cqw - var(--gutter) * 2 - 129px))); }
  .course-steps { grid-template-columns: 1fr; }
  .course-steps li { grid-template-columns: 1fr auto; gap: 2px 12px; padding: 13px 0; border-bottom: 1px solid var(--rule); }
  .course-steps code { grid-row: 2; }
  .course-result { grid-area: 1 / 2 / 3 / 3; align-self: center; }
}
@media (prefers-reduced-motion: reduce) { .course-road img { transition: none; } }
</style>

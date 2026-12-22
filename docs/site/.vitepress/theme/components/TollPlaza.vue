<script setup>
import { onBeforeUnmount, ref } from 'vue'
import { BREW_INSTALL, LINKS } from './landing-copy.mjs'

defineProps({ copy: { type: Object, required: true }, downloads: { type: Object, required: true } })
const copied = ref('')
let timer = 0
async function copyBrew() {
  try {
    await navigator.clipboard.writeText(BREW_INSTALL)
    copied.value = 'copied'
  } catch { copied.value = 'copyFailed' }
  window.clearTimeout(timer)
  timer = window.setTimeout(() => { copied.value = '' }, 2200)
}
onBeforeUnmount(() => window.clearTimeout(timer))
</script>

<template>
  <section id="download" class="toll">
    <div class="toll-head">
      <h2>{{ copy.display.toll }}</h2>
      <p>{{ copy.toll.lead }}</p>
    </div>
    <div class="toll-canopy" aria-hidden="true" />
    <ul class="toll-lanes">
      <li>
        <h3>{{ copy.display.lanes[0] }}</h3><p>{{ copy.toll.lanes[0] }}</p>
        <a class="button button--paint" :href="downloads.arm" :aria-label="`${copy.display.lanes[0]} ${copy.toll.download}`">{{ copy.toll.download }}</a>
      </li>
      <li>
        <h3>{{ copy.display.lanes[1] }}</h3><p>{{ copy.toll.lanes[1] }}</p>
        <a class="button button--paint" :href="downloads.intel" :aria-label="`${copy.display.lanes[1]} ${copy.toll.download}`">{{ copy.toll.download }}</a>
      </li>
      <li class="toll-brew">
        <h3>{{ copy.display.lanes[2] }}</h3><p>{{ copy.toll.lanes[2] }}</p>
        <pre tabindex="0" :aria-label="copy.toll.brewLabel"><code>{{ BREW_INSTALL }}</code></pre>
        <button type="button" class="button button--paint" @click="copyBrew"><span aria-live="polite">{{ copied ? copy.toll[copied] : copy.toll.copy }}</span></button>
      </li>
    </ul>
    <p class="toll-links">
      <span>{{ copy.toll.requirement }}</span>
      <a :href="LINKS.license" target="_blank" rel="noopener noreferrer">{{ copy.toll.license }}</a>
      <a :href="LINKS.repository" target="_blank" rel="noopener noreferrer">{{ copy.toll.github }}</a>
      <a :href="LINKS.sponsor" target="_blank" rel="noopener noreferrer">{{ copy.toll.sponsor }}</a>
    </p>
  </section>
</template>

<style scoped>
.toll { padding: 84px max(var(--gutter), calc((100% - var(--page-width)) / 2)) 40px; background: var(--asphalt); color: var(--on-asphalt); }
.toll-head { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 18px 48px; }
h2 { margin: 0; color: var(--centre-line); font: 400 clamp(64px, 10.4vw, 152px)/.92 var(--font-display); }
.toll-head p { max-width: 27em; margin: 0 0 6px; font-size: 18px; line-height: 1.65; text-wrap: pretty; }
.toll-lanes { display: grid; grid-template-columns: 1fr .9fr 2.3fr; margin: 44px 0 0; padding: 0; list-style: none; }
.toll-lanes li { position: relative; display: grid; grid-template-rows: auto auto 1fr auto; min-width: 0; padding: 6px 32px 10px; }
.toll-lanes li:first-child { padding-left: 0; }
.toll-lanes li:last-child { padding-right: 0; }
.toll-lanes li + li::before { content: ''; position: absolute; left: -3px; top: 0; bottom: 0; width: 6px; background: repeating-linear-gradient(var(--paint) 0 36px, transparent 36px 60px); }
h3 { margin: 0; font: 400 32px/1.15 var(--font-display); }
.toll-lanes p { margin: 6px 0 0; color: var(--on-asphalt-2); font-size: 16px; }
pre { min-width: 0; margin: 16px 0; padding: 13px 15px; border-radius: 6px; background: #14191a; color: #eef2f1; overflow-x: auto; font: 13px/1.75 var(--vp-font-family-mono); }
pre code { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.toll-lanes .button { grid-row: 4; justify-self: start; }
.toll-links { display: flex; flex-wrap: wrap; gap: 6px 30px; margin: 44px 0 0; font-size: 16px; }
.toll-links > * { display: inline-flex; align-items: center; min-height: 44px; }
.toll-links a { color: inherit; text-decoration: underline; text-underline-offset: 5px; text-decoration-thickness: 1px; }
.toll-links a:hover { text-decoration-thickness: 2px; }
.toll-links a:focus-visible, pre:focus-visible, .button:focus-visible { outline-color: var(--centre-line); }
@media (max-width: 860px) {
  .toll { padding-top: 60px; }
  .toll-lanes { grid-template-columns: 1fr; margin-top: 30px; }
  .toll-lanes li, .toll-lanes li:first-child, .toll-lanes li:last-child { column-gap: 12px; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto; align-items: center; padding: 22px 0; }
  .toll-lanes li + li::before { left: 0; right: 0; top: -2px; bottom: auto; width: auto; height: 4px; background: repeating-linear-gradient(90deg, var(--paint) 0 30px, transparent 30px 50px); }
  .toll-lanes li > :is(h3, p) { grid-column: 1; }
  .toll-lanes li:not(.toll-brew) .button { grid-area: 1 / 2 / 3 / 3; }
  .toll-brew :is(pre, .button) { grid-column: 1 / -1; grid-row: auto; }
  h3 { font-size: 24px; white-space: nowrap; }
  .toll-links { margin-top: 22px; }
}
@media (max-width: 480px) {
  .toll-lanes li:not(.toll-brew) .button { padding-inline: 14px; font-size: 15px; }
  h3 { font-size: 21px; }
}
@media (max-width: 380px) { h3 { font-size: 19px; } }
</style>

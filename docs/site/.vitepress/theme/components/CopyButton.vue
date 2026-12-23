<script setup>
import { onBeforeUnmount, ref } from 'vue'

const props = defineProps({ text: { type: String, required: true }, label: { type: String, default: 'Copy' }, target: { type: Object, default: null } })
const emit = defineEmits(['failed'])
const state = ref('idle')
let timer

async function copy() {
  try {
    await navigator.clipboard.writeText(props.text)
    state.value = 'done'; emit('failed', false)
  } catch {
    // Without clipboard access the text is at least selected, ready for the keyboard shortcut.
    if (props.target) getSelection()?.selectAllChildren(props.target)
    state.value = 'failed'; emit('failed', true)
  }
  clearTimeout(timer)
  timer = setTimeout(() => { state.value = 'idle' }, 1800)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <button type="button" class="copy-button" :data-state="state" @click="copy">
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4">
      <path class="sheet" d="M5.5 5.5h7v8h-7zM3.5 10.5v-8h7" /><path class="check" pathLength="1" d="m3 8.5 3.2 3.2L13 4.8" />
    </svg>
    <span aria-live="polite">{{ state === 'done' ? 'Copied' : state === 'failed' ? 'Text selected' : label }}</span>
  </button>
</template>

<style scoped>
.copy-button { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border: 1px solid var(--rule-2); border-radius: 6px; background: var(--page); color: var(--ink); font-size: 14px; font-weight: 500; white-space: nowrap; cursor: pointer; transition: border-color .15s, transform .15s; }
.copy-button:hover { border-color: var(--ink); }
.copy-button:active { transform: translateY(1px); }
.sheet { transition: opacity .15s; }
.check { stroke: var(--focus); stroke-width: 1.8; stroke-dasharray: 1; stroke-dashoffset: 1; transition: stroke-dashoffset .28s ease-out; }
[data-state="done"] .sheet { opacity: 0; }
[data-state="done"] .check { stroke-dashoffset: 0; }
</style>

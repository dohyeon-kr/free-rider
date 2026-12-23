<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createField } from './data-field.mjs'
import { watchActivity } from './activity.mjs'
import { MESSAGES } from './sample-text.mjs'

const canvas = ref(null)
let field, stop, sizes, theme, scenario = 'login'

/** The demo's own events drive the field, so it only moves when a request does. */
function follow({ type, scenario: id, status }) {
  if (!field) return
  if (type === 'selection' && MESSAGES[id] && id !== scenario) field.show(MESSAGES[scenario = id])
  else if (type === 'request-start') field.send()
  else if (type === 'response') status < 400 ? field.answer() : field.cancel()
  else if (type === 'cancelled') field.cancel()
}
defineExpose({ follow })
onMounted(() => {
  field = createField(canvas.value, MESSAGES[scenario])
  stop = watchActivity(canvas.value, on => field.run(on))
  sizes = new ResizeObserver(() => field.resize())
  sizes.observe(canvas.value)
  document.fonts?.ready.then(() => field?.resize())
  theme = new MutationObserver(() => field.recolor())
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
})
onBeforeUnmount(() => { stop?.(); field?.run(false); field = null; sizes?.disconnect(); theme?.disconnect() })
</script>

<template><canvas ref="canvas" class="data-field" aria-hidden="true" /></template>

<style scoped>
.data-field { display: block; width: 100%; height: 100%; color: var(--ink); font-family: var(--vp-font-family-mono); }
</style>

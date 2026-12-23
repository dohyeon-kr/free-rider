<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createMorph } from './data-morph.mjs'

const props = defineProps({ from: { type: Array, required: true }, to: { type: Array, required: true } })
const canvas = ref(null)
let morph, sizes, theme, seen, media, frame = 0, visible = false

function seek() {
  frame = 0
  if (!morph) return
  if (media.matches) return morph.seek(1)
  const { top, height } = canvas.value.getBoundingClientRect()
  // Starts as the figure comes in and is complete before it reaches the middle.
  morph.seek((innerHeight * .96 - (top + height * .5)) / (innerHeight * .42))
}
const scroll = () => { if (visible && !frame) frame = requestAnimationFrame(seek) }
onMounted(() => {
  media = matchMedia('(prefers-reduced-motion: reduce)')
  morph = createMorph(canvas.value, props.from, props.to)
  sizes = new ResizeObserver(() => { morph.resize(); seek() }); sizes.observe(canvas.value)
  document.fonts?.ready.then(() => { morph?.resize(); seek() })
  theme = new MutationObserver(() => morph.recolor())
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  seen = new IntersectionObserver(entries => { visible = entries.at(-1).isIntersecting; seek() }); seen.observe(canvas.value)
  addEventListener('scroll', scroll, { passive: true })
  media.addEventListener('change', seek)
})
onBeforeUnmount(() => {
  removeEventListener('scroll', scroll); media?.removeEventListener('change', seek); cancelAnimationFrame(frame)
  sizes?.disconnect(); theme?.disconnect(); seen?.disconnect(); morph = null
})
</script>

<template><canvas ref="canvas" class="data-morph" aria-hidden="true" /></template>

<style scoped>
.data-morph { display: block; width: 100%; height: 200px; color: var(--ink-2); font-family: var(--vp-font-family-mono); }
</style>

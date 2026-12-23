<script setup>
import { computed, ref } from 'vue'
import { useData } from 'vitepress'
import CopyButton from './CopyButton.vue'
import { getMcpHandoffPrompt, resolveMcpHandoffLocale } from './mcp-handoff-prompts.mjs'

const props = defineProps({
  locale: { type: String, default: '' },
  variant: { type: String, default: 'doc' }
})
const { lang } = useData()
const text = ref(null)
const resolvedLocale = computed(() => resolveMcpHandoffLocale(props.locale || lang.value || 'ko'))
const prompt = computed(() => getMcpHandoffPrompt(resolvedLocale.value))
</script>

<template>
  <section class="mcp-handoff-prompt" :class="`mcp-handoff-prompt--${variant}`" :data-locale="resolvedLocale">
    <div class="handoff-toolbar">
      <span>Connection prompt</span>
      <CopyButton :text="prompt" :target="text" label="Copy prompt" />
    </div>
    <pre tabindex="0" aria-label="Connection prompt"><code ref="text">{{ prompt }}</code></pre>
  </section>
</template>

<style scoped>
.mcp-handoff-prompt { overflow: hidden; margin: 16px 0; border: 1px solid var(--rule); border-radius: 6px; background: var(--vp-code-block-bg); }
.handoff-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 0 8px 0 18px; border-bottom: 1px solid var(--rule); color: var(--ink-2); font-size: 14px; }
pre { max-height: 520px; margin: 0; padding: 18px; overflow: auto; background: transparent; }
pre:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
code { display: block; padding: 0; background: none; color: var(--ink); font: 13px/1.72 var(--vp-font-family-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.mcp-handoff-prompt--landing { margin: 0; }
.mcp-handoff-prompt--landing pre { max-height: 300px; padding-bottom: 40px; mask-image: linear-gradient(#000 calc(100% - 44px), transparent); }
</style>

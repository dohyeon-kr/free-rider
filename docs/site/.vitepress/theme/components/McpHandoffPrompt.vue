<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useData } from 'vitepress'
import { getMcpHandoffPrompt, resolveMcpHandoffLocale } from './mcp-handoff-prompts.mjs'

const props = defineProps({
  locale: { type: String, default: '' },
  variant: { type: String, default: 'doc' }
})

const { lang } = useData()
const copied = ref(false)
let resetTimer = null

const resolvedLocale = computed(() => resolveMcpHandoffLocale(props.locale || lang.value || 'ko'))
const prompt = computed(() => getMcpHandoffPrompt(resolvedLocale.value))
const label = computed(() => resolvedLocale.value === 'en' ? 'Connection prompt' : '연결 프롬프트')
const copyLabel = computed(() => {
  if (copied.value) return resolvedLocale.value === 'en' ? 'Copied' : '복사됨'
  return resolvedLocale.value === 'en' ? 'Copy prompt' : '프롬프트 복사'
})

async function copyPrompt() {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return
  await navigator.clipboard.writeText(prompt.value)
  copied.value = true
  if (resetTimer) clearTimeout(resetTimer)
  resetTimer = setTimeout(() => { copied.value = false }, 1400)
}

onBeforeUnmount(() => {
  if (resetTimer) clearTimeout(resetTimer)
})
</script>

<template>
  <section
    class="mcp-handoff-prompt"
    :class="`mcp-handoff-prompt--${variant}`"
    :data-locale="resolvedLocale"
  >
    <div class="handoff-toolbar">
      <span>{{ label }}</span>
      <button type="button" @click="copyPrompt"><span aria-live="polite">{{ copyLabel }}</span></button>
    </div>
    <pre tabindex="0" :aria-label="label"><code>{{ prompt }}</code></pre>
  </section>
</template>

<style scoped>
.mcp-handoff-prompt {
  overflow: hidden;
  margin: 16px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-code-block-bg);
}
.handoff-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 60px;
  padding: 0 8px 0 18px;
  border-bottom: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-2);
  font-size: 14px;
  font-weight: 700;
}
.handoff-toolbar button {
  min-height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: 6px;
  color: #fff;
  background: var(--sign);
  font: inherit;
  font-size: 15px;
  white-space: nowrap;
  cursor: pointer;
}
.handoff-toolbar button:hover { background: var(--sign-hover); }
pre {
  max-height: 520px;
  margin: 0;
  padding: 18px;
  overflow: auto;
  background: transparent;
}
code {
  display: block;
  color: var(--vp-c-text-1);
  font: 13px/1.72 var(--vp-font-family-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.mcp-handoff-prompt--landing {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 210px;
  border-radius: 10px;
  background: var(--surface);
}
.mcp-handoff-prompt--landing pre { flex: 1 1 0; min-height: 0; padding: 14px 18px; }
.mcp-handoff-prompt--landing code { font-size: 14px; line-height: 1.7; }
@media (max-width: 980px) {
  .mcp-handoff-prompt--landing pre { flex: none; height: 220px; }
}
</style>

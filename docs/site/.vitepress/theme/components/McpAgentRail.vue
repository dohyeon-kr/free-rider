<script setup>
import { withBase } from 'vitepress'

defineProps({ copy: { type: Object, required: true } })
const agents = [
  { name: 'Codex', icon: withBase('/brands/codex.svg') },
  { name: 'Claude Code', icon: withBase('/brands/claude.svg') },
  { name: 'Gemini CLI', icon: withBase('/brands/gemini.svg') },
  { name: 'Cursor', icon: withBase('/brands/cursor.svg') },
]
</script>

<template>
  <figure class="mcp-rail" role="img" :aria-label="copy.figure">
    <ul class="mcp-rail-agents">
      <li v-for="agent in agents" :key="agent.name"><img :src="agent.icon" alt="" width="26" height="26" loading="lazy" decoding="async"><b>{{ agent.name }}</b></li>
    </ul>
    <svg class="mcp-rail-merge" viewBox="0 0 120 304" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none"><path d="M0 38C70 38 50 152 120 152" /><path d="M0 114C60 114 60 152 120 152" /><path d="M0 190C60 190 60 152 120 152" /><path d="M0 266C70 266 50 152 120 152" /></g>
    </svg>
    <div class="mcp-rail-rider">
      <img :src="withBase('/free-rider-app-icon.png')" alt="" width="104" height="104" loading="lazy" decoding="async">
      <b>Free Rider</b><small>{{ copy.app }}</small>
    </div>
    <div class="mcp-rail-exit"><i /><b>{{ copy.api }}</b></div>
  </figure>
</template>

<style scoped>
.mcp-rail { display: grid; grid-template-columns: auto minmax(40px, 120px) auto minmax(0, 1fr); align-items: center; margin: 0; padding: 26px; border-radius: 10px; background: var(--asphalt); color: var(--on-asphalt); }
.mcp-rail-agents { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.mcp-rail-agents li { display: flex; align-items: center; gap: 10px; height: 64px; padding: 0 16px 0 12px; border-radius: 6px; background: var(--asphalt-2); font-size: 15px; white-space: nowrap; }
.mcp-rail-agents b { font-weight: 650; }
.mcp-rail-merge { width: 100%; height: 304px; }
.mcp-rail-merge path { stroke: var(--paint); stroke-width: 4; stroke-dasharray: 16 11; vector-effect: non-scaling-stroke; }
.mcp-rail-rider { display: grid; justify-items: center; padding: 14px 18px 18px; border-radius: 8px; background: var(--sign); color: #fff; box-shadow: inset 0 0 0 3px var(--sign), inset 0 0 0 5px #fff; text-align: center; }
.mcp-rail-rider b { font-size: 18px; }
.mcp-rail-rider small { font-size: 14px; }
.mcp-rail-exit { display: grid; grid-template-columns: minmax(20px, 1fr) auto; align-items: center; gap: 12px; padding-left: 0; white-space: nowrap; }
.mcp-rail-exit i { height: 4px; background: repeating-linear-gradient(90deg, var(--paint) 0 16px, transparent 16px 27px); }
@media (max-width: 720px) {
  .mcp-rail { grid-template-columns: 1fr; justify-items: center; padding: 18px; }
  .mcp-rail-agents { grid-template-columns: 1fr 1fr; width: 100%; gap: 8px; }
  .mcp-rail-agents li { height: 52px; padding-inline: 8px 4px; font-size: 14px; gap: 7px; }
  .mcp-rail-merge { display: none; }
  .mcp-rail-rider { grid-template-columns: auto auto; column-gap: 12px; align-items: center; justify-items: start; margin-top: 34px; padding: 8px 20px 8px 10px; position: relative; }
  .mcp-rail-rider::before { content: ''; position: absolute; left: 50%; bottom: 100%; width: 4px; height: 34px; background: repeating-linear-gradient(var(--paint) 0 9px, transparent 9px 15px); }
  .mcp-rail-rider img { width: 60px; height: 60px; grid-row: 1 / 3; }
  .mcp-rail-rider b { align-self: end; }.mcp-rail-rider small { align-self: start; }
  .mcp-rail-rider { text-align: left; }
  .mcp-rail-exit { grid-template-columns: 1fr; justify-items: center; gap: 6px; }
  .mcp-rail-agents img { width: 22px; height: 22px; }
  .mcp-rail-exit i { width: 4px; height: 34px; background: repeating-linear-gradient(var(--paint) 0 9px, transparent 9px 15px); }
}
</style>

<script setup>
defineProps({ copy: { type: Object, required: true } })
const lines = [
  [' ', 41, '"name": "List orders",'],
  [' ', 42, '"method": "GET",'],
  ['-', 43, '"url": "{{baseUrl}}/orders",'],
  ['+', 43, '"url": "{{baseUrl}}/v2/orders",'],
  [' ', 44, '"authConfig": {'],
  [' ', 45, '  "type": "bearer",'],
  [' ', 46, '  "token": "{{accessToken}}"'],
  [' ', 47, '},'],
]
</script>

<template>
  <figure class="git-change">
    <figcaption><code>open-api.collection.json</code><span>{{ copy.example }}</span></figcaption>
    <ol :aria-label="copy.diff">
      <li v-for="([sign, number, text], index) in lines" :key="index" :class="{ 'is-add': sign === '+', 'is-remove': sign === '-' }">
        <span class="line-number" aria-hidden="true">{{ number }}</span>
        <span class="line-sign" aria-hidden="true">{{ sign }}</span>
        <span v-if="sign !== ' '" class="sr-only">{{ sign === '+' ? copy.addedLine : copy.removedLine }}</span>
        <code>{{ text }}</code>
      </li>
    </ol>
    <dl>
      <div><dt>{{ copy.branch }}</dt><dd>main</dd></div>
      <div><dt>{{ copy.message }}</dt><dd>{{ copy.messageValue }}</dd></div>
    </dl>
  </figure>
</template>

<style scoped>
.git-change { margin: 0; border-block: 1px solid var(--rule); background: var(--surface); }
figcaption, dl, li { padding-inline: max(var(--gutter), calc((100% - var(--page-width)) / 2)); }
figcaption { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-block: 14px; border-bottom: 1px solid var(--rule); color: var(--ink-2); font-size: 14px; }
figcaption > * { white-space: nowrap; }
figcaption code { color: var(--ink); font: 600 15px var(--vp-font-family-mono); }
ol { margin: 0; padding: 12px 0; list-style: none; }
li { display: grid; grid-template-columns: 44px 26px minmax(0, 1fr); font: clamp(14px, 1.45vw, 20px)/1.75 var(--vp-font-family-mono); }
li code { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.line-number { color: var(--ink-2); font-size: .8em; line-height: 2.18; }
.is-add { background: var(--add-bg); color: var(--add); font-weight: 600; }
.is-remove { background: var(--remove-bg); color: var(--remove); }
:is(.is-add, .is-remove) .line-number { color: inherit; }
dl { display: flex; flex-wrap: wrap; gap: 6px 40px; margin: 0; padding-block: 16px; border-top: 1px solid var(--rule); font-size: 15px; }
dl div { display: flex; gap: 12px; }
dt { color: var(--ink-2); }
dd { margin: 0; font-weight: 600; }
@media (max-width: 720px) { figcaption code { font-size: 14px; } figcaption { font-size: 13px; gap: 10px; } li { grid-template-columns: 30px 18px minmax(0, 1fr); } }
</style>

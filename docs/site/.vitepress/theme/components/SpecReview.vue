<script setup>
import { computed, ref } from 'vue'

// Mirrors the decisions in src/ui/sync-review.js: removals start unchecked and an
// unresolved conflict blocks the apply button.
const props = defineProps({ copy: { type: Object, required: true } })
const changes = [
  { id: 'GET /orders', kind: 'updated', reason: 'status' },
  { id: 'PATCH /preferences', kind: 'updated', conflict: true },
  { id: 'POST /orders/{id}/refund', kind: 'added' },
  { id: 'DELETE /sessions', kind: 'removed', reason: 'removed' },
]
const initial = () => changes.filter(change => change.kind !== 'removed').map(change => change.id)
const selected = ref(initial())
const choice = ref('')
const applied = ref(0)
const blocked = computed(() => !choice.value && selected.value.includes('PATCH /preferences'))
const summary = computed(() => applied.value
  ? props.copy.applied(applied.value)
  : props.copy.selected(selected.value.length) + (blocked.value ? props.copy.blocked : ''))
const breakingCount = changes.filter(change => change.reason).length
function apply() { applied.value = selected.value.length }
function reset() { selected.value = initial(); choice.value = ''; applied.value = 0 }
</script>

<template>
  <div class="screen review">
    <div class="screen-bar"><strong>{{ copy.heading }}</strong><span>{{ copy.example }}</span></div>
    <p class="review-alert">{{ copy.breaking(breakingCount) }}</p>
    <fieldset :disabled="applied > 0">
      <legend class="sr-only">{{ copy.heading }}</legend>
      <div v-for="change in changes" :key="change.id" class="review-row">
        <input v-model="selected" type="checkbox" :value="change.id" :aria-label="copy.include(change.id)">
        <details :open="change.conflict">
          <summary>
            <code>{{ change.id }}</code><span class="review-kind">{{ copy.kinds[change.kind] }}</span>
            <span v-if="change.reason" class="tag tag--warn">BREAKING 1</span>
            <span v-if="change.conflict" class="tag" :class="{ 'tag--ok': choice }">{{ choice ? copy.resolved : copy.conflict }}</span>
          </summary>
          <div class="review-body">
            <p v-if="change.reason"><strong>{{ copy.impact }}</strong> {{ copy.reasons[change.reason] }}</p>
            <p v-else-if="!change.conflict">{{ copy.added }}</p>
            <template v-else>
              <code class="review-key">query.limit</code>
              <dl><div v-for="(value, index) in [20, 50, 100]" :key="value"><dt>{{ copy.columns[index] }}</dt><dd>{{ value }}</dd></div></dl>
              <select v-model="choice" :aria-label="copy.conflictLabel">
                <option value="">{{ copy.choose }}</option><option value="local">{{ copy.keep }}</option><option value="incoming">{{ copy.take }}</option>
              </select>
            </template>
          </div>
        </details>
      </div>
    </fieldset>
    <div class="review-foot">
      <p role="status">{{ summary }}</p>
      <button v-if="applied" type="button" class="button button--sign" @click="reset">{{ copy.again }}</button>
      <button v-else type="button" class="button button--sign" :disabled="!selected.length || blocked" @click="apply">{{ copy.apply }}</button>
    </div>
  </div>
</template>

<style scoped>
.review-alert { margin: 0; padding: 12px 20px; background: var(--remove-bg); color: var(--remove); font-size: 15px; font-weight: 700; }
fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
.review-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 14px; padding: 0 20px; border-bottom: 1px solid var(--rule); }
.review-row > input { width: 20px; height: 20px; margin: 16px 0 0; accent-color: var(--sign); }
summary { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-height: 52px; padding: 12px 24px 12px 0; position: relative; cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary::after { content: ''; width: 8px; height: 8px; position: absolute; top: 19px; right: 4px; border: solid var(--ink-2); border-width: 0 2px 2px 0; transform: rotate(45deg); }
details[open] > summary::after { top: 23px; transform: rotate(225deg); }
summary code { font: 600 15px/1.5 var(--vp-font-family-mono); overflow-wrap: anywhere; }
.review-kind { color: var(--ink-2); font-size: 14px; }
.tag { padding: 2px 8px; border-radius: 4px; background: var(--surface-2); color: var(--ink); font-size: 13px; font-weight: 700; }
.tag--warn { background: var(--remove-bg); color: var(--remove); }
.tag--ok { background: var(--add-bg); color: var(--add); }
.review-body { padding: 0 0 18px; font-size: 15px; line-height: 1.65; }
.review-body p { margin: 0; color: var(--ink-2); }
.review-body p strong { color: var(--ink); }
.review-key { font: 600 14px var(--vp-font-family-mono); }
dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 8px 0 12px; }
dl div { padding: 10px 12px; border-radius: 6px; background: var(--surface-2); }
dt { color: var(--ink-2); font-size: 13px; }
dd { margin: 0; font: 700 20px/1.4 var(--vp-font-family-mono); }
select { width: 100%; max-width: 280px; min-height: 44px; padding: 0 12px; border: 1px solid var(--vp-c-border); border-radius: 6px; background: var(--page); color: var(--ink); font: 15px var(--vp-font-family-base); }
.review-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px 20px; min-height: 76px; padding: 14px 20px; }
.review-foot p { margin: 0; font-size: 15px; line-height: 1.5; }
.review-foot .button { flex-shrink: 0; }
@media (max-width: 480px) {
  .review-foot { flex-direction: column; align-items: stretch; padding-block: 16px 20px; }
  .review-row { padding-inline: 16px; gap: 0 12px; }
}
</style>

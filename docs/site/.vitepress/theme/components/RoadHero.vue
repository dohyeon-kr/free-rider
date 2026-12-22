<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'

defineProps({
  copy: { type: Object, required: true },
  downloads: { type: Object, required: true },
  guide: { type: String, required: true },
})

// Scrolling is the throttle: the painted road runs under a rider who stays put, and
// the toll gate passes overhead. Without motion the first frame is simply the page.
const track = ref(null)
const scene = ref(null)
let frame = 0
let media

function paint() {
  frame = 0
  if (!track.value || !scene.value) return
  const box = track.value.getBoundingClientRect()
  const top = Number.parseFloat(getComputedStyle(track.value).scrollMarginTop) || 0
  // The pin's spare track first, then most of the way out of view.
  const length = box.height - scene.value.parentElement.offsetHeight + scene.value.offsetHeight * .7
  const progress = Math.min(1, Math.max(0, (top - box.top) / length))
  scene.value.style.setProperty('--ride', media?.matches ? '0' : progress.toFixed(4))
}
function schedule() { if (!frame) frame = requestAnimationFrame(paint) }

onMounted(() => {
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  media.addEventListener('change', schedule)
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  schedule()
})
onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame)
  media?.removeEventListener('change', schedule)
  window.removeEventListener('scroll', schedule)
  window.removeEventListener('resize', schedule)
})
</script>

<template>
  <section ref="track" class="hero">
    <div class="hero-pin">
      <div ref="scene" class="road-scene">
        <div class="view">
          <i class="lane lane--centre" /><i class="lane lane--edge" />
          <div class="road">
            <div class="road-paint">
              <i class="lane-dash" />
              <h1 class="road-title"><span v-for="line in copy.display.hero" :key="line">{{ line }}{{ ' ' }}</span></h1>
              <p class="road-next" aria-hidden="true">{{ copy.display.road }}<i /></p>
            </div>
          </div>
          <div class="gate" aria-hidden="true">
            <i /><i />
            <span class="gate-sign"><small>{{ copy.hero.gateTag }}</small><b>{{ copy.display.gate }}</b></span>
          </div>
        </div>
        <img class="hero-rider" :src="withBase('/rider.svg')" alt="" width="1288" height="1280" fetchpriority="high">
      </div>
      <div class="hero-desk">
        <p class="hero-lead">{{ copy.hero.lead }}</p>
        <div class="actions">
          <a class="button button--go" :href="downloads.arm">{{ copy.hero.primary }}</a>
          <a class="text-link" :href="downloads.intel">{{ copy.hero.intel }}</a>
          <a class="text-link ghost" :href="guide">{{ copy.hero.guide }}</a>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hero { position: relative; scroll-margin-top: var(--nav-height); }
.hero-pin { display: grid; grid-template-rows: minmax(0, 1fr) auto; height: min(100svh - var(--nav-height), 50vw + 116px); min-height: 520px; }

/* Everything in the scene is sized from its height (cqh), so the composition keeps its
   shape on every screen. The eye sits --eye above the ground and --near from the glass. */
.road-scene { --ride: 0; position: relative; overflow: hidden; contain: strict; container-type: size; background: linear-gradient(var(--sky) 22%, var(--asphalt) 22%); }
.view { --near: 100cqh; --eye: 78cqh; --travel: calc(var(--ride) * 340cqh); position: absolute; inset: 0; perspective: var(--near); perspective-origin: 50% 22%; pointer-events: none; }
.road { position: absolute; bottom: 0; left: 50%; width: 0; height: 700cqh; transform: rotateX(90deg); transform-origin: 50% 100%; transform-style: preserve-3d; }
.road-paint { position: absolute; inset: 0; transform: translateY(var(--travel)); will-change: transform; }

/* The solid lines never change as we ride along them, so they stay out of the moving layer. */
.lane { --half: 126cqh; position: absolute; top: 22%; bottom: 0; left: 50%; width: var(--half); background: var(--paint); clip-path: polygon(0 0, 100% 100%, calc(100% - 3.4cqh) 100%); }
.lane--centre { background: var(--centre-line); transform: translateX(-100%) scaleX(-1); }
.lane-dash { position: absolute; top: 0; bottom: 142cqh; left: 14cqh; width: 3.4cqh; background: repeating-linear-gradient(0deg, var(--paint) 0 34cqh, transparent 34cqh 78cqh); }

.road-title { margin: 0; color: var(--paint); font: 400 1px/1 var(--font-display); }
.road-title span { position: absolute; bottom: var(--at); left: var(--x); font-size: var(--size); white-space: nowrap; transform: scaleY(var(--stretch)); transform-origin: 0 100%; }
.road-title span:first-child { --at: 60cqh; --x: -117cqh; --size: 31cqh; --stretch: 2.5; }
.road-title span:last-child { --at: 3cqh; --x: -95cqh; --size: 19.4cqh; --stretch: 2.4; }
.hero:lang(en) .road-title span:first-child { --size: 19.4cqh; --stretch: 3.6; }
.hero:lang(en) .road-title span:last-child { --at: 7cqh; --size: 14.2cqh; --stretch: 3; }
.road-next { position: absolute; bottom: 345cqh; left: -74cqh; margin: 0; color: var(--paint); font: 400 30cqh/1 var(--font-display); white-space: nowrap; transform: scaleY(2.2); transform-origin: 0 100%; }
.hero:lang(en) .lane-dash { bottom: 176cqh; }
.hero:lang(en) .road-next { left: -98cqh; font-size: 17cqh; transform: scaleY(3); }
.hero:lang(en) .road-next i { width: 13cqh; height: 15cqh; margin-left: 5cqh; }
.road-next i { display: inline-block; width: 22cqh; height: 24cqh; margin-left: 9cqh; background: currentColor; clip-path: polygon(36% 0, 64% 0, 64% 48%, 100% 48%, 50% 100%, 0 48%, 36% 48%); }

.gate { position: absolute; bottom: 0; left: 50%; width: 300cqh; height: 144cqh; margin-left: -150cqh; border-top: 7cqh solid var(--steel); transform: translateZ(calc(var(--travel) - 290cqh)); }
.gate > i { position: absolute; top: 0; bottom: 0; left: 4cqh; width: 5cqh; background: var(--steel); }
.gate > i + i { right: 4cqh; left: auto; }
.gate-sign { position: absolute; top: -16cqh; left: 50%; display: flex; align-items: center; gap: 6cqh; padding: 5cqh 9cqh; border-radius: 3cqh; background: var(--sign); color: #fff; box-shadow: inset 0 0 0 1cqh var(--sign), inset 0 0 0 2cqh #fff; transform: translateX(-50%); white-space: nowrap; }
.gate-sign small { font-size: 9cqh; font-weight: 700; }
.gate-sign b { font: 400 21cqh/1.1 var(--font-display); }

.hero-rider { position: absolute; bottom: 1.5%; left: calc(50% + 17cqh); width: auto; max-width: none; height: 78cqh; }

.hero-desk { display: flex; align-items: center; justify-content: space-between; gap: 20px 56px; width: min(100% - var(--gutter) * 2, var(--page-width)); margin: 0 auto; padding: 26px 0 28px; }
.hero-lead { max-width: 33em; margin: 0; font-size: 18px; line-height: 1.65; text-wrap: pretty; }
.actions { display: flex; flex-shrink: 0; align-items: center; gap: 8px 26px; }

@media (min-width: 981px) and (min-height: 640px) and (prefers-reduced-motion: no-preference) {
  .hero::after { content: ''; display: block; height: 42svh; }
  .hero-pin { position: sticky; top: var(--nav-height); }
}
@media (max-width: 980px) {
  .hero-desk { flex-direction: column; align-items: flex-start; }
}
/* Portrait: the rider is ahead of us and both lines are painted right in front. */
@media (max-width: 720px), (max-aspect-ratio: 1) {
  .hero-pin { height: auto; min-height: 0; grid-template-rows: min(116vw, 66svh) auto; }
  .hero-rider { bottom: 36%; left: 50%; height: 51cqh; transform: translateX(-46%); }
  .road-title span:first-child { --at: 40cqh; --x: -60cqh; --size: 23cqh; --stretch: 1.9; }
  .road-title span:last-child { --at: 1cqh; --x: -38.5cqh; --size: 12.8cqh; --stretch: 2; }
  .view { --travel: calc(var(--ride) * 110cqh); }
  .lane { --half: 82cqh; }
  .lane-dash { display: none; }
  .road-next { display: none; }
  .hero:lang(en) .road-title span:first-child { --size: 16cqh; --stretch: 2.6; }
  .hero:lang(en) .road-title span:last-child { --at: 5cqh; --size: 9.4cqh; --stretch: 2.6; }
  .gate { width: 200cqh; margin-left: -100cqh; }
  .hero-desk { padding: 22px 0 8px; }
}
@media (max-width: 720px) {
  .hero-lead { font-size: 17px; }
  .actions { flex-wrap: wrap; width: 100%; }
  .actions .button { width: 100%; }
}
</style>

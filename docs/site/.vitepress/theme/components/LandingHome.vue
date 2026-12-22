<script setup>
import { computed } from 'vue'
import { useData, withBase } from 'vitepress'
import CourseRide from './CourseRide.vue'
import GitChange from './GitChange.vue'
import McpAgentRail from './McpAgentRail.vue'
import McpHandoffPrompt from './McpHandoffPrompt.vue'
import RendererDemo from './RendererDemo.vue'
import RoadHero from './RoadHero.vue'
import SpecReview from './SpecReview.vue'
import TollPlaza from './TollPlaza.vue'
import { LANDING_COPY, landingLocale } from './landing-copy.mjs'
import { useReleaseDownloads } from './release-downloads.mjs'

const { lang } = useData()
const locale = computed(() => landingLocale(lang.value))
const copy = computed(() => LANDING_COPY[locale.value])
const downloads = useReleaseDownloads()
const COLLECTION_FILE = 'open-api.collection.json'
const gitLead = computed(() => copy.value.git.lead.split(COLLECTION_FILE))
const doc = path => withBase(`${locale.value === 'en' ? '/en' : ''}${path}`)
</script>

<template>
  <main :key="locale" class="landing">
    <RoadHero :copy="copy" :downloads="downloads" :guide="doc('/guide/getting-started')" />

    <section class="test-ride">
      <div class="lede"><h2>{{ copy.display.demo }}</h2><p>{{ copy.demo.lead }}</p></div>
      <RendererDemo />
    </section>

    <section class="ride">
      <CourseRide :copy="copy.ride">
        <h2>{{ copy.display.ride }}</h2>
        <p>{{ copy.ride.lead }} <a :href="doc('/guide/collection-runner')">{{ copy.ride.more }}</a></p>
      </CourseRide>
    </section>

    <section class="spec">
      <div class="spec-copy">
        <h2>{{ copy.display.spec }}</h2>
        <p>{{ copy.spec.lead }}</p>
        <ul><li v-for="point in copy.spec.points" :key="point">{{ point }}</li></ul>
        <a class="text-link" :href="doc('/guide/openapi-sync')">{{ copy.spec.more }}</a>
      </div>
      <SpecReview :copy="copy.spec" />
    </section>

    <section class="git">
      <div class="lede"><h2>{{ copy.display.git }}</h2><p>{{ gitLead[0] }}<span class="nowrap">{{ COLLECTION_FILE }}</span>{{ gitLead[1] }} <a :href="doc('/guide/git')">{{ copy.git.more }}</a></p></div>
      <GitChange :copy="copy.git" />
      <div class="git-foot">
        <p><strong>{{ copy.git.excluded }}</strong> <span v-for="item in copy.git.excludedItems" :key="item">{{ item }}</span></p>
        <p>{{ copy.git.note }}</p>
      </div>
    </section>

    <section class="mcp">
      <h2>{{ copy.display.mcp }}</h2>
      <McpAgentRail :copy="copy.mcp" />
      <div class="mcp-handoff">
        <p>{{ copy.mcp.lead }}</p>
        <McpHandoffPrompt :locale="locale" variant="landing" />
        <p class="mcp-note">{{ copy.mcp.note }} <a :href="doc('/guide/mcp')">{{ copy.mcp.more }}</a></p>
      </div>
    </section>

    <nav class="highway-sign" :aria-label="copy.sign.label">
      <p>{{ copy.sign.label }}</p>
      <ul>
        <li v-for="(item, index) in copy.sign.items" :key="item.link">
          <a :href="withBase(item.link)"><b>{{ copy.display.sign[index] }}</b><span>{{ item.text }}</span></a>
        </li>
      </ul>
    </nav>

    <TollPlaza :copy="copy" :downloads="downloads" />
  </main>
</template>

<style src="./landing.css" />

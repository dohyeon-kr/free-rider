<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { useData, withBase } from 'vitepress'
import AppScreen from './AppScreen.vue'
import CopyButton from './CopyButton.vue'
import DataField from './DataField.vue'
import DataMorph from './DataMorph.vue'
import McpHandoffPrompt from './McpHandoffPrompt.vue'
import RendererDemo from './RendererDemo.vue'
import { BREW_INSTALL, LANDING_COPY, LINKS, landingLocale } from './landing-copy.mjs'
import { useRelease } from './use-release.mjs'
import { RELAY } from './sample-text.mjs'
import { data as built } from '../release.data.mjs'
import './landing.css'

const { lang } = useData()
const locale = computed(() => landingLocale(lang.value))
const t = computed(() => LANDING_COPY[locale.value])
const guide = path => withBase(`${locale.value === 'en' ? '/en' : ''}/guide/${path}`)
const release = useRelease(built)
const field = ref(null), brew = ref(null), copyFailed = ref(false), started = ref('')
const builds = computed(() => [
  { id: 'silicon', name: 'Apple Silicon', note: t.value.download.silicon, href: release.arm, sums: LINKS.armSums },
  { id: 'intel', name: 'Intel', note: t.value.download.intel, href: release.intel, sums: LINKS.intelSums },
])
const proof = computed(() => [
  { id: 'version', label: 'Latest release', link: 'Release notes', href: LINKS.releases, value: release.version ? [`v${release.version}`, release.date].filter(Boolean).join(' · ') : t.value.proof.version },
  { id: 'source', label: 'Source code', link: 'View repository', href: LINKS.repository },
  { id: 'license', label: 'License', value: 'AGPL-3.0', link: 'Read license', href: LINKS.license },
  { id: 'price', label: 'Price', link: 'Read policy', href: LINKS.price },
  { id: 'storage', label: 'Workspace storage', link: 'View source', href: LINKS.storage },
  { id: 'network', label: 'Local servers', link: 'View source', href: LINKS.network },
  { id: 'secrets', label: 'Environment values', link: 'Git guide', href: guide('git') },
  { id: 'tests', label: 'Tests', link: 'View runs', href: LINKS.tests },
  { id: 'signing', label: 'Release signing', link: 'View workflow', href: LINKS.signing },
].map(row => ({ ...row, value: row.value ?? t.value.proof[row.id] })))
const guides = computed(() => [
  { id: 'requests', title: 'Requests', href: guide('requests') },
  { id: 'variables', title: 'Variables and scripts', href: guide('variables-and-scripts') },
  { id: 'mock', title: 'Mock Server', href: guide('mock-server') },
  { id: 'tests', title: 'Ride tests', href: withBase(`${locale.value === 'en' ? '/en' : ''}/reference/tests`) },
])
let timer
function start(id) {
  started.value = id
  clearTimeout(timer)
  timer = setTimeout(() => { started.value = '' }, 4000)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <main class="landing" :data-locale="locale">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-field"><DataField ref="field" /></div>
      <div class="hero-text">
        <h1 id="hero-title">An open source API client for macOS</h1>
        <p class="lead">{{ t.lead }}</p>
        <div class="actions">
          <a class="button primary" href="#download">Download for macOS</a>
          <a class="button" :href="LINKS.repository">View source on GitHub</a>
        </div>
        <p class="facts">
          <a v-if="release.version" :href="LINKS.releases">v{{ release.version }}</a>
          <span>No account</span><span>AGPL-3.0</span><span>macOS 13 or later</span><span>English and Korean</span>
        </p>
      </div>
    </section>
    <RendererDemo @flow="event => field?.follow(event)" />
    <p class="demo-note">{{ t.demo.note }}</p>

    <section class="feature openapi" aria-labelledby="openapi-title">
      <div class="words">
        <h2 id="openapi-title">Review every spec change before it applies</h2>
        <p>{{ t.openapi.body }}</p>
        <a class="more" :href="guide('openapi-sync')">OpenAPI guide</a>
      </div>
      <DataMorph :from="RELAY.response" :to="RELAY.openapi" />
      <AppScreen view="spec" :title="t.openapi.frame" />
    </section>

    <section class="feature git" aria-labelledby="git-title">
      <AppScreen view="git" :title="t.git.frame" />
      <div class="words">
        <h2 id="git-title">Your collection, as one file in Git</h2>
        <p>{{ t.git.body }}</p>
        <a class="more" :href="guide('git')">Git guide</a>
      </div>
      <DataMorph :from="RELAY.openapi" :to="RELAY.git" />
    </section>

    <section class="feature ride" aria-labelledby="ride-title">
      <h2 id="ride-title">PASS or FAIL for each request, in order</h2>
      <AppScreen view="ride" :title="t.ride.frame" />
      <div class="words">
        <p>{{ t.ride.body }}</p>
        <a class="more" :href="guide('collection-runner')">Ride guide</a>
      </div>
      <DataMorph :from="RELAY.git" :to="RELAY.ride" />
    </section>

    <section class="feature mcp" aria-labelledby="mcp-title">
      <DataMorph :from="RELAY.ride" :to="RELAY.mcp" />
      <div class="words">
        <h2 id="mcp-title">Agents can work with your saved requests</h2>
        <p>{{ t.mcp.body }}</p>
        <p>{{ t.mcp.off }}</p>
        <a class="more" :href="guide('mcp')">MCP guide</a>
      </div>
      <McpHandoffPrompt :locale="locale" variant="landing" />
    </section>

    <section class="proof" aria-labelledby="proof-title">
      <div class="words">
        <h2 id="proof-title">Check it yourself</h2>
        <p>{{ t.proof.body }}</p>
      </div>
      <dl>
        <div v-for="row in proof" :key="row.id" :data-proof="row.id">
          <dt>{{ row.label }}</dt>
          <dd>{{ row.value }}</dd>
          <dd><a class="more" :href="row.href" :aria-label="`${row.link}: ${row.label}`">{{ row.link }}</a></dd>
        </div>
      </dl>
    </section>

    <section id="download" class="download" aria-labelledby="download-title" tabindex="-1">
      <div class="words">
        <h2 id="download-title">Download Free Rider</h2>
        <p>{{ t.download.body }}</p>
      </div>
      <ul>
        <li v-for="build in builds" :key="build.id">
          <h3>{{ build.name }}</h3>
          <p>{{ build.note }}</p>
          <a class="button primary" :href="build.href" :data-download="build.id" :aria-label="`Download DMG for ${build.name}`" @click="start(build.id)">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path class="arrow" d="M8 2v8M4.8 7 8 10.2 11.2 7" /><path d="M3 13.5h10" /></svg>
            <span aria-live="polite">{{ started === build.id ? 'Download started' : 'Download DMG' }}</span>
          </a>
          <a class="more" :href="build.sums" :aria-label="`SHA-256 checksums for ${build.name}`">SHA-256 checksums</a>
        </li>
        <li class="brew">
          <h3>Homebrew</h3>
          <p>{{ t.download.brew }}</p>
          <pre tabindex="0" aria-label="Homebrew commands"><code ref="brew">{{ BREW_INSTALL }}</code></pre>
          <CopyButton :text="BREW_INSTALL" :target="brew" label="Copy commands" @failed="value => copyFailed = value" />
          <p v-if="copyFailed" class="copy-failed" role="alert">{{ t.download.copyFailed }}</p>
        </li>
      </ul>
      <p class="after"><a class="more" :href="LINKS.releases">All releases</a><a class="more" :href="LINKS.sponsor">Sponsor</a></p>
    </section>

    <section class="guides" aria-labelledby="guides-title">
      <h2 id="guides-title">More in the app</h2>
      <ul>
        <li v-for="item in guides" :key="item.id">
          <a :href="item.href"><strong>{{ item.title }}</strong><span>{{ t.guides[item.id] }}</span></a>
        </li>
      </ul>
    </section>
  </main>
</template>

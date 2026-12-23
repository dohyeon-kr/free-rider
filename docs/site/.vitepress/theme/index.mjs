import { h } from 'vue'
import DefaultTheme from 'vitepress/theme-without-fonts'
import NotFound from 'vitepress/dist/client/theme-default/NotFound.vue'
import '@fontsource-variable/geist/index.css'
import '@fontsource-variable/geist-mono/index.css'
import '@fontsource-variable/pretendard/dynamic-subset.css'
import LandingHome from './components/LandingHome.vue'
import McpHandoffPrompt from './components/McpHandoffPrompt.vue'
import './theme.css'

export default {
  extends: DefaultTheme,
  // The default page for a wrong address has no main landmark.
  Layout: () => h(DefaultTheme.Layout, null, { 'not-found': () => h('main', h(NotFound)) }),
  enhanceApp({ app }) {
    app.component('LandingHome', LandingHome)
    app.component('McpHandoffPrompt', McpHandoffPrompt)
  }
}

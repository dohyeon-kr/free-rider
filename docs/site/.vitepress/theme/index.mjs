import DefaultTheme from 'vitepress/theme-without-fonts'
import '@fontsource-variable/geist/index.css'
import '@fontsource-variable/geist-mono/index.css'
import '@fontsource-variable/pretendard/dynamic-subset.css'
import LandingHome from './components/LandingHome.vue'
import McpHandoffPrompt from './components/McpHandoffPrompt.vue'
import './theme.css'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('LandingHome', LandingHome)
    app.component('McpHandoffPrompt', McpHandoffPrompt)
  }
}

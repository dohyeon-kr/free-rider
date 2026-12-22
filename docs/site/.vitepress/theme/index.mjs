import DefaultTheme from 'vitepress/theme-without-fonts'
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

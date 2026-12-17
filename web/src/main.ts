import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import './styles/base.css'
import './styles/extract/kodbox.css'
import './styles/components/app.css'
import './styles/shell/shell.css'
import './styles/components/editor.css'

createApp(App).use(createPinia()).mount('#app')

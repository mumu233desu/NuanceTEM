import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [vue()],
  build: {
    target: ['es2020', 'chrome80', 'safari14', 'edge88', 'firefox78'],
    cssTarget: ['chrome80', 'safari14'],
  },
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version)
  }
})

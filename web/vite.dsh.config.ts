import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const srcDir = fileURLToPath(new URL('./src', import.meta.url))
const entryFile = fileURLToPath(new URL('./src/embed.ts', import.meta.url))

// The DeepSeek Harness client bundle: one IIFE exposing `KExplorerVue.mount`,
// plus one extracted stylesheet that scripts/build-dsh.mjs embeds into the
// DSH client module and injects inside a shadow root.
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': srcDir,
    },
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  build: {
    outDir: 'dist-dsh',
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    minify: 'esbuild',
    lib: {
      entry: entryFile,
      name: 'KExplorerVue',
      formats: ['iife'],
      fileName: () => 'kexplorer-vue.js',
      cssFileName: 'kexplorer-vue',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
})

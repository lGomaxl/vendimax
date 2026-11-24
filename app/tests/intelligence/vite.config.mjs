import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  optimizeDeps: { entries: ['tests/intelligence/index.html'] },
  resolve: {
    alias: [
      { find: '../data/store', replacement: resolve('tests/intelligence/store.ts') },
      { find: '../data/nube', replacement: resolve('tests/intelligence/nube.ts') },
    ],
  },
})

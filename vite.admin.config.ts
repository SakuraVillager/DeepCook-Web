import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  root: resolve(import.meta.dirname, 'admin'),
  base: './',
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist-admin'),
    emptyOutDir: false,
  },
  server: {
    proxy: {
      '/deepcook-api/': 'http://127.0.0.1:8392',
    },
  },
})

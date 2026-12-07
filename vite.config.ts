import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    // Inline the Courier Prime fonts so the app (and PDF export) works offline from any host.
    assetsInlineLimit: 120_000,
  },
})

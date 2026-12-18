import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss()],
  server: { proxy: { '/runs': 'http://127.0.0.1:8000', '/papers': 'http://127.0.0.1:8000' } },
})

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// dev: /api goes to the local FastAPI (backend, port 8010). Production: vercel.json rewrites /api to Railway.
export default defineConfig({
  plugins: [react()],
  server: { port: 5180, proxy: { '/api': 'http://127.0.0.1:8010' } },
})

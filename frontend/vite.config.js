import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// While the PHP backend is in development, run `php -S localhost:8000 -t backend/api`
// and set VITE_API_MODE=server in frontend/.env.local — the proxy below forwards /api/*
// directly to the PHP endpoints so cookies stay same-origin.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  preview: {
    host: true,
    allowedHosts: true,
  },
})

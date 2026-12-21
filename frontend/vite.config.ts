import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: 'localhost',
    port: 3001,
    strictPort: true,
  },
  build: {
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks: framework code rarely changes between deploys,
        // so returning users keep it cached when only application code changes.
        advancedChunks: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-router',
              test: /node_modules[\\/](react-router|react-router-dom|cookie|set-cookie-parser)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-http',
              test: /node_modules[\\/](axios|form-data|proxy-from-env|follow-redirects)[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
})

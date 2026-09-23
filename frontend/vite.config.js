import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import process from 'node:process'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/')
          if (!normalizedId.includes('/node_modules/')) return undefined
          if (normalizedId.includes('/node_modules/framer-motion/')) return 'motion-vendor'
          if (normalizedId.includes('/node_modules/@vidstack/react/')) return 'media-player-vendor'
          if (
            normalizedId.includes('/node_modules/react/')
            || normalizedId.includes('/node_modules/react-dom/')
            || normalizedId.includes('/node_modules/scheduler/')
          ) return 'react-vendor'
          return undefined
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',  // expose to local network
    port: Number(process.env.MY_SPACE_FRONTEND_PORT || 18473),
    strictPort: true,
  }
})

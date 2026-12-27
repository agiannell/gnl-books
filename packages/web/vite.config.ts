import react from '@vitejs/plugin-react'
import { defineConfig, type ServerOptions } from 'vite'
import { apiNotice, apiTarget } from './apiTarget.ts'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react()],
  // A build has no server, so a bad GNL_BOOKS_API must not fail it.
  server: command === 'serve' ? devServer() : undefined,
}))

function devServer(): ServerOptions {
  const target = apiTarget(process.env)
  console.log(apiNotice(target))

  return {
    // The Cognito app client lists http://localhost:5173 as a callback, so the
    // dev server must not quietly move to another port.
    port: 5173,
    strictPort: true,
    // In production CloudFront serves the API at /graphql on the site's own
    // origin. In development the same path goes to the API at `target`.
    proxy: { '/graphql': { target, changeOrigin: true } },
  }
}

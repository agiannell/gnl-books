import react from '@vitejs/plugin-react';
import { defineConfig, type ServerOptions } from 'vite';
import { LOCAL_DEV_PORT } from '../../infra/lib/config.ts';
import { apiNotice, apiTarget } from './apiTarget.ts';

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [react()],
  // A build has no server, so a bad GNL_BOOKS_API must not fail it.
  server: command === 'serve' ? devServer() : undefined,
}));

function devServer(): ServerOptions {
  const target = apiTarget(process.env);
  console.log(apiNotice(target));

  return {
    // Cognito lists only this port as a callback, so the dev server must not quietly move to another.
    port: LOCAL_DEV_PORT,
    strictPort: true,
    // In production CloudFront serves the API at /graphql on the site's own
    // origin.
    proxy: { '/graphql': { target, changeOrigin: true } },
  };
}

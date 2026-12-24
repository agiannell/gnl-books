import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const here = (...parts: string[]) => path.join(import.meta.dirname, ...parts);

export default defineConfig({
  root: here(),
  publicDir: here('..', 'web', 'public'),
  plugins: [react()],
  resolve: {
    // The web app's own imports of its Cognito sign-in and settings get stand-ins instead.
    alias: [
      { find: /^\.\/auth\.ts$/, replacement: here('src', 'web', 'demoAuth.ts') },
      { find: /^\.\/config\.ts$/, replacement: here('src', 'web', 'demoConfig.ts') },
    ],
  },
  server: { port: 4321, strictPort: true },
});

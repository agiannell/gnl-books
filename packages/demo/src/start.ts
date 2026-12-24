import path from 'node:path';
import { startStandaloneServer } from '@apollo/server/standalone';
import { createServer as createViteServer } from 'vite';
import { createDemoApi } from './api';
import { createDemoDatabase } from './database';
import { DEMO_PEOPLE, DEMO_PIN } from './people';
import { seedDemoFamily } from './seed';

async function start(): Promise<void> {
  const db = await createDemoDatabase();
  await seedDemoFamily(db);

  const api = createDemoApi(db);
  const graphql = await startStandaloneServer(api.server, {
    listen: { host: '127.0.0.1', port: 0 },
    context: async ({ req }) => {
      const parentToken = req.headers['x-parent-token'];
      return api.context(req.headers.authorization, Array.isArray(parentToken) ? parentToken[0] : parentToken);
    },
  });

  const web = await createViteServer({
    configFile: path.join(__dirname, '..', 'vite.config.mts'),
    server: { proxy: { '/graphql': graphql.url } },
  });
  await web.listen();

  const address = web.resolvedUrls!.local[0];
  console.log(`
Demo running at ${address}
  Parent PIN:            ${DEMO_PIN}
  Try a new family:      ${address}?as=newcomer
  Back to the parent:    ${address}?as=parent
  Parent's email:        ${DEMO_PEOPLE.parent.email}
Press Ctrl+C to stop. Changes are lost when it stops.
`);
}

// Everything is in memory, so there is nothing to close first.
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

start().catch((error) => {
  console.error(error);
  process.exit(1);
});

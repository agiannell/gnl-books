// What the deploy really bundles, followed from its entry points: none of it may be the demo's.
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_ONLY = /\/packages\/demo\/|\/@electric-sql\//;

async function lambdaFiles(entry: string): Promise<string[]> {
  const { metafile } = await esbuild({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    // As in the stack's bundling options.
    external: ['pg-native'],
    write: false,
    metafile: true,
    outdir: 'unused',
    logLevel: 'silent',
  });
  return Object.keys(metafile.inputs).map((file) => path.join(ROOT, file));
}

async function viteFiles(workspace: string, configFile: string): Promise<string[]> {
  const files: string[] = [];
  const root = path.join(ROOT, 'packages', workspace);
  await vite({
    root,
    configFile: path.join(root, configFile),
    logLevel: 'silent',
    build: { write: false },
    plugins: [{ name: 'list-files', moduleParsed: (module) => void files.push(module.id) }],
  });
  return files;
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('nothing from the demo ships', () => {
  it('not in the web build', async () => {
    const files = await viteFiles('web', 'vite.config.ts');

    expect(files).toContain(path.join(ROOT, 'packages/web/src/main.tsx'));
    expect(files.filter((file) => DEMO_ONLY.test(file))).toEqual([]);
  });

  it.each(['packages/graphql/src/lambda.ts', 'infra/lambda/migrate.ts'])('not in %s', async (entry) => {
    const files = await lambdaFiles(entry);

    expect(files).toContain(path.join(ROOT, entry));
    expect(files.filter((file) => DEMO_ONLY.test(file))).toEqual([]);
  });
});

describe('the demo web app', () => {
  it('is the real app with the Cognito sign-in and settings left out', async () => {
    const files = await viteFiles('demo', 'vite.config.mts');

    expect(files).toContain(path.join(ROOT, 'packages/web/src/routes.tsx'));
    expect(files).not.toContain(path.join(ROOT, 'packages/web/src/auth.ts'));
    expect(files).not.toContain(path.join(ROOT, 'packages/web/src/config.ts'));
  });
});

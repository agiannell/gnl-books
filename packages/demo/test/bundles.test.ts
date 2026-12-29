import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.join(__dirname, '..', '..', '..');
const DEMO_ONLY = /\/packages\/demo\/|\/@electric-sql\//;
// A path or package name, not the bare word, so prose about a demo passes.
const DEMO_REFERENCE = /(\.\.|packages)\/demo(?![\w-])|['"`]demo['"`]|@gnl-books\/demo|@electric-sql/;

const PRODUCTION_SOURCES = [
  'packages/web/src',
  'packages/web/index.html',
  'packages/web/vite.config.ts',
  'packages/web/package.json',
  'packages/graphql/src',
  'packages/graphql/package.json',
  'packages/core/src',
  'packages/core/package.json',
  'packages/limits/src',
  'packages/limits/package.json',
  'infra/lib',
  'infra/lambda',
  'infra/bin',
  'infra/package.json',
];

function filesUnder(source: string): string[] {
  const full = path.join(ROOT, source);
  if (path.extname(full)) return [full];
  return readdirSync(full, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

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

describe('the web build', () => {
  it('shares the limits without pulling in core', async () => {
    const files = await viteFiles('web', 'vite.config.ts');

    expect(files).toContain(path.join(ROOT, 'packages/limits/src/index.ts'));
    expect(files.filter((file) => file.includes('/packages/core/'))).toEqual([]);
  });
});

// A bundle's module list misses what `new URL()` and `new Worker()` pull in, so the sources are read too.
describe('production sources', () => {
  it.each(PRODUCTION_SOURCES)('%s never refers to the demo', (source) => {
    const referring = filesUnder(source).filter((file) => DEMO_REFERENCE.test(readFileSync(file, 'utf8')));

    expect(referring).toEqual([]);
  });

  it.each([
    "new URL('../../demo/src/people.ts', import.meta.url)",
    "new Worker(new URL('../../demo/src/people.ts', import.meta.url))",
    "path.join(__dirname, '..', '..', 'packages', 'demo')",
    '"@gnl-books/demo": "0.1.0"',
    "import { PGlite } from '@electric-sql/pglite';",
  ])('would be caught writing %s', (line) => {
    expect(line).toMatch(DEMO_REFERENCE);
  });

  it('may use the word in prose', () => {
    expect("// Nobody's demo of this: see the demo mode in the README.").not.toMatch(DEMO_REFERENCE);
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

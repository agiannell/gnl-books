import { readFileSync } from 'node:fs';
import { buildSummary } from './summary.mts';

const [diff] = process.argv.slice(2);
if (!diff) throw new Error('usage: write-summary.mts <diff file>');

process.stdout.write(buildSummary(readFileSync(diff, 'utf8')));

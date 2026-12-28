import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { maskLiveTemplate } from './live-template.mts';

const [responses, output] = process.argv.slice(2);
if (!responses || !output) throw new Error('usage: prepare-live-template.mts <responses directory> <output file>');
const read = (name: string) => readFileSync(join(responses, name), 'utf8');

writeFileSync(output, maskLiveTemplate(read('template.json'), read('zones.json'), read('account.txt')));

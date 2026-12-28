import { readFileSync, writeFileSync } from 'node:fs';
import { alignVersionIds } from './version-ids.mts';

const [live, synth] = process.argv.slice(2);
if (!live || !synth) throw new Error('usage: align-version-ids.mts <live template> <synthesized template>');

writeFileSync(live, alignVersionIds(readFileSync(live, 'utf8'), readFileSync(synth, 'utf8')));

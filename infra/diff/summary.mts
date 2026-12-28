// GitHub drops a step summary over 1 MiB, and the diff's box drawing is 3 bytes a character.
const DIFF_LIMIT = 200_000;
const LINE_LIMIT = 1_000;

// How `cdk diff` ends the line of a resource it will not just update.
const DESTRUCTIVE = /^\[[-~]\] \S+::\S+ .*\b(destroy|orphan|replace|may be replaced)$/;
// Any change to these is worth a look: CDK does not know every change that loses data.
const HOLDS_FAMILY_DATA = /^\[[-~]\] AWS::(DSQL::Cluster|Cognito::UserPool|Backup::BackupVault) /;

function codeBlock(text: string): string {
  const longestRun = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  return `${fence}\n${text}\n${fence}`;
}

function readable(diff: string): string {
  const shortened = diff
    .replace(/\b([0-9a-f]{8})[0-9a-f]{56}\b/g, '$1…')
    .split('\n')
    .map((line) => (line.length > LINE_LIMIT ? `${line.slice(0, LINE_LIMIT)}… (line cut)` : line))
    .join('\n')
    .trim();
  if (shortened.length <= DIFF_LIMIT) return shortened;
  return `${shortened.slice(0, DIFF_LIMIT)}\n… (diff cut: too long for the summary)`;
}

function section(title: string, lines: string[]): string[] {
  return lines.length > 0 ? [`## ${title}`, codeBlock(readable(lines.join('\n')))] : [];
}

export function buildSummary(diff: string): string {
  const lines = diff.split('\n');
  const destructive = lines.filter((line) => DESTRUCTIVE.test(line));
  const familyData = lines.filter((line) => HOLDS_FAMILY_DATA.test(line));

  const oldVersionGoes = destructive.some((line) => line.includes(' AWS::Lambda::Version '));

  return [
    '# What this PR changes in the live stack',
    ...section('REMOVED OR REPLACED', destructive),
    ...(oldVersionGoes
      ? ['A removed `AWS::Lambda::Version` is expected when the migration runner changes: the deploy runs it again.']
      : []),
    ...(destructive.length === 0 ? ['No resource is removed or replaced, as far as CDK can tell.'] : []),
    ...section('CHANGES TO WHAT HOLDS FAMILY DATA', familyData),
    '## cdk diff',
    'Template against template, so replacements come from what CDK knows about each resource type, not from CloudFormation.',
    codeBlock(readable(diff)),
    '',
  ].join('\n\n');
}

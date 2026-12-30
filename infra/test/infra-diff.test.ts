import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Template } from 'aws-cdk-lib/assertions';
import cdkJson from '../cdk.json';
import { findUnmaskedIds, maskIds, maskLiveTemplate, templateText, zoneIdOf } from '../diff/live-template.mts';
import { buildSummary } from '../diff/summary.mts';
import { alignVersionIds } from '../diff/version-ids.mts';
import { REGION, ZONE_NAME } from '../lib/config';
import { GnlBooksStack } from '../lib/gnl-books-stack';

const real = { accountId: '222233334444', zoneId: 'Z0EXAMPLE9ZONE' };
const zones = JSON.stringify({
  HostedZones: [{ Id: `/hostedzone/${real.zoneId}`, Name: `${ZONE_NAME}.`, Config: { PrivateZone: false } }],
});
const getTemplate = (resources: object) => JSON.stringify({ TemplateBody: { Resources: resources } });

const directory = mkdtempSync(path.join(tmpdir(), 'infra-diff-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe('masking the live template', () => {
  it('replaces the account ID and the zone ID, inside longer strings and keys too', () => {
    const text = `"cdk-assets-${real.accountId}-us-west-2" "arn:aws:iam::${real.accountId}:role/x" "k${real.accountId}k" "${real.zoneId}"`;
    expect(maskIds(text, real)).toBe(
      '"cdk-assets-111111111111-us-west-2" "arn:aws:iam::111111111111:role/x" "k111111111111k" "ZFAKE"',
    );
  });

  it.each([
    ['an empty account ID', { ...real, accountId: '' }],
    ['an empty zone ID', { ...real, zoneId: '' }],
    ['the word the CLI prints for no value', { ...real, zoneId: 'None' }],
  ])('refuses %s', (_name, ids) => {
    expect(() => maskIds('text', ids)).toThrow();
  });

  it.each([
    ['the account ID', `a${real.accountId}b`],
    ['the hosted zone ID', `zone/${real.zoneId.toLowerCase()}`],
    ['a 12-digit number that could be an account ID', 'arn:aws:sns:us-west-2:999988887777:topic'],
    ['a 12-digit number that could be an account ID', 'bucket-999988887777-us-west-2'],
  ])('finds %s left in %s', (description, text) => {
    expect(findUnmaskedIds(text, real)).toEqual([description]);
  });

  it('accepts the fake account and 12 digits inside an asset hash', () => {
    const hash = '123456789012a3f9c0de4b5a6978123456789012';
    expect(findUnmaskedIds(`arn:aws:s3:::assets-111111111111/${hash}.zip "S3Key": "${hash}"`, real)).toEqual([]);
  });

  it('fails, naming no number, when another account ID is in the template', () => {
    const mask = () =>
      maskLiveTemplate(getTemplate({ A: { Arn: 'arn:aws:iam::999988887777:root' } }), zones, real.accountId);
    expect(mask).toThrow('the masked template still holds a 12-digit number that could be an account ID');
    expect(mask).not.toThrow('999988887777');
  });

  it('takes the public zone with the exact name', () => {
    const list = JSON.stringify({
      HostedZones: [
        { Id: '/hostedzone/ZPRIVATE', Name: 'gnlfamily.com.', Config: { PrivateZone: true } },
        { Id: '/hostedzone/ZPUBLIC', Name: 'gnlfamily.com.', Config: { PrivateZone: false } },
        { Id: '/hostedzone/ZOTHER', Name: 'other.com.', Config: { PrivateZone: false } },
      ],
    });
    expect(zoneIdOf(list)).toBe('ZPUBLIC');
  });

  it('fails when there is no such zone', () => {
    expect(() => zoneIdOf('{"HostedZones":[]}')).toThrow('found 0');
  });

  it('reads a JSON template that arrives as a string', () => {
    const response = JSON.stringify({ TemplateBody: '{"Resources":{}}' });
    expect(JSON.parse(templateText(response))).toEqual({ Resources: {} });
  });

  it('refuses a YAML template without quoting it', () => {
    const response = JSON.stringify({ TemplateBody: `Resources:\n  Zone: ${real.zoneId}` });
    expect(() => templateText(response)).toThrow(/^the live template is not JSON$/);
  });

  const runScript = (name: string, resources: object) => {
    const responses = mkdtempSync(path.join(directory, `${name}-`));
    writeFileSync(path.join(responses, 'template.json'), getTemplate(resources));
    writeFileSync(path.join(responses, 'zones.json'), zones);
    writeFileSync(path.join(responses, 'account.txt'), `${real.accountId}\n`);
    const output = path.join(responses, 'masked.json');
    const script = path.join(__dirname, '..', 'diff', 'prepare-live-template.mts');
    const run = spawnSync(process.execPath, [script, responses, output], { encoding: 'utf8' });
    return { ...run, output };
  };

  it('writes the masked template from the script the workflow runs', () => {
    const run = runScript('clean', { A: { Arn: `arn:aws:iam::${real.accountId}:root`, Zone: real.zoneId } });
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(run.output, 'utf8')).Resources.A).toEqual({
      Arn: 'arn:aws:iam::111111111111:root',
      Zone: 'ZFAKE',
    });
  });

  it('exits with a failure, writing no file and printing no ID, when one could be left', () => {
    const run = runScript('leftover', { A: { Arn: 'arn:aws:iam::999988887777:root', Zone: real.zoneId } });
    expect(run.status).not.toBe(0);
    expect(existsSync(run.output)).toBe(false);
    for (const id of ['999988887777', real.accountId, real.zoneId]) expect(run.stdout + run.stderr).not.toContain(id);
  });
});

describe('Lambda version IDs', () => {
  const synth = (accountId: string, zoneId: string) => {
    const app = new cdk.App({
      context: {
        ...cdkJson.context,
        'aws:cdk:bundling-stacks': [],
        webDist: path.join(__dirname, '..', 'placeholder'),
        [`hosted-zone:account=${accountId}:domainName=${ZONE_NAME}:region=${REGION}`]: {
          Id: `/hostedzone/${zoneId}`,
          Name: `${ZONE_NAME}.`,
        },
      },
    });
    const stack = new GnlBooksStack(app, 'TestStack', { env: { account: accountId, region: REGION } });
    return JSON.stringify(Template.fromStack(stack).toJSON());
  };

  it('leaves no difference between the masked live stack and the same stack synthesized with fake IDs', () => {
    const live = maskIds(synth(real.accountId, real.zoneId), real);
    const fake = synth('111111111111', 'ZFAKE');
    expect(JSON.parse(live)).not.toEqual(JSON.parse(fake));
    expect(JSON.parse(alignVersionIds(live, fake))).toEqual(JSON.parse(fake));
  });

  const versioned = (hash: string, code: string) => {
    const versionId = `FnCurrentVersionAB${hash.repeat(32)}`;
    return JSON.stringify({
      Resources: {
        Fn: { Type: 'AWS::Lambda::Function', Properties: { Code: code } },
        [versionId]: { Type: 'AWS::Lambda::Version', Properties: { FunctionName: { Ref: 'Fn' } } },
        Trigger: { Type: 'Custom::Trigger', Properties: { HandlerArn: { Ref: versionId } } },
      },
    });
  };

  it('follows the rename where the version is referred to', () => {
    expect(alignVersionIds(versioned('a', 'same'), versioned('b', 'same'))).toBe(versioned('b', 'same'));
  });

  it('keeps the live ID when the function changed, so the new version shows', () => {
    expect(alignVersionIds(versioned('a', 'old'), versioned('b', 'new'))).toBe(versioned('a', 'old'));
  });
});

describe('the summary', () => {
  const summaryOf = (...lines: string[]) => buildSummary(['Stack GnlBooksStack', 'Resources', ...lines].join('\n'));
  const above = (summary: string) => summary.split('## cdk diff')[0]!;

  // The real CLI, so a change in how it words a removal fails here.
  const cdkDiff = () => {
    const assembly = (name: string, build: (stack: cdk.Stack) => void) => {
      const app = new cdk.App({ outdir: path.join(directory, name), analyticsReporting: false });
      build(new cdk.Stack(app, 'S'));
      app.synth();
      return path.join(directory, name);
    };
    const live = assembly('live', (stack) => {
      new sqs.CfnQueue(stack, 'Gone');
      new sqs.CfnQueue(stack, 'Kept').applyRemovalPolicy(cdk.RemovalPolicy.RETAIN);
      new sns.CfnTopic(stack, 'Renamed', { topicName: 'old' });
    });
    const next = assembly('next', (stack) => {
      new sns.CfnTopic(stack, 'Renamed', { topicName: 'new' });
    });
    const cli = path.join(path.dirname(require.resolve('aws-cdk/package.json')), 'bin', 'cdk');
    // The diff must work without AWS.
    const run = spawnSync(
      process.execPath,
      [
        cli,
        'diff',
        '--app',
        next,
        '--method',
        'template',
        '--template',
        path.join(live, 'S.template.json'),
        '--no-color',
        '--no-notices',
      ],
      {
        cwd: directory,
        env: {
          PATH: process.env.PATH,
          HOME: directory,
          AWS_EC2_METADATA_DISABLED: 'true',
          CDK_DISABLE_CLI_TELEMETRY: '1',
        },
        encoding: 'utf8',
      },
    );
    expect(run.status).toBe(0);
    // The diff is on stderr outside CI and on stdout in it.
    return run.stdout + run.stderr;
  };

  it('puts what cdk diff removes, orphans and replaces above the diff', () => {
    const top = above(buildSummary(cdkDiff()));
    expect(top).toContain('## REMOVED OR REPLACED');
    expect(top).toMatch(/\[-\] AWS::SQS::Queue Gone destroy/);
    expect(top).toMatch(/\[-\] AWS::SQS::Queue Kept orphan/);
    expect(top).toMatch(/\[~\] AWS::SNS::Topic S\/Renamed Renamed replace/);
  });

  it('counts "may be replaced" as a replacement', () => {
    expect(above(summaryOf('[~] AWS::IAM::Role Api ApiRole may be replaced'))).toContain('## REMOVED OR REPLACED');
  });

  it('says that a removed Lambda version is expected', () => {
    const summary = summaryOf('[-] AWS::Lambda::Version MigrationRunner/CurrentVersion Version1 destroy');
    expect(above(summary)).toContain('is expected when the migration runner changes');
  });

  it('says so when nothing is removed or replaced', () => {
    const summary = summaryOf('[+] AWS::SQS::Queue New New', '[~] AWS::IAM::Role Api ApiRole');
    expect(above(summary)).toContain('No resource is removed or replaced');
    expect(above(summary)).not.toContain('AWS::');
  });

  it.each(['AWS::DSQL::Cluster', 'AWS::Cognito::UserPool', 'AWS::Backup::BackupVault'])(
    'puts any change to %s at the top',
    (type) => {
      expect(above(summaryOf(`[~] ${type} Name LogicalId`))).toContain(`[~] ${type} Name LogicalId`);
    },
  );

  it('shortens asset hashes', () => {
    const hash = 'ab12cd34'.repeat(8);
    expect(summaryOf(`     └─ [+] ${hash}.zip`)).toContain('[+] ab12cd34….zip');
  });

  it('stays under the size GitHub accepts however long the diff is', () => {
    const summary = summaryOf(...Array<string>(20_000).fill('[-] AWS::SQS::Queue ├─└─ destroy'));
    expect(Buffer.byteLength(summary)).toBeLessThan(1024 * 1024);
    expect(summary).toContain('(diff cut');
  });

  it('keeps backticks in the diff from ending the code block', () => {
    expect(summaryOf('[+] ```` <b>')).toContain('`````\nStack GnlBooksStack');
  });
});

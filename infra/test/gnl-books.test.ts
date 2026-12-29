import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import cdkJson from '../cdk.json';
import { HOUR_FULL_MESSAGE } from '../lambda/preSignUp';
import { FAILED_LOG_LINE, HOUR_FULL_LOG_LINE } from '../lambda/preSignUpLogLines';
import { GnlBooksStack } from '../lib/gnl-books-stack';
import { signInBrandingSettings } from '../lib/sign-in-branding';
import { readSignInSettings } from '../../packages/web/src/config.ts';

// The hosted-zone lookup needs a concrete environment. This account is a fake
// placeholder: with no cached context CDK substitutes a dummy zone, so nothing
// here touches AWS.
// An empty list tells CDK not to run esbuild for the migration runner, which
// would be slow and isn't what these tests are about.
// `webDist` points the site deployment at the placeholder page, so these tests need no web build.
// The feature flags in `cdk.json` change the template, so the tests use the ones a deploy does.
const app = new cdk.App({
  context: { ...cdkJson.context, 'aws:cdk:bundling-stacks': [], webDist: path.join(__dirname, '..', 'placeholder') },
});
const stack = new GnlBooksStack(app, 'TestStack', {
  env: { account: '111111111111', region: 'us-west-2' },
});
const template = Template.fromStack(stack);

type Statement = { Effect: string; Action: string | string[]; Resource: unknown };

// Not a template matcher: CDK merges statements, and an action can be a wildcard.
const grantsOf = (action: string) => {
  const covers = (pattern: string) => new RegExp(`^${pattern.replaceAll('*', '.*')}$`, 'i').test(action);
  return Object.values(template.findResources('AWS::IAM::Policy')).flatMap((policy) =>
    (policy.Properties.PolicyDocument.Statement as Statement[])
      .filter((statement) => statement.Effect === 'Allow' && [statement.Action].flat().some(covers))
      .map((statement) => ({ roles: policy.Properties.Roles as { Ref: string }[], resource: statement.Resource })),
  );
};
const rolesGranted = (action: string) => [...new Set(grantsOf(action).flatMap((grant) => grant.roles.map((role) => role.Ref)))];

describe('logs', () => {
  const logGroupId = (logGroupName: string) => {
    const [id] = Object.keys(template.findResources('AWS::Logs::LogGroup', { Properties: { LogGroupName: logGroupName } }));
    return id!;
  };
  const functionStartingWith = (prefix: string) => {
    const [, resource] = Object.entries(template.findResources('AWS::Lambda::Function')).find(([id]) => id.startsWith(prefix))!;
    return resource.Properties;
  };
  const accessLogSettings = () => {
    const [stage] = Object.values(template.findResources('AWS::ApiGatewayV2::Stage'));
    return stage!.Properties.AccessLogSettings;
  };

  it('has these log groups and no others, each kept for 90 days and deleted with the stack', () => {
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup'));
    expect(groups.map((group) => group.Properties.LogGroupName).sort()).toEqual([
      '/gnl-books/api',
      '/gnl-books/migrations',
      '/gnl-books/pre-sign-up',
      '/gnl-books/requests',
      '/gnl-books/site-deployment',
    ]);
    for (const group of groups) {
      expect(group).toMatchObject({
        Properties: { RetentionInDays: 90 },
        DeletionPolicy: 'Delete',
        UpdateReplacePolicy: 'Delete',
      });
    }
  });

  it.each([
    ['GraphqlFunction', '/gnl-books/api'],
    ['MigrationRunner', '/gnl-books/migrations'],
    ['PreSignUpFunction', '/gnl-books/pre-sign-up'],
    ['CustomCDKBucketDeployment', '/gnl-books/site-deployment'],
  ])('sends the logs of %s to %s', (functionId, logGroupName) => {
    expect(functionStartingWith(functionId).LoggingConfig).toEqual({ LogGroup: { Ref: logGroupId(logGroupName) } });
  });

  // The functions write to their groups through this policy, so no grant is added.
  it.each(['GraphqlFunction', 'MigrationRunner', 'PreSignUpFunction', 'CustomCDKBucketDeployment'])('lets %s write logs', (functionId) => {
    const roleId = functionStartingWith(functionId).Role['Fn::GetAtt'][0];
    const role = template.findResources('AWS::IAM::Role')[roleId];
    expect(JSON.stringify(role!.Properties.ManagedPolicyArns)).toContain('AWSLambdaBasicExecutionRole');
  });

  it('writes the API access log to /gnl-books/requests', () => {
    expect(accessLogSettings().DestinationArn).toEqual({ 'Fn::GetAtt': [logGroupId('/gnl-books/requests'), 'Arn'] });
  });

  // An exact list, so no address, user agent, header, token or body can be added unnoticed.
  it('logs these fields of each request as JSON, and nothing else', () => {
    expect(JSON.parse(accessLogSettings().Format)).toEqual({
      requestId: '$context.requestId',
      requestTime: '$context.requestTime',
      method: '$context.httpMethod',
      path: '$context.path',
      status: '$context.status',
      responseLatencyMs: '$context.responseLatency',
      responseBytes: '$context.responseLength',
      errorMessage: '$context.error.message',
    });
  });
});

describe('alerts', () => {
  const idOf = (type: string, prefix = '') => Object.keys(template.findResources(type)).find((id) => id.startsWith(prefix))!;
  const topic = () => ({ Ref: idOf('AWS::SNS::Topic') });
  const alarmNamed = (name: string) => {
    const [alarm] = Object.values(template.findResources('AWS::CloudWatch::Alarm', { Properties: { AlarmName: name } }));
    return alarm!.Properties;
  };
  const api = () => [{ Name: 'ApiId', Value: { Ref: idOf('AWS::ApiGatewayV2::Api') } }];
  const functionNamed = (prefix: string) => [
    { Name: 'FunctionName', Value: { Ref: idOf('AWS::Lambda::Function', prefix) } },
  ];

  const alarmNames = [
    'gnl-books API errors logged',
    'gnl-books API crashed or timed out',
    'gnl-books API unreachable',
    'gnl-books API throttled',
    'gnl-books many refused requests',
    'gnl-books API slow',
    'gnl-books migration failed',
    'gnl-books sign-up failing',
    'gnl-books sign-up cap reached',
  ];

  it('has one topic and these alarms, and no others', () => {
    template.resourceCountIs('AWS::SNS::Topic', 1);
    const names = Object.values(template.findResources('AWS::CloudWatch::Alarm')).map((r) => r.Properties.AlarmName);
    expect(names.sort()).toEqual([...alarmNames].sort());
  });

  it.each(alarmNames)('emails when "%s" starts and ends, and never for lack of data', (name) => {
    expect(alarmNamed(name)).toMatchObject({
      AlarmActions: [topic()],
      OKActions: [topic()],
      TreatMissingData: 'notBreaching',
    });
  });

  it.each(alarmNames)('says in "%s" where to look', (name) => {
    expect(alarmNamed(name).AlarmDescription).toMatch(/Look /);
  });

  it.each([
    ['gnl-books API crashed or timed out', 'AWS/Lambda', 'Errors', () => functionNamed('GraphqlFunction'), 3, 900],
    ['gnl-books API unreachable', 'AWS/ApiGateway', '5xx', api, 5, 900],
    ['gnl-books API throttled', 'AWS/Lambda', 'Throttles', () => functionNamed('GraphqlFunction'), 1, 300],
    ['gnl-books many refused requests', 'AWS/ApiGateway', '4xx', api, 100, 300],
    ['gnl-books migration failed', 'AWS/Lambda', 'Errors', () => functionNamed('MigrationRunner'), 1, 300],
  ])('fires "%s" on %s %s at its limit', (name, Namespace, MetricName, dimensions, Threshold, Period) => {
    expect(alarmNamed(name)).toMatchObject({
      Namespace,
      MetricName,
      Dimensions: dimensions(),
      Statistic: 'Sum',
      Threshold,
      Period,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
    });
  });

  const filterFor = (metricName: string) =>
    Object.values(template.findResources('AWS::Logs::MetricFilter')).find(
      (filter) => filter.Properties.MetricTransformations[0].MetricName === metricName,
    )!;

  it('has these metric filters and no others', () => {
    const names = Object.values(template.findResources('AWS::Logs::MetricFilter')).map(
      (filter) => filter.Properties.MetricTransformations[0].MetricName,
    );
    expect(names.sort()).toEqual(['ApiErrorLines', 'SignUpCapLines', 'SignUpFailureLines']);
  });

  it('counts the plain and the JSON error lines of the API, publishing nothing for other lines', () => {
    const filter = filterFor('ApiErrorLines');
    expect(filter!.Properties.LogGroupName).toEqual({ Ref: expect.stringContaining('ApiLogGroup') });
    expect(filter!.Properties.FilterPattern).toBe('?"ERROR" ?"\\"level\\":\\"error\\""');
    // With no DefaultValue, a quiet period is missing data rather than a zero.
    expect(filter!.Properties.MetricTransformations).toEqual([
      { MetricNamespace: 'GnlBooks', MetricName: 'ApiErrorLines', MetricValue: '1' },
    ]);
  });

  it('fires on 5 logged errors in 15 minutes', () => {
    expect(alarmNamed('gnl-books API errors logged')).toMatchObject({
      Namespace: 'GnlBooks',
      MetricName: 'ApiErrorLines',
      Statistic: 'Sum',
      Threshold: 5,
      Period: 900,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
    });
  });

  it('fires when p90 latency is over 8 seconds for two 15-minute periods of at least 10 calls', () => {
    const alarm = alarmNamed('gnl-books API slow');
    expect(alarm).toMatchObject({
      Threshold: 8000,
      EvaluationPeriods: 2,
      ComparisonOperator: 'GreaterThanThreshold',
    });
    const [expression, ...inputs] = alarm.Metrics;
    expect(expression.Expression).toBe('IF(calls >= 10, latency, 0)');
    expect(inputs.map(({ Id, MetricStat }: any) => ({ Id, ...MetricStat }))).toEqual([
      { Id: 'calls', Metric: { Namespace: 'AWS/ApiGateway', MetricName: 'Count', Dimensions: api() }, Period: 900, Stat: 'Sum' },
      { Id: 'latency', Metric: { Namespace: 'AWS/ApiGateway', MetricName: 'Latency', Dimensions: api() }, Period: 900, Stat: 'p90' },
    ]);
  });

  it.each([
    ['gnl-books sign-up failing', 'SignUpFailureLines'],
    ['gnl-books sign-up cap reached', 'SignUpCapLines'],
  ])('fires "%s" at the first line', (name, metricName) => {
    expect(filterFor(metricName).Properties.LogGroupName).toEqual({ Ref: expect.stringContaining('PreSignUpLogGroup') });
    expect(alarmNamed(name)).toMatchObject({
      Namespace: 'GnlBooks',
      MetricName: metricName,
      Statistic: 'Sum',
      Threshold: 1,
      Period: 300,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
    });
  });

  // Reads a pattern as "the line holds one of the quoted phrases", which is all these two use.
  const matches = (metricName: string, line: string) =>
    [...filterFor(metricName).Properties.FilterPattern.matchAll(/"([^"]*)"/g)].some(([, phrase]) => line.includes(phrase));
  // What Lambda logs for anything the handler throws.
  const thrown = (message: string) =>
    `ERROR\tInvoke Error\t{"errorType":"Error","errorMessage":"${message}","stack":["    at Runtime.handler (/var/task/index.js:1:1)"]}`;

  it.each([`WARN\t${HOUR_FULL_LOG_LINE}`, thrown(HOUR_FULL_MESSAGE)])('does not count %j as a failure', (line) => {
    expect(matches('SignUpFailureLines', line)).toBe(false);
  });

  it.each([
    `ERROR\t${FAILED_LOG_LINE} Error: connection refused`,
    'Task timed out after 4.00 seconds',
    'REPORT RequestId: 1\tDuration: 4000.00 ms\tStatus: timeout',
    'RequestId: 1 Error: Runtime exited with error: signal: killed\nRuntime.ExitError',
    'REPORT RequestId: 1\tDuration: 30.00 ms\tStatus: error\tError Type: Runtime.ExitError',
    'INIT_REPORT Init Duration: 10000.00 ms\tPhase: init\tStatus: timeout',
    'ERROR\tUncaught Exception \t{"errorType":"Runtime.ImportModuleError"}',
    'ERROR\tUnhandled Promise Rejection \t{"errorType":"Runtime.UnhandledPromiseRejection"}',
  ])('counts %j as a failure, and not as a full hour', (line) => {
    expect(matches('SignUpFailureLines', line)).toBe(true);
    expect(matches('SignUpCapLines', line)).toBe(false);
  });

  it('counts a full hour once, by its own line', () => {
    expect(matches('SignUpCapLines', `WARN\t${HOUR_FULL_LOG_LINE}`)).toBe(true);
    expect(matches('SignUpCapLines', thrown(HOUR_FULL_MESSAGE))).toBe(false);
  });

  it('emails when a backup job fails or expires', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['aws.backup'],
        'detail-type': ['Backup Job State Change'],
        detail: { state: ['FAILED', 'EXPIRED'] },
      },
      Targets: [Match.objectLike({ Arn: topic() })],
    });
  });

  it('lets CloudWatch and EventBridge publish to the topic, and nothing else', () => {
    template.resourceCountIs('AWS::SNS::TopicPolicy', 1);
    const [policy] = Object.values(template.findResources('AWS::SNS::TopicPolicy'));
    expect(policy!.Properties.Topics).toEqual([topic()]);
    // EventBridge cannot publish through a statement that has a condition.
    expect(policy!.Properties.PolicyDocument.Statement).toEqual([
      {
        Sid: expect.any(String),
        Effect: 'Allow',
        Principal: { Service: 'cloudwatch.amazonaws.com' },
        Action: 'sns:Publish',
        Resource: topic(),
        Condition: { StringEquals: { 'aws:SourceAccount': '111111111111' } },
      },
      {
        Sid: expect.any(String),
        Effect: 'Allow',
        Principal: { Service: 'events.amazonaws.com' },
        Action: 'sns:Publish',
        Resource: topic(),
      },
    ]);
  });

  it('puts no subscription or email address in the template', () => {
    template.resourceCountIs('AWS::SNS::Subscription', 0);
    expect(Object.values(template.findResources('AWS::SNS::Topic'))[0]!.Properties.Subscription).toBeUndefined();
    expect(JSON.stringify(template.toJSON())).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
  });
});

describe('database', () => {
  it('creates exactly one DSQL cluster', () => {
    template.resourceCountIs('AWS::DSQL::Cluster', 1);
  });

  it('retains the cluster if the stack or resource is removed or replaced', () => {
    template.hasResource('AWS::DSQL::Cluster', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
  });

  // The alpha omits this property unless it is passed explicitly, so assert it
  // rather than trusting the default.
  it('enables deletion protection', () => {
    template.hasResourceProperties('AWS::DSQL::Cluster', {
      DeletionProtectionEnabled: true,
    });
  });

  it('names the cluster', () => {
    template.hasResourceProperties('AWS::DSQL::Cluster', {
      Tags: [{ Key: 'Name', Value: 'gnl-books' }],
    });
  });

  it('fails a wrong assertion, so the matchers really run', () => {
    expect(() => template.resourceCountIs('AWS::DSQL::Cluster', 2)).toThrow();
  });
});

describe('backups', () => {
  it('backs up daily at 09:00 UTC into the vault and keeps each copy for 35 days', () => {
    const [vaultId] = Object.keys(template.findResources('AWS::Backup::BackupVault'));
    template.resourceCountIs('AWS::Backup::BackupPlan', 1);
    template.hasResourceProperties('AWS::Backup::BackupPlan', {
      BackupPlan: Match.objectLike({
        BackupPlanRule: [
          Match.objectLike({
            ScheduleExpression: 'cron(0 9 * * ? *)',
            Lifecycle: { DeleteAfterDays: 35 },
            TargetBackupVault: { 'Fn::GetAtt': [vaultId, 'BackupVaultName'] },
          }),
        ],
      }),
    });
  });

  it('selects the cluster by its ARN, not by tag', () => {
    const [clusterId] = Object.keys(template.findResources('AWS::DSQL::Cluster'));
    template.resourceCountIs('AWS::Backup::BackupSelection', 1);
    template.hasResourceProperties('AWS::Backup::BackupSelection', {
      BackupSelection: Match.objectLike({
        Resources: [{ 'Fn::GetAtt': [clusterId, 'ResourceArn'] }],
        ListOfTags: Match.absent(),
      }),
    });
  });

  it('keeps the vault and its copies if the stack is torn down', () => {
    template.hasResource('AWS::Backup::BackupVault', {
      DeletionPolicy: 'RetainExceptOnCreate',
      UpdateReplacePolicy: 'Retain',
    });
  });

  it('gives AWS Backup a role that can back up but not restore', () => {
    const [selection] = Object.values(template.findResources('AWS::Backup::BackupSelection'));
    const [roleId] = selection!.Properties.BackupSelection.IamRoleArn['Fn::GetAtt'];
    const role = template.findResources('AWS::IAM::Role')[roleId];
    expect(JSON.stringify(role!.Properties.ManagedPolicyArns)).toContain('AWSBackupServiceRolePolicyForBackup');
    expect(role!.Properties.ManagedPolicyArns).toHaveLength(1);
    expect(role!.Properties.Policies).toBeUndefined();
    const attached = Object.values(template.findResources('AWS::IAM::Policy')).filter((policy) =>
      JSON.stringify(policy.Properties.Roles).includes(roleId),
    );
    expect(attached).toEqual([]);
  });
});

describe('migrations', () => {
  it('runs a Node 24 function pointed at the cluster', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Environment: {
        Variables: Match.objectLike({ DSQL_ENDPOINT: Match.anyValue() }),
      },
    });
  });

  // DDL, role creation and IAM mapping run as the admin role. This pins the
  // list so no other function can pick the admin connect action up unnoticed.
  it('lets only the runner connect as admin', () => {
    expect(rolesGranted('dsql:DbConnectAdmin')).toEqual([expect.stringContaining('MigrationRunner')]);
  });

  it('lets the API and the sign-up function connect only as limited roles, never as admin', () => {
    expect(rolesGranted('dsql:DbConnect').sort()).toEqual([
      expect.stringContaining('GraphqlFunction'),
      expect.stringContaining('PreSignUpFunction'),
    ]);
  });

  it('tells the API which database role to use, and the runner which role to create', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ DSQL_USER: 'gnl_books_app' }) },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ DSQL_APP_USER: 'gnl_books_app' }) },
    });
  });

  it("maps the API's IAM role to the database role, and only after that role exists", () => {
    const functions = template.findResources('AWS::Lambda::Function');
    const [apiId] = Object.entries(functions).find(([id]) => id.startsWith('GraphqlFunction')) ?? [];
    const [, runner] = Object.entries(functions).find(([id]) => id.startsWith('MigrationRunner')) ?? [];
    const apiRole = functions[apiId!].Properties.Role['Fn::GetAtt'][0];
    expect(runner!.Properties.Environment.Variables.DSQL_APP_ROLE_ARN).toEqual({
      'Fn::GetAtt': [apiRole, 'Arn'],
    });
    template.hasResource('Custom::Trigger', {
      DependsOn: Match.arrayWith([Match.stringLikeRegexp('GraphqlFunction')]),
    });
  });

  it("maps the sign-up function's IAM role to its database role, and only after that role exists", () => {
    const functions = template.findResources('AWS::Lambda::Function');
    const [signUpId] = Object.keys(functions).filter((id) => id.startsWith('PreSignUpFunction'));
    const [, runner] = Object.entries(functions).find(([id]) => id.startsWith('MigrationRunner'))!;
    const signUpRole = functions[signUpId!]!.Properties.Role['Fn::GetAtt'][0];

    expect(runner.Properties.Environment.Variables).toMatchObject({
      DSQL_SIGN_UP_USER: 'gnl_books_sign_up',
      DSQL_SIGN_UP_ROLE_ARN: { 'Fn::GetAtt': [signUpRole, 'Arn'] },
    });
    template.hasResource('Custom::Trigger', {
      DependsOn: Match.arrayWith([Match.stringLikeRegexp('PreSignUpFunction')]),
    });
  });

  it('invokes the runner on deploy, and again whenever its code changes', () => {
    template.resourceCountIs('Custom::Trigger', 1);
    template.hasResourceProperties('Custom::Trigger', {
      HandlerArn: Match.anyValue(),
    });
  });

  it('runs the trigger only after the cluster exists', () => {
    template.hasResource('Custom::Trigger', {
      DependsOn: Match.arrayWith([Match.stringLikeRegexp('Cluster')]),
    });
  });
});

describe('web', () => {
  it('keeps the site bucket private and TLS-only', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('reads the bucket through origin access control, not a public origin', () => {
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 's3',
        SigningBehavior: 'always',
      }),
    });
  });

  it('serves books.gnlfamily.com over HTTPS only', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Aliases: ['books.gnlfamily.com'],
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        // sni-only, not a dedicated IP, which CloudFront bills at about $600 a month.
        ViewerCertificate: Match.objectLike({ MinimumProtocolVersion: 'TLSv1.2_2021', SslSupportMethod: 'sni-only' }),
      }),
    });
  });

  it('uses the shared gnlfamily.com certificate from aws-foundation instead of creating one', () => {
    // A DnsValidatedCertificate is a custom resource that calls ACM in us-east-1.
    template.resourcePropertiesCountIs('AWS::CloudFormation::CustomResource', { Region: 'us-east-1' }, 0);
    template.resourceCountIs('AWS::CertificateManager::Certificate', 0);

    const parameters = template.findParameters('*', {
      Type: 'AWS::SSM::Parameter::Value<String>',
      Default: '/foundation/certificate/gnlfamily-wildcard',
    });
    expect(Object.keys(parameters)).toHaveLength(1);
    const [certificateParameter] = Object.keys(parameters);
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        ViewerCertificate: Match.objectLike({ AcmCertificateArn: { Ref: certificateParameter } }),
      }),
    });
  });

  it('rewrites client-side routes per behavior, not with distribution-wide error responses', () => {
    template.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionCode: Match.stringLikeRegexp('/index\\.html'),
    });
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: [Match.objectLike({ EventType: 'viewer-request' })],
        }),
        CustomErrorResponses: Match.absent(),
      }),
    });
  });

  it('points both A and AAAA records at the distribution', () => {
    for (const Type of ['A', 'AAAA']) {
      template.hasResourceProperties('AWS::Route53::RecordSet', {
        Name: 'books.gnlfamily.com.',
        Type,
      });
    }
  });

  it('deploys the site and invalidates the cache', () => {
    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      DistributionPaths: ['/*'],
    });
  });
});

describe('web hosting', () => {
  const deployments = () => Object.entries(template.findResources('Custom::CDKBucketDeployment'));
  const deployment = (wanted: (properties: Record<string, any>) => boolean) => {
    const [id, resource] = deployments().find(([, r]) => wanted(r.Properties))!;
    return { id, dependsOn: resource.DependsOn, properties: resource.Properties };
  };
  const assetsDeployment = () => deployment((properties) => properties.Include);
  const siteDeployment = () => deployment((properties) => properties.Exclude?.includes('assets/*'));
  const settingsDeployment = () => deployment((properties) => !properties.Include && !properties.Exclude);

  it('publishes the site in three deployments: the hashed files, the sign-in settings and the rest', () => {
    template.resourceCountIs('Custom::CDKBucketDeployment', 3);
    expect(assetsDeployment().properties).toMatchObject({ Exclude: ['*'], Include: ['assets/*'] });
    expect(siteDeployment().properties).toMatchObject({ Exclude: ['assets/*', 'config.json'] });
  });

  it('keeps the hashed files for a year, because their names change when they do', () => {
    expect(assetsDeployment().properties.SystemMetadata['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('makes the browser check index.html every time', () => {
    expect(siteDeployment().properties.SystemMetadata['cache-control']).toBe('no-cache');
  });

  // Excluded files are also skipped when pruning. Without the exclude, the site deployment would delete
  // the hashed files the other deployment just uploaded; without `Prune: false` there, the assets
  // deployment would delete every file that is not under assets/, index.html included.
  it('never deletes the hashed files, and does not prune in the assets deployment at all', () => {
    expect(assetsDeployment().properties.Prune).toBe(false);
    expect(siteDeployment().properties.Exclude).toContain('assets/*');
    expect(siteDeployment().properties.Prune).not.toBe(false);
  });

  it('invalidates the cache only after the hashed files are there, so no page names a missing file', () => {
    expect(siteDeployment().dependsOn).toContain(assetsDeployment().id);
    // The hashed files have new names, so nothing cached needs clearing.
    expect(assetsDeployment().properties.DistributionPaths).toBeUndefined();
    expect(siteDeployment().properties.DistributionPaths).toEqual(['/*']);
  });

  describe('sign-in settings', () => {
    const logicalId = (type: string) => Object.keys(template.findResources(type))[0]!;

    // The file as the deploy writes it, with each value CloudFormation fills in shown as the reference it comes from.
    const publishedSettings = (): unknown => {
      const { SourceObjectKeys, SourceMarkers } = settingsDeployment().properties;
      const asset = `asset.${path.basename(SourceObjectKeys[0], '.zip')}`;
      let file = readFileSync(path.join(app.synth().directory, asset, 'config.json'), 'utf8');
      // Each value is a Fn::Join that puts the quotes around a Ref.
      for (const [marker, value] of Object.entries<{ 'Fn::Join': [string, (string | { Ref: string })[]] }>(SourceMarkers[0])) {
        const [separator, parts] = value['Fn::Join'];
        file = file.replace(marker, parts.map((part) => (typeof part === 'string' ? part : `Ref ${part.Ref}`)).join(separator));
      }
      return JSON.parse(file);
    };

    it('publishes every value the web app reads, from the stack’s own resources', () => {
      expect(readSignInSettings(publishedSettings())).toEqual({
        region: 'us-west-2',
        userPoolId: `Ref ${logicalId('AWS::Cognito::UserPool')}`,
        clientId: `Ref ${logicalId('AWS::Cognito::UserPoolClient')}`,
        signInUrl: 'https://books-auth.gnlfamily.com',
      });
      template.hasResourceProperties('AWS::Cognito::UserPoolDomain', { Domain: 'books-auth.gnlfamily.com' });
    });

    it('is never cached, and clears the copy CloudFront holds', () => {
      expect(settingsDeployment().properties).toMatchObject({
        SystemMetadata: { 'cache-control': 'no-cache' },
        DistributionPaths: ['/config.json'],
      });
    });

    it('deletes nothing, and is left alone when the site is cleared', () => {
      expect(settingsDeployment().properties.Prune).toBe(false);
      expect(siteDeployment().properties.Exclude).toContain('config.json');
    });

    it('is there before the index.html that reads it', () => {
      expect(siteDeployment().dependsOn).toContain(settingsDeployment().id);
    });
  });

  describe('security headers', () => {
    const headers = () => {
      const [policy] = Object.values(template.findResources('AWS::CloudFront::ResponseHeadersPolicy'));
      return policy!.Properties.ResponseHeadersPolicyConfig;
    };
    const csp = () => {
      const directives = new Map<string, string[]>();
      for (const part of headers().SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy.split('; ')) {
        const [name, ...values] = part.split(' ');
        directives.set(name!, values);
      }
      return directives;
    };

    it('applies to the site and not to the API', () => {
      template.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 1);
      template.hasResourceProperties('AWS::CloudFront::Distribution', {
        DistributionConfig: Match.objectLike({
          DefaultCacheBehavior: Match.objectLike({ ResponseHeadersPolicyId: Match.anyValue() }),
        }),
      });
      const [distribution] = Object.values(template.findResources('AWS::CloudFront::Distribution'));
      for (const behavior of distribution!.Properties.DistributionConfig.CacheBehaviors) {
        expect(behavior.ResponseHeadersPolicyId).toBeUndefined();
      }
    });

    it('lets only the site’s own scripts run: no inline scripts, no eval, nothing from other hosts', () => {
      expect(csp().get('script-src')).toEqual(["'self'"]);
      expect(csp().get('default-src')).toEqual(["'self'"]);
      expect(csp().get('object-src')).toEqual(["'none'"]);
    });

    it('allows no wildcard anywhere', () => {
      expect(headers().SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy).not.toMatch(/(^|\s)\*(\s|;|$)/);
    });

    it('lets the page call the API, Cognito and both sign-in addresses, and nothing else', () => {
      expect(csp().get('connect-src')).toEqual([
        "'self'",
        'https://cognito-idp.us-west-2.amazonaws.com',
        'https://gnl-books.auth.us-west-2.amazoncognito.com',
        'https://books-auth.gnlfamily.com',
      ]);
    });

    it('lets book covers load from Hardcover', () => {
      expect(csp().get('img-src')).toEqual(["'self'", 'https://assets.hardcover.app', 'data:']);
    });

    it('allows inline style attributes (a reader’s colour) but no inline style elements', () => {
      expect(csp().get('style-src')).toEqual(["'self'"]);
      expect(csp().get('style-src-attr')).toEqual(["'unsafe-inline'"]);
    });

    it('stops the page being framed, and restricts forms and the base address', () => {
      expect(csp().get('frame-ancestors')).toEqual(["'none'"]);
      expect(csp().get('form-action')).toEqual(["'self'"]);
      expect(csp().get('base-uri')).toEqual(["'self'"]);
      expect(headers().SecurityHeadersConfig.FrameOptions).toEqual({ FrameOption: 'DENY', Override: true });
    });

    it('sends the other standard headers, replacing any the origin sets', () => {
      const config = headers().SecurityHeadersConfig;
      expect(config.ContentTypeOptions).toEqual({ Override: true });
      expect(config.ReferrerPolicy).toEqual({ ReferrerPolicy: 'strict-origin-when-cross-origin', Override: true });
      expect(config.StrictTransportSecurity).toMatchObject({ AccessControlMaxAgeSec: 365 * 24 * 60 * 60, Override: true });
      expect(config.ContentSecurityPolicy.Override).toBe(true);
    });

    it('does not make other gnlfamily.com sites HTTPS-only', () => {
      expect(headers().SecurityHeadersConfig.StrictTransportSecurity.IncludeSubdomains).not.toBe(true);
    });

    it('turns off the camera, microphone, location and payments', () => {
      const [header] = headers().CustomHeadersConfig.Items;
      expect(header).toMatchObject({ Header: 'Permissions-Policy', Override: true });
      expect(header.Value).toBe('camera=(), microphone=(), geolocation=(), payment=()');
    });
  });
});

describe('auth', () => {
  it('creates one user pool that is retained and protected from deletion', () => {
    template.resourceCountIs('AWS::Cognito::UserPool', 1);
    template.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: { DeletionProtection: 'ACTIVE' },
    });
  });

  it('lets anyone sign up, and makes them verify their email before they can sign in', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
      AutoVerifiedAttributes: ['email'],
    });
  });

  it('lets the API read a user by sub, and only in this pool', () => {
    expect(rolesGranted('cognito-idp:AdminGetUser')).toEqual([expect.stringContaining('GraphqlFunction')]);
    expect(grantsOf('cognito-idp:AdminGetUser').map((grant) => grant.resource)).toEqual([
      { 'Fn::GetAtt': [expect.stringContaining('UserPool'), 'Arn'] },
    ]);
  });

  it('signs in by email', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      UsernameAttributes: ['email'],
    });
  });

  const domainsByName = () =>
    new Map(
      Object.entries(template.findResources('AWS::Cognito::UserPoolDomain')).map(([id, resource]) => [
        resource.Properties.Domain as string,
        { id, properties: resource.Properties },
      ]),
    );

  it('serves the classic page from a Cognito prefix domain, as before', () => {
    expect([...domainsByName().keys()].sort()).toEqual(['books-auth.gnlfamily.com', 'gnl-books']);
    expect(domainsByName().get('gnl-books')!.properties).toEqual({
      Domain: 'gnl-books',
      UserPoolId: { Ref: expect.stringContaining('UserPool') },
    });
  });

  it('serves managed login from books-auth, with the shared certificate', () => {
    const [certificateParameter] = Object.keys(
      template.findParameters('*', { Default: '/foundation/certificate/gnlfamily-wildcard' }),
    );
    expect(domainsByName().get('books-auth.gnlfamily.com')!.properties).toMatchObject({
      ManagedLoginVersion: 2,
      CustomDomainConfig: { CertificateArn: { Ref: certificateParameter } },
    });
  });

  it('points books-auth’s A and AAAA records at the distribution Cognito makes, with no custom resource', () => {
    const { id } = domainsByName().get('books-auth.gnlfamily.com')!;
    for (const Type of ['A', 'AAAA']) {
      template.hasResourceProperties('AWS::Route53::RecordSet', {
        Name: 'books-auth.gnlfamily.com.',
        Type,
        AliasTarget: Match.objectLike({ DNSName: { 'Fn::GetAtt': [id, 'CloudFrontDistribution'] } }),
      });
    }
    template.resourceCountIs('Custom::UserPoolCloudFrontDomainName', 0);
  });

  it('puts the pool on the Essentials plan', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', { UserPoolTier: 'ESSENTIALS' });
  });

  // A new logical id would make a new resource and leave the users behind.
  it('keeps the logical ids of the deployed pool, client and classic domain', () => {
    expect(Object.keys(template.findResources('AWS::Cognito::UserPool'))).toEqual(['UserPool6BA7E5F2']);
    expect(Object.keys(template.findResources('AWS::Cognito::UserPoolClient'))).toEqual(['UserPoolWebClient4C9370B0']);
    expect(domainsByName().get('gnl-books')!.id).toBe('UserPoolHostedUiDomainE021B0B6');
  });

  it('gives the SPA a public PKCE client with no secret and no implicit flow', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: 'web',
      GenerateSecret: false,
      AllowedOAuthFlows: ['code'],
      AllowedOAuthFlowsUserPoolClient: true,
      AllowedOAuthScopes: Match.arrayWith(['openid', 'email', 'profile']),
    });
  });

  it('only redirects back to the site and the local dev server', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      CallbackURLs: ['https://books.gnlfamily.com', 'http://localhost:5173'],
      LogoutURLs: ['https://books.gnlfamily.com', 'http://localhost:5173'],
    });
  });

  it('keeps refresh tokens long-lived but revocable', () => {
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      // CDK emits durations in minutes: 365 days.
      RefreshTokenValidity: 365 * 24 * 60,
      TokenValidityUnits: Match.objectLike({ RefreshToken: 'minutes' }),
      EnableTokenRevocation: true,
    });
  });
});

describe('email', () => {
  const identityId = () => Object.keys(template.findResources('AWS::SES::EmailIdentity'))[0]!;
  const recordSets = () => Object.values(template.findResources('AWS::Route53::RecordSet')).map((r) => r.Properties);
  const zoneId = () => recordSets().find((record) => record.Name === 'books.gnlfamily.com.')!.HostedZoneId;
  const recordNamed = (name: string) => recordSets().filter((record) => record.Name === name);

  it('makes one SES identity, for the site’s domain and not the zone’s', () => {
    template.resourceCountIs('AWS::SES::EmailIdentity', 1);
    template.hasResourceProperties('AWS::SES::EmailIdentity', { EmailIdentity: 'books.gnlfamily.com' });
  });

  it('puts the identity’s three DKIM records in the hosted zone', () => {
    for (const token of [1, 2, 3]) {
      template.hasResourceProperties('AWS::Route53::RecordSet', {
        HostedZoneId: zoneId(),
        Type: 'CNAME',
        Name: { 'Fn::GetAtt': [identityId(), `DkimDNSTokenName${token}`] },
        ResourceRecords: [{ 'Fn::GetAtt': [identityId(), `DkimDNSTokenValue${token}`] }],
      });
    }
  });

  it('sends from a MAIL FROM domain below the identity', () => {
    template.hasResourceProperties('AWS::SES::EmailIdentity', {
      MailFromAttributes: { MailFromDomain: 'mail.books.gnlfamily.com' },
    });
  });

  it('gives the MAIL FROM domain its MX and SPF records', () => {
    expect(recordNamed('mail.books.gnlfamily.com.')).toEqual([
      expect.objectContaining({ Type: 'MX', ResourceRecords: ['10 feedback-smtp.us-west-2.amazonses.com'] }),
      expect.objectContaining({ Type: 'TXT', ResourceRecords: ['"v=spf1 include:amazonses.com ~all"'] }),
    ]);
  });

  it('publishes a DMARC policy that only monitors, with no report address', () => {
    expect(recordNamed('_dmarc.books.gnlfamily.com.')).toEqual([
      expect.objectContaining({ Type: 'TXT', ResourceRecords: ['"v=DMARC1; p=none"'] }),
    ]);
  });

  it('makes no record for the zone itself', () => {
    expect(recordSets().map((record) => record.Name)).not.toContain('gnlfamily.com.');
    expect(recordSets().map((record) => record.Name)).not.toContain('gnlfamily.com');
  });

  it('leaves the user pool on Cognito’s own sender', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', { EmailConfiguration: Match.absent() });
  });
});

describe('sign-in branding', () => {
  const branding = () => {
    const [resource] = Object.values(template.findResources('AWS::Cognito::ManagedLoginBranding'));
    return resource!.Properties;
  };

  it('brands the web client of this pool', () => {
    template.resourceCountIs('AWS::Cognito::ManagedLoginBranding', 1);
    expect(branding().UserPoolId).toEqual({ Ref: expect.stringContaining('UserPool') });
    expect(branding().ClientId).toEqual({ Ref: expect.stringContaining('WebClient') });
    expect(branding().Settings).toBeDefined();
  });

  it('gives a logo for light and for dark, and the app’s favicon', () => {
    const assets = branding().Assets as { Category: string; ColorMode: string; Extension: string; Bytes: string }[];
    expect(assets.map((a) => `${a.Category} ${a.ColorMode} ${a.Extension}`)).toEqual([
      'FORM_LOGO LIGHT PNG',
      'FORM_LOGO DARK PNG',
      'FAVICON_SVG DYNAMIC SVG',
    ]);
    expect(Buffer.from(assets[2]!.Bytes, 'base64').toString()).toContain('fill="#f76b15"');
  });

  // Cognito fails the deploy for a logo outside this range.
  it('gives every logo a width to height ratio from 1:1 to 4:1', () => {
    const logos = (branding().Assets as { Category: string; Bytes: string }[]).filter((a) => a.Category.includes('LOGO'));
    expect(logos.length).toBeGreaterThan(0);
    for (const logo of logos) {
      const png = Buffer.from(logo.Bytes, 'base64');
      expect(png.toString('ascii', 12, 16)).toBe('IHDR');
      const ratio = png.readUInt32BE(16) / png.readUInt32BE(20);
      expect(ratio).toBeGreaterThanOrEqual(1);
      expect(ratio).toBeLessThanOrEqual(4);
    }
  });

  it('follows the reader’s light or dark setting', () => {
    expect(branding().Settings.categories.global.colorSchemeMode).toBe('DYNAMIC');
  });

  it('turns off the pictures Cognito would otherwise show', () => {
    expect(branding().Settings.categories.form.displayGraphics).toBe(false);
    expect(branding().Settings.components.pageBackground.image.enabled).toBe(false);
  });

  const colorAt = (settingPath: string): string => {
    let value: any = signInBrandingSettings;
    for (const key of settingPath.split('.')) value = value?.[key];
    if (typeof value !== 'string') throw new Error(`no color at ${settingPath}`);
    return value;
  };

  const luminance = (color: string) => {
    const [red, green, blue] = [0, 2, 4].map((start) => {
      const channel = parseInt(color.slice(start, start + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };

  const contrast = (one: string, other: string) => {
    const [light, dark] = [luminance(one), luminance(other)].sort((a, b) => b - a);
    return (light! + 0.05) / (dark! + 0.05);
  };

  const textPairs = ['lightMode', 'darkMode'].flatMap((mode) => {
    const form = `components.form.${mode}.backgroundColor`;
    const page = `components.pageBackground.${mode}.color`;
    const input = `componentClasses.input.${mode}.defaults.backgroundColor`;
    const onFormAndPage = [
      `components.pageText.${mode}.headingColor`,
      `components.pageText.${mode}.bodyColor`,
      `components.pageText.${mode}.descriptionColor`,
      `componentClasses.link.${mode}.defaults.textColor`,
      `componentClasses.link.${mode}.hover.textColor`,
    ].flatMap((text) => [
      [text, form],
      [text, page],
    ]);
    const onButtons = ['primaryButton', 'secondaryButton'].flatMap((button) =>
      ['defaults', 'hover', 'active'].map((state) => [
        `components.${button}.${mode}.${state}.textColor`,
        `components.${button}.${mode}.${state}.backgroundColor`,
      ]),
    );
    return [
      ...onFormAndPage,
      ...onButtons,
      [`componentClasses.inputLabel.${mode}.textColor`, form],
      [`componentClasses.inputDescription.${mode}.textColor`, form],
      [`componentClasses.input.${mode}.placeholderColor`, input],
      [`components.pageText.${mode}.bodyColor`, `components.alert.${mode}.error.backgroundColor`],
    ] as [string, string][];
  });

  it.each(textPairs)('has at least 4.5 to 1 between %s and %s', (text, background) => {
    expect(contrast(colorAt(text), colorAt(background))).toBeGreaterThanOrEqual(4.5);
  });

  it('checks the contrast of every text color it sets', () => {
    const textColorPaths = (value: object, prefix: string): string[] =>
      Object.entries(value).flatMap(([key, child]) => {
        if (typeof child === 'object') return textColorPaths(child, `${prefix}${key}.`);
        return /^(text|heading|body|description|placeholder)Color$/.test(key) ? [`${prefix}${key}`] : [];
      });
    const checked = new Set(textPairs.map(([text]) => text));
    expect(textColorPaths(signInBrandingSettings, '').filter((settingPath) => !checked.has(settingPath))).toEqual([]);
  });

  it('gives the main buttons the colors the app uses for them', () => {
    for (const mode of ['lightMode', 'darkMode']) {
      expect(colorAt(`components.primaryButton.${mode}.defaults.backgroundColor`)).toBe('f76b15ff');
      expect(colorAt(`components.primaryButton.${mode}.defaults.textColor`)).toBe('2a1200ff');
    }
  });
});

describe('api', () => {
  it('gives the function the cluster and the pool it must verify against', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Environment: {
        Variables: Match.objectLike({
          DSQL_ENDPOINT: Match.anyValue(),
          USER_POOL_ID: Match.anyValue(),
          USER_POOL_WEB_CLIENT_ID: Match.anyValue(),
        }),
      },
    });
  });

  it('generates the parent-token signing key into gnl-books/cdk, not in the template', () => {
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      Name: 'gnl-books/cdk',
      GenerateSecretString: Match.objectLike({
        SecretStringTemplate: '{}',
        GenerateStringKey: 'parentTokenKey',
        PasswordLength: 64,
        ExcludePunctuation: true,
      }),
    });
    // Nothing that looks like a literal secret value: no SecretString property.
    const [secret] = Object.values(
      template.findResources('AWS::SecretsManager::Secret', { Properties: { Name: 'gnl-books/cdk' } }),
    );
    expect(secret.Properties.SecretString).toBeUndefined();
  });

  it('gives the API the secret ARN, and read access to that secret only', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ CDK_SECRET_ARN: Match.anyValue() }) },
    });
    const readers = template.findResources('AWS::IAM::Policy', {
      Properties: {
        PolicyDocument: {
          Statement: Match.arrayWith([Match.objectLike({ Action: Match.arrayWith(['secretsmanager:GetSecretValue']) })]),
        },
      },
    });
    const roles = Object.values(readers).flatMap((p) => (p.Properties.Roles as { Ref: string }[]).map((r) => r.Ref));
    expect(roles).toHaveLength(1);
    expect(roles[0]).toContain('GraphqlFunction');
  });

  it('lets the API read the hand-made gnl-books/app secret by name, without CDK owning it', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ APP_SECRET_ID: 'gnl-books/app' }) },
    });
    // Imported, not created: the template holds only the two generated secrets.
    template.resourceCountIs('AWS::SecretsManager::Secret', 2);
    // Read (and only read) access, to a name-based ARN with the random suffix wildcarded.
    const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
      (p) => p.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[],
    );
    const forApp = statements.filter((s) => JSON.stringify(s.Resource).includes('secret:gnl-books/app-'));
    expect(forApp).toHaveLength(1);
    expect([forApp[0].Action].flat().sort()).toEqual(['secretsmanager:DescribeSecret', 'secretsmanager:GetSecretValue']);
    // CDK merges grants of the same actions, so this statement may name other secrets too.
    const ownSecrets = Object.keys(template.findResources('AWS::SecretsManager::Secret')).map((id) => ({ Ref: id }));
    const otherResources = [forApp[0].Resource].flat().filter((r) => !JSON.stringify(r).includes('secret:gnl-books/app-'));
    expect(ownSecrets).toEqual(expect.arrayContaining(otherResources));
  });

  it('exposes GET and POST /graphql on an HTTP API, and nothing else', () => {
    template.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', { ProtocolType: 'HTTP' });
    const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).map(
      (r) => r.Properties.RouteKey,
    );
    expect(routes.sort()).toEqual(['GET /graphql', 'POST /graphql']);
  });

  it('throttles the API', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 },
    });
  });

  // The SPA behavior rewrites paths to /index.html; the API must not get that.
  it('serves /graphql from the same distribution, uncached, over HTTPS only', () => {
    const [distribution] = Object.values(template.findResources('AWS::CloudFront::Distribution'));
    const behaviors = distribution.Properties.DistributionConfig.CacheBehaviors;
    expect(behaviors).toHaveLength(1);
    expect(behaviors[0]).toMatchObject({
      PathPattern: '/graphql',
      ViewerProtocolPolicy: 'https-only',
      AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
    });
    expect(behaviors[0].FunctionAssociations).toBeUndefined();
    // Managed policies: CachingDisabled, AllViewerExceptHostHeader.
    expect(behaviors[0].CachePolicyId).toBe('4135ea2d-6df8-44a3-9df3-4b5a84be39ad');
    expect(behaviors[0].OriginRequestPolicyId).toBe('b689b0a8-53d0-40ab-baf2-68738e2966ac');
  });

  describe('origin header', () => {
    const originSecret = () => {
      const [entry] = Object.entries(template.findResources('AWS::SecretsManager::Secret')).filter(([id]) =>
        id.startsWith('OriginHeaderSecret'),
      );
      const [id, resource] = entry!;
      return { id, resource };
    };
    const distributionConfig = () => {
      const [distribution] = Object.values(template.findResources('AWS::CloudFront::Distribution'));
      return distribution!.Properties.DistributionConfig;
    };
    const originOf = (behavior: { TargetOriginId: string }) =>
      distributionConfig().Origins.find((origin: { Id: string }) => origin.Id === behavior.TargetOriginId);

    it('generates its secret as 64 letters and digits, under no fixed name', () => {
      const { Properties } = originSecret().resource;
      expect(Properties.GenerateSecretString).toEqual({ PasswordLength: 64, ExcludePunctuation: true });
      expect(Properties.SecretString).toBeUndefined();
      expect(Properties.Name).toBeUndefined();
    });

    it('deletes its secret with the stack', () => {
      expect(originSecret().resource).toMatchObject({ DeletionPolicy: 'Delete', UpdateReplacePolicy: 'Delete' });
    });

    it('is sent to the API as a reference to the secret, never its value', () => {
      const apiOrigin = originOf(distributionConfig().CacheBehaviors[0]);
      expect(apiOrigin.OriginCustomHeaders).toEqual([
        {
          HeaderName: 'X-Origin-Verify',
          HeaderValue: {
            'Fn::Join': ['', ['{{resolve:secretsmanager:', { Ref: originSecret().id }, ':SecretString:::}}']],
          },
        },
      ]);
    });

    it('is not sent to the site bucket', () => {
      expect(originOf(distributionConfig().DefaultCacheBehavior).OriginCustomHeaders).toBeUndefined();
    });

    const apiFunction = () => {
      const [entry] = Object.entries(template.findResources('AWS::Lambda::Function')).filter(([id]) =>
        id.startsWith('GraphqlFunction'),
      );
      return entry![1];
    };

    it('tells the API which secret to check the header against', () => {
      expect(apiFunction().Properties.Environment.Variables.ORIGIN_SECRET_ARN).toEqual({ Ref: originSecret().id });
    });

    it('lets the API read it, at any version stage, and no secret beyond the other two', () => {
      const roleId = apiFunction().Properties.Role['Fn::GetAtt'][0];
      const [parentTokenSecretId] = Object.keys(
        template.findResources('AWS::SecretsManager::Secret', { Properties: { Name: 'gnl-books/cdk' } }),
      );
      const nameOf = (resource: unknown) => {
        const json = JSON.stringify(resource);
        if (json === JSON.stringify({ Ref: originSecret().id })) return 'origin header';
        if (json === JSON.stringify({ Ref: parentTokenSecretId })) return 'gnl-books/cdk';
        return json.includes('secret:gnl-books/app-??????"') ? 'gnl-books/app' : json;
      };
      // CDK merges statements or not depending on its feature flags, so compare single grants.
      const grants = Object.values(template.findResources('AWS::IAM::Policy'))
        .filter((policy) => JSON.stringify(policy.Properties.Roles).includes(roleId))
        .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
        .flatMap(({ Effect, Action, Resource, Condition }) =>
          [Action]
            .flat()
            .filter((action: string) => action === '*' || action.startsWith('secretsmanager:'))
            .flatMap((action) =>
              [Resource].flat().map((resource) => ({ Effect, action, secret: nameOf(resource), Condition })),
            ),
        );
      const expected = ['gnl-books/app', 'gnl-books/cdk', 'origin header'].flatMap((secret) =>
        ['secretsmanager:DescribeSecret', 'secretsmanager:GetSecretValue'].map((action) => ({
          Effect: 'Allow',
          action,
          secret,
        })),
      );
      expect(grants).toHaveLength(expected.length);
      expect(grants).toEqual(expect.arrayContaining(expected));
    });

    it('updates the API only after its role has the new permissions', () => {
      expect(apiFunction().DependsOn).toContainEqual(expect.stringContaining('GraphqlFunctionServiceRoleDefaultPolicy'));
    });
  });
});

describe('sign-up count', () => {
  const signUpFunction = () => {
    const [, resource] = Object.entries(template.findResources('AWS::Lambda::Function')).find(([id]) =>
      id.startsWith('PreSignUpFunction'),
    )!;
    return resource.Properties;
  };

  const signUpFunctionArn = { 'Fn::GetAtt': [expect.stringContaining('PreSignUpFunction'), 'Arn'] };

  it('is called before a sign-up, and at no other step of the user pool', () => {
    const [pool] = Object.values(template.findResources('AWS::Cognito::UserPool'));
    expect(pool!.Properties.LambdaConfig).toEqual({ PreSignUp: signUpFunctionArn });
  });

  it('may be invoked by Cognito for this user pool alone', () => {
    const permissions = Object.values(template.findResources('AWS::Lambda::Permission'))
      .map((permission) => permission.Properties)
      .filter((permission) => permission.Principal === 'cognito-idp.amazonaws.com');
    expect(permissions).toEqual([
      {
        Action: 'lambda:InvokeFunction',
        FunctionName: signUpFunctionArn,
        Principal: 'cognito-idp.amazonaws.com',
        SourceArn: { 'Fn::GetAtt': [expect.stringContaining('UserPool'), 'Arn'] },
      },
    ]);
  });

  it('gives up before Cognito’s 5 seconds', () => {
    expect(signUpFunction()).toMatchObject({ Runtime: 'nodejs24.x', Timeout: 4, MemorySize: 512 });
  });

  it('tells the function the cluster and its own database role, and nothing else', () => {
    expect(signUpFunction().Environment.Variables).toEqual({
      DSQL_ENDPOINT: expect.anything(),
      DSQL_USER: 'gnl_books_sign_up',
    });
  });

  it('gives its IAM role the right to connect to the cluster, and no other permission', () => {
    const roleId = signUpFunction().Role['Fn::GetAtt'][0];
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .filter((policy) => JSON.stringify(policy.Properties.Roles).includes(roleId))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement as Statement[]);
    expect(statements.map((statement) => statement.Action)).toEqual(['dsql:DbConnect']);
  });
});

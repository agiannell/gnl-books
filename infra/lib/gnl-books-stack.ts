import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib/core';
import * as dsql from '@aws-cdk/aws-dsql-alpha';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as backup from 'aws-cdk-lib/aws-backup';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as events from 'aws-cdk-lib/aws-events';
import * as eventTargets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as triggers from 'aws-cdk-lib/triggers';
import { Construct } from 'constructs';
import { FAILED_LOG_LINE, HOUR_FULL_LOG_LINE } from '../lambda/preSignUpLogLines';
import { signInBrandingAssets, signInBrandingSettings } from './sign-in-branding';

const ZONE_NAME = 'gnlfamily.com';
const SITE_DOMAIN = 'books.gnlfamily.com';
const AUTH_DOMAIN_PREFIX = 'gnl-books';
const SIGN_IN_DOMAIN = 'books-auth.gnlfamily.com';
const MAIL_FROM_DOMAIN = `mail.${SITE_DOMAIN}`;
// Published by aws-foundation, which must be deployed before this stack.
const CERTIFICATE_PARAMETER = '/foundation/certificate/gnlfamily-wildcard';
// The stack-owned secret; the API reads PARENT_TOKEN_KEY out of its JSON.
const CDK_SECRET_NAME = 'gnl-books/cdk';
const PARENT_TOKEN_KEY = 'parentTokenKey';
const ORIGIN_SECRET_HEADER = 'X-Origin-Verify';
// Created by hand, never by this stack; the API reads `hardcoverApiKey` from it.
const APP_SECRET_NAME = 'gnl-books/app';
// The limited database role the API connects as. The migration runner creates
// it and maps the API's IAM role to it; the API is told its name in DSQL_USER.
const APP_DB_ROLE = 'gnl_books_app';
const SIGN_UP_DB_ROLE = 'gnl_books_sign_up';
// HANDOFF.md's restore runbook names the vault.
const BACKUP_VAULT_NAME = 'gnl-books';
// 09:00 UTC is between midnight and 5am across the continental US.
const BACKUP_HOUR_UTC = '9';
const BACKUP_RETENTION_DAYS = 35;
// Vite's default dev-server origin, which `create-react-router` uses.
const LOCAL_DEV_URL = 'http://localhost:5173';
const LOG_RETENTION = logs.RetentionDays.THREE_MONTHS;
const ACCESS_LOG_FORMAT = JSON.stringify({
  requestId: '$context.requestId',
  requestTime: '$context.requestTime',
  method: '$context.httpMethod',
  path: '$context.path',
  status: '$context.status',
  responseLatencyMs: '$context.responseLatency',
  responseBytes: '$context.responseLength',
  errorMessage: '$context.error.message',
});
const ALERT_METRIC_NAMESPACE = 'GnlBooks';
// Today's console.error lines, and the JSON lines of #101.
const API_ERROR_LINE_TERMS = ['ERROR', '"level":"error"'];
const API_ERROR_LINE_LIMIT = 5;
const API_FUNCTION_ERROR_LIMIT = 3;
const API_SERVER_ERROR_LIMIT = 5;
const API_THROTTLE_LIMIT = 1;
const API_REFUSED_LIMIT = 100;
const API_SLOW_LATENCY = cdk.Duration.seconds(8);
const API_SLOW_PERIODS = 2;
// CloudWatch's own low-sample setting would need 100 calls a period for p90, more than a family makes.
const API_SLOW_MINIMUM_CALLS = 10;
const MIGRATION_ERROR_LIMIT = 1;
// Not "Runtime." alone: the stack trace Lambda logs for a full hour says "at Runtime.handler".
const SIGN_UP_FAILURE_LINE_TERMS = [
  FAILED_LOG_LINE,
  'Task timed out',
  'Status: timeout',
  'Runtime exited',
  'Runtime.ExitError',
  'Runtime.OutOfMemory',
  'Uncaught Exception',
  'Unhandled Promise Rejection',
];
const SIGN_UP_FAILURE_LIMIT = 1;
const SIGN_UP_CAP_LIMIT = 1;
const DIFF_ROLE_NAME = 'gnl-books-infra-diff';
// GitHub adds the owner and repository IDs to this repository's subject.
const DIFF_ROLE_SUBJECT = 'repo:agiannell@75139702/gnl-books@1444770046:pull_request';

function createLogGroup(scope: Construct, id: string, logGroupName: string): logs.LogGroup {
  return new logs.LogGroup(scope, id, {
    logGroupName,
    retention: LOG_RETENTION,
    removalPolicy: cdk.RemovalPolicy.DESTROY,
  });
}

export class GnlBooksStack extends cdk.Stack {
  readonly cluster: dsql.Cluster;
  readonly userPool: cognito.UserPool;
  readonly webClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Database
    this.cluster = new dsql.Cluster(this, 'Cluster', {
      clusterName: 'gnl-books',
      // Both are explicit: the alpha only defaults deletionProtection to true
      // when the removalPolicy prop itself is passed, not when it falls back
      // to Retain.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      deletionProtection: true,
    });

    const backupVault = new backup.BackupVault(this, 'BackupVault', {
      backupVaultName: BACKUP_VAULT_NAME,
      // A failed first deploy must not leave the fixed name taken.
      removalPolicy: cdk.RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    });
    const backupPlan = new backup.BackupPlan(this, 'BackupPlan', {
      backupPlanName: 'gnl-books',
      backupVault,
      backupPlanRules: [
        new backup.BackupPlanRule({
          ruleName: 'Daily',
          scheduleExpression: events.Schedule.cron({ hour: BACKUP_HOUR_UTC, minute: '0' }),
          deleteAfter: cdk.Duration.days(BACKUP_RETENTION_DAYS),
        }),
      ],
    });
    // By ARN, not by tag, so a lost tag cannot quietly stop the backups.
    backupPlan.addSelection('ClusterSelection', {
      resources: [backup.BackupResource.fromArn(this.cluster.clusterArn)],
    });

    // Applies db/migrations on deploy. The SQL is bundled into the function, so
    // editing a migration changes the handler and `executeOnHandlerChange`
    // runs it again. If it throws, the deploy fails.
    const migrationLogGroup = createLogGroup(this, 'MigrationLogGroup', '/gnl-books/migrations');
    const migrationRunner = new nodejs.NodejsFunction(this, 'MigrationRunner', {
      entry: path.join(__dirname, '..', 'lambda', 'migrate.ts'),
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.minutes(5),
      memorySize: 256,
      logGroup: migrationLogGroup,
      // The two *_ROLE_ARN values are added below, once those IAM roles exist.
      environment: {
        DSQL_ENDPOINT: this.cluster.clusterEndpoint,
        DSQL_APP_USER: APP_DB_ROLE,
        DSQL_SIGN_UP_USER: SIGN_UP_DB_ROLE,
      },
      bundling: {
        // pg loads this optional native addon lazily; it is not installed.
        externalModules: ['pg-native'],
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (inputDir: string, outputDir: string) => [
            `cp -R ${path.posix.join(inputDir, 'db', 'migrations')} ${path.posix.join(outputDir, 'migrations')}`,
          ],
        },
      },
      // The repo root, so `inputDir` above is where `db/` lives.
      projectRoot: path.join(__dirname, '..', '..'),
      depsLockFilePath: path.join(__dirname, '..', '..', 'yarn.lock'),
    });
    // DDL, role creation and IAM mapping need the admin database role. Only
    // the runner has it.
    this.cluster.grantConnectAdmin(migrationRunner);
    const migrationTrigger = new triggers.Trigger(this, 'MigrationTrigger', {
      handler: migrationRunner,
      executeOnHandlerChange: true,
      executeAfter: [this.cluster],
    });

    // Web
    const hostedZone = route53.HostedZone.fromLookup(this, 'HostedZone', {
      domainName: ZONE_NAME,
    });

    // CloudFront needs its certificate in us-east-1. The aws-foundation repo owns
    // it (*.gnlfamily.com) and publishes its ARN; read at deploy time, so this
    // stack holds no CloudFormation export that would lock the foundation.
    const certificate = acm.Certificate.fromCertificateArn(
      this,
      'Certificate',
      ssm.StringParameter.valueForStringParameter(this, CERTIFICATE_PARAMETER),
    );

    // The bucket only holds build output that is redeployed every time, so
    // unlike the database it is not worth retaining.
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Paths without a file extension are client-side routes, so serve the SPA
    // shell for them. This is a per-behavior function, not distribution-wide
    // error responses, so errors from an API origin added later are never
    // rewritten into HTML.
    const spaRewrite = new cloudfront.Function(this, 'SpaRewriteFunction', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`function handler(event) {
  var request = event.request;
  if (request.uri.indexOf('.') === -1) request.uri = '/index.html';
  return request;
}`),
    });

    // Security headers for the SPA. The sign-in session lives in localStorage (so a child's computer
    // stays signed in), which a script injected into the page could read, so the main defence is that
    // only this site's own scripts may run: no inline scripts, nothing from other hosts.
    // - connect-src: the API (same origin) and the token endpoint, on Cognito's Hosted UI domain today
    //   and on books-auth once sign-in moves there. The app no longer calls cognito-idp.
    //   Going to the Hosted UI to sign in is a navigation, which connect-src does not govern.
    // - style-src-attr: React sets a reader's colour with a style attribute.
    // - img-src: Hardcover serves book covers from assets.hardcover.app.
    const contentSecurityPolicy = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "style-src-attr 'unsafe-inline'",
      "img-src 'self' https://assets.hardcover.app data:",
      "font-src 'self'",
      `connect-src 'self' https://cognito-idp.${this.region}.amazonaws.com https://${AUTH_DOMAIN_PREFIX}.auth.${this.region}.amazoncognito.com https://${SIGN_IN_DOMAIN}`,
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');
    const siteHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SiteHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        // Only this host: gnlfamily.com has other sites that have not agreed to HTTPS-only.
        strictTransportSecurity: { accessControlMaxAge: cdk.Duration.days(365), includeSubdomains: false, override: true },
      },
      customHeadersBehavior: {
        customHeaders: [
          { header: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()', override: true },
        ],
      },
    });

    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: siteHeaders,
        functionAssociations: [
          { function: spaRewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      domainNames: [SITE_DOMAIN],
      certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
    });

    const alias = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, 'SiteARecord', {
      zone: hostedZone,
      recordName: SITE_DOMAIN,
      target: alias,
    });
    new route53.AaaaRecord(this, 'SiteAaaaRecord', {
      zone: hostedZone,
      recordName: SITE_DOMAIN,
      target: alias,
    });

    // The built SPA (`yarn build:web` makes packages/web/dist; a deploy without it fails here, which
    // is better than quietly publishing nothing). The `webDist` context swaps in another folder, so the
    // tests do not need a real build.
    const webDist = this.node.tryGetContext('webDist') ?? path.join(__dirname, '..', '..', 'packages', 'web', 'dist');
    // Two deployments, because the files want different caching. Everything under assets/ has a hash
    // in its name, so it never changes and can be kept for a year. index.html names those files, so
    // the browser must check it every time, or a reload after a deploy could ask for files that are gone.
    const siteDeploymentLogGroup = createLogGroup(this, 'SiteDeploymentLogGroup', '/gnl-books/site-deployment');
    const assetsDeployment = new s3deploy.BucketDeployment(this, 'WebAssetsDeployment', {
      sources: [s3deploy.Source.asset(webDist)],
      destinationBucket: siteBucket,
      exclude: ['*'],
      include: ['assets/*'],
      // Old hashed files are left in place (a tab still open on the last version may need them).
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
      logGroup: siteDeploymentLogGroup,
    });
    const siteDeployment = new s3deploy.BucketDeployment(this, 'WebDeployment', {
      sources: [s3deploy.Source.asset(webDist)],
      destinationBucket: siteBucket,
      // Excluded files are also left alone when pruning, so the hashed files and config.json survive.
      exclude: ['assets/*', 'config.json'],
      cacheControl: [s3deploy.CacheControl.noCache()],
      distribution,
      distributionPaths: ['/*'],
      logGroup: siteDeploymentLogGroup,
    });
    // The new index.html goes live only after the files it names are there.
    siteDeployment.node.addDependency(assetsDeployment);

    // Email
    const emailIdentity = new ses.EmailIdentity(this, 'EmailIdentity', {
      // Not `publicHostedZone`, which would verify the zone's own domain.
      identity: ses.Identity.domain(SITE_DOMAIN),
      mailFromDomain: MAIL_FROM_DOMAIN,
    });
    emailIdentity.dkimRecords.forEach(({ name, value }, index) => {
      // Not `CnameRecord`, which would append the zone to names only known at deploy time.
      new route53.CfnRecordSet(this, `EmailDkimRecord${index + 1}`, {
        hostedZoneId: hostedZone.hostedZoneId,
        name,
        type: 'CNAME',
        resourceRecords: [value],
        ttl: '1800',
      });
    });
    new route53.MxRecord(this, 'MailFromMxRecord', {
      zone: hostedZone,
      recordName: MAIL_FROM_DOMAIN,
      values: [{ priority: 10, hostName: `feedback-smtp.${this.region}.amazonses.com` }],
    });
    new route53.TxtRecord(this, 'MailFromSpfRecord', {
      zone: hostedZone,
      recordName: MAIL_FROM_DOMAIN,
      values: ['v=spf1 include:amazonses.com ~all'],
    });
    new route53.TxtRecord(this, 'DmarcRecord', {
      zone: hostedZone,
      recordName: `_dmarc.${SITE_DOMAIN}`,
      values: ['v=DMARC1; p=none'],
    });

    // Auth. Adults sign in here; kids are profiles, not Cognito users.
    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'gnl-books',
      // Anyone can sign up, so the app can be shown to others. A new user has no
      // family: they create one, or ask a parent to let them join (a parent
      // approves it, behind the PIN). The API caps the number of families, and
      // an email must be verified before a user can sign in.
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Managed login needs Essentials or above.
      featurePlan: cognito.FeaturePlan.ESSENTIALS,
      // The users are the data, so a stack teardown must not delete them.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      deletionProtection: true,
    });

    // The prefix is unique per region, so the first deploy fails if someone else has it.
    const userPoolDomain = this.userPool.addDomain('HostedUiDomain', {
      cognitoDomain: { domainPrefix: AUTH_DOMAIN_PREFIX },
    });

    // The SPA is a public client: authorization code + PKCE, no secret. The
    // Alexa account-linking client (build step 9) is a separate confidential
    // client with Amazon's redirect URLs.
    this.webClient = this.userPool.addClient('WebClient', {
      userPoolClientName: 'web',
      generateSecret: false,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [`https://${SITE_DOMAIN}`, LOCAL_DEV_URL],
        logoutUrls: [`https://${SITE_DOMAIN}`, LOCAL_DEV_URL],
      },
      // Long-lived so a child's computer stays signed in; revocation stays on so
      // a lost device can still be cut off.
      refreshTokenValidity: cdk.Duration.days(365),
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });

    // Cognito refuses this unless ZONE_NAME itself has an address record, which this stack does not own.
    const signInDomain = this.userPool.addDomain('SignInDomain', {
      customDomain: { domainName: SIGN_IN_DOMAIN, certificate },
      managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    const signInAlias = route53.RecordTarget.fromAlias(new targets.UserPoolDomainTarget(signInDomain));
    new route53.ARecord(this, 'SignInARecord', {
      zone: hostedZone,
      recordName: SIGN_IN_DOMAIN,
      target: signInAlias,
    });
    new route53.AaaaRecord(this, 'SignInAaaaRecord', {
      zone: hostedZone,
      recordName: SIGN_IN_DOMAIN,
      target: signInAlias,
    });
    new cognito.CfnManagedLoginBranding(this, 'SignInBranding', {
      userPoolId: this.userPool.userPoolId,
      clientId: this.webClient.userPoolClientId,
      settings: signInBrandingSettings,
      assets: signInBrandingAssets(),
    });

    // The web app reads this before it starts sign-in; the names are `SignInSettings` in its config.ts.
    const signInSettingsDeployment = new s3deploy.BucketDeployment(this, 'SignInSettingsDeployment', {
      sources: [
        s3deploy.Source.jsonData('config.json', {
          region: this.region,
          userPoolId: this.userPool.userPoolId,
          clientId: this.webClient.userPoolClientId,
          signInUrl: `https://${SIGN_IN_DOMAIN}`,
        }),
      ],
      destinationBucket: siteBucket,
      // Its source is this one file, so pruning would delete the rest of the site.
      prune: false,
      cacheControl: [s3deploy.CacheControl.noCache()],
      distribution,
      distributionPaths: ['/config.json'],
      logGroup: siteDeploymentLogGroup,
    });
    // An index.html goes live only after the settings it reads.
    siteDeployment.node.addDependency(signInSettingsDeployment);

    // API
    // Values this stack generates, as JSON. Secrets made by hand live in a
    // separate `gnl-books/app` secret that CDK never creates. Generated by
    // Secrets Manager, never in the repo or the template; about $0.40 a month.
    // Rotating `parentTokenKey` only logs an unlocked parent out (the tokens live
    // a couple of minutes).
    const cdkSecret = new secretsmanager.Secret(this, 'ParentTokenSecret', {
      secretName: CDK_SECRET_NAME,
      description: 'Values generated by the gnl-books stack: the parent-unlock token signing key',
      generateSecretString: {
        secretStringTemplate: '{}',
        generateStringKey: PARENT_TOKEN_KEY,
        passwordLength: 64,
        excludePunctuation: true,
      },
    });

    // Hand-made, outside CDK: it holds the Hardcover token. Imported by name so
    // the stack can grant read access but never creates, changes or deletes it.
    const appSecret = secretsmanager.Secret.fromSecretNameV2(this, 'AppSecret', APP_SECRET_NAME);

    // Not in gnl-books/cdk: changing how that one is generated would replace parentTokenKey.
    // Unnamed and deleted with the stack: nothing else keeps the value, and no name can block a new one.
    const originSecret = new secretsmanager.Secret(this, 'OriginHeaderSecret', {
      description: 'Generated by the gnl-books stack: the header CloudFront adds to API requests',
      generateSecretString: { passwordLength: 64, excludePunctuation: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const apiLogGroup = createLogGroup(this, 'ApiLogGroup', '/gnl-books/api');
    const graphqlFunction = new nodejs.NodejsFunction(this, 'GraphqlFunction', {
      entry: path.join(__dirname, '..', '..', 'packages', 'graphql', 'src', 'lambda.ts'),
      runtime: lambda.Runtime.NODEJS_24_X,
      timeout: cdk.Duration.seconds(15),
      memorySize: 512,
      logGroup: apiLogGroup,
      environment: {
        DSQL_ENDPOINT: this.cluster.clusterEndpoint,
        DSQL_USER: APP_DB_ROLE,
        USER_POOL_ID: this.userPool.userPoolId,
        USER_POOL_WEB_CLIENT_ID: this.webClient.userPoolClientId,
        // The ARN, not the value: the function reads the secret at runtime.
        CDK_SECRET_ARN: cdkSecret.secretArn,
        APP_SECRET_ID: APP_SECRET_NAME,
        ORIGIN_SECRET_ARN: originSecret.secretArn,
      },
      bundling: {
        // pg loads this optional native addon lazily; it is not installed.
        externalModules: ['pg-native'],
      },
      projectRoot: path.join(__dirname, '..', '..'),
      depsLockFilePath: path.join(__dirname, '..', '..', 'yarn.lock'),
    });
    // The API connects as APP_DB_ROLE, which can read and write rows but not
    // change the schema. The runner maps this function's IAM role to it, so it
    // needs the runner's env var, and the trigger waits for the function.
    this.cluster.grantConnect(graphqlFunction);
    // The access token has no email, so the API reads the caller's verified
    // email from Cognito by their `sub`, for a new family and a join request.
    graphqlFunction.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['cognito-idp:AdminGetUser'], resources: [this.userPool.userPoolArn] }),
    );
    migrationRunner.addEnvironment('DSQL_APP_ROLE_ARN', graphqlFunction.role!.roleArn);
    migrationTrigger.executeAfter(graphqlFunction);
    cdkSecret.grantRead(graphqlFunction);
    appSecret.grantRead(graphqlFunction);
    originSecret.grantRead(graphqlFunction);

    // Callers authenticate with a Cognito token that the function verifies, so
    // API Gateway has no authorizer; the throttle below caps the request rate.
    // Not CloudFront origin access control: it requires POST callers to send a
    // SHA-256 of the body in a header, which a browser GraphQL client cannot.
    const httpApi = new apigwv2.HttpApi(this, 'GraphqlApi', {
      apiName: 'gnl-books-graphql',
      createDefaultStage: true,
    });
    httpApi.addRoutes({
      path: '/graphql',
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: new integrations.HttpLambdaIntegration('GraphqlIntegration', graphqlFunction),
    });
    const requestLogGroup = createLogGroup(this, 'RequestLogGroup', '/gnl-books/requests');
    const defaultStage = httpApi.defaultStage!.node.defaultChild as apigwv2.CfnStage;
    defaultStage.defaultRouteSettings = {
      throttlingRateLimit: 10,
      throttlingBurstLimit: 20,
    };
    defaultStage.accessLogSettings = {
      destinationArn: requestLogGroup.logGroupArn,
      format: ACCESS_LOG_FORMAT,
    };

    // Same domain as the SPA, so no CORS. This behavior has no SPA rewrite
    // function, so an API error is never turned into HTML. Nothing is cached,
    // and every viewer header except Host (Authorization included) reaches the
    // origin.
    distribution.addBehavior(
      '/graphql',
      new origins.HttpOrigin(cdk.Fn.select(2, cdk.Fn.split('/', httpApi.apiEndpoint)), {
        // unsafeUnwrap puts a Secrets Manager reference in the template, not the value.
        customHeaders: { [ORIGIN_SECRET_HEADER]: originSecret.secretValue.unsafeUnwrap() },
      }),
      {
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      },
    );

    // Sign-up count
    const preSignUpLogGroup = createLogGroup(this, 'PreSignUpLogGroup', '/gnl-books/pre-sign-up');
    const preSignUpFunction = new nodejs.NodejsFunction(this, 'PreSignUpFunction', {
      entry: path.join(__dirname, '..', 'lambda', 'preSignUp.ts'),
      runtime: lambda.Runtime.NODEJS_24_X,
      // The memory is for a quicker cold start.
      timeout: cdk.Duration.seconds(4),
      memorySize: 512,
      logGroup: preSignUpLogGroup,
      environment: { DSQL_ENDPOINT: this.cluster.clusterEndpoint, DSQL_USER: SIGN_UP_DB_ROLE },
      bundling: {
        externalModules: ['pg-native'],
      },
      projectRoot: path.join(__dirname, '..', '..'),
      depsLockFilePath: path.join(__dirname, '..', '..', 'yarn.lock'),
    });
    this.cluster.grantConnect(preSignUpFunction);
    migrationRunner.addEnvironment('DSQL_SIGN_UP_ROLE_ARN', preSignUpFunction.role!.roleArn);
    migrationTrigger.executeAfter(preSignUpFunction);
    this.userPool.addTrigger(cognito.UserPoolOperation.PRE_SIGN_UP, preSignUpFunction);

    // Alerts
    const alertTopic = new sns.Topic(this, 'AlertTopic', { displayName: 'GNL Books alerts' });
    // Any topic policy replaces the default one, so CloudWatch must be named too.
    alertTopic.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [alertTopic.topicArn],
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    );
    const alertAction = new cloudwatchActions.SnsAction(alertTopic);
    const addAlarm = (id: string, props: cloudwatch.AlarmProps) => {
      const alarm = new cloudwatch.Alarm(this, id, {
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        ...props,
      });
      alarm.addAlarmAction(alertAction);
      alarm.addOkAction(alertAction);
    };
    const fiveMinutes = { statistic: 'Sum', period: cdk.Duration.minutes(5) };
    const fifteenMinutes = { statistic: 'Sum', period: cdk.Duration.minutes(15) };

    // A failed field is still HTTP 200, so only the log shows most failures.
    const apiErrorLines = apiLogGroup.addMetricFilter('ApiErrorLines', {
      filterPattern: logs.FilterPattern.anyTerm(...API_ERROR_LINE_TERMS),
      metricNamespace: ALERT_METRIC_NAMESPACE,
      metricName: 'ApiErrorLines',
      metricValue: '1',
    });
    addAlarm('ApiErrorsLoggedAlarm', {
      alarmName: 'gnl-books API errors logged',
      alarmDescription: 'The API is logging errors. Look in the log group /gnl-books/api.',
      metric: apiErrorLines.metric(fifteenMinutes),
      threshold: API_ERROR_LINE_LIMIT,
      evaluationPeriods: 1,
    });
    addAlarm('ApiFunctionErrorsAlarm', {
      alarmName: 'gnl-books API crashed or timed out',
      alarmDescription: 'The API function is crashing or timing out. Look in the log group /gnl-books/api.',
      metric: graphqlFunction.metricErrors(fifteenMinutes),
      threshold: API_FUNCTION_ERROR_LIMIT,
      evaluationPeriods: 1,
    });
    addAlarm('ApiServerErrorsAlarm', {
      alarmName: 'gnl-books API unreachable',
      alarmDescription:
        'API requests are failing with HTTP 5xx. Look in the log groups /gnl-books/requests and /gnl-books/api.',
      metric: httpApi.metricServerError(fifteenMinutes),
      threshold: API_SERVER_ERROR_LIMIT,
      evaluationPeriods: 1,
    });
    addAlarm('ApiThrottlesAlarm', {
      alarmName: 'gnl-books API throttled',
      alarmDescription:
        'Lambda is turning API calls away for lack of capacity. Look at the Lambda concurrency quota and what else is using it.',
      metric: graphqlFunction.metricThrottles(fiveMinutes),
      threshold: API_THROTTLE_LIMIT,
      evaluationPeriods: 1,
    });
    addAlarm('ApiRefusedRequestsAlarm', {
      alarmName: 'gnl-books many refused requests',
      alarmDescription:
        "Many API requests are refused with HTTP 4xx, including by the API's rate limit. Look in the log group /gnl-books/requests.",
      metric: httpApi.metricClientError(fiveMinutes),
      threshold: API_REFUSED_LIMIT,
      evaluationPeriods: 1,
    });
    addAlarm('ApiSlowAlarm', {
      alarmName: 'gnl-books API slow',
      alarmDescription:
        'The slowest tenth of API calls are taking too long. Look at the response times in the log groups /gnl-books/requests and /gnl-books/api.',
      metric: new cloudwatch.MathExpression({
        expression: `IF(calls >= ${API_SLOW_MINIMUM_CALLS}, latency, 0)`,
        usingMetrics: {
          calls: httpApi.metricCount(fifteenMinutes),
          latency: httpApi.metricLatency({ ...fifteenMinutes, statistic: 'p90' }),
        },
        period: fifteenMinutes.period,
      }),
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      threshold: API_SLOW_LATENCY.toMilliseconds(),
      evaluationPeriods: API_SLOW_PERIODS,
    });
    addAlarm('MigrationFailedAlarm', {
      alarmName: 'gnl-books migration failed',
      alarmDescription: 'The database migration runner failed. Look in the log group /gnl-books/migrations.',
      metric: migrationRunner.metricErrors(fiveMinutes),
      threshold: MIGRATION_ERROR_LIMIT,
      evaluationPeriods: 1,
    });

    const signUpFailureLines = preSignUpLogGroup.addMetricFilter('SignUpFailureLines', {
      filterPattern: logs.FilterPattern.anyTerm(...SIGN_UP_FAILURE_LINE_TERMS),
      metricNamespace: ALERT_METRIC_NAMESPACE,
      metricName: 'SignUpFailureLines',
      metricValue: '1',
    });
    addAlarm('SignUpFailedAlarm', {
      alarmName: 'gnl-books sign-up failing',
      alarmDescription:
        'The sign-up count is failing, so people may be unable to sign up. Look in the log group /gnl-books/pre-sign-up.',
      metric: signUpFailureLines.metric(fiveMinutes),
      threshold: SIGN_UP_FAILURE_LIMIT,
      evaluationPeriods: 1,
    });
    const signUpCapLines = preSignUpLogGroup.addMetricFilter('SignUpCapLines', {
      filterPattern: logs.FilterPattern.allTerms(HOUR_FULL_LOG_LINE),
      metricNamespace: ALERT_METRIC_NAMESPACE,
      metricName: 'SignUpCapLines',
      metricValue: '1',
    });
    addAlarm('SignUpCapReachedAlarm', {
      alarmName: 'gnl-books sign-up cap reached',
      alarmDescription:
        'Sign-ups are being refused because the hour is full. Look in the log group /gnl-books/pre-sign-up.',
      metric: signUpCapLines.metric(fiveMinutes),
      threshold: SIGN_UP_CAP_LIMIT,
      evaluationPeriods: 1,
    });

    // Not filtered by vault: a wrong field name in the pattern would silently match nothing.
    new events.Rule(this, 'BackupFailedRule', {
      description: 'Emails the alert topic when a backup job fails or expires',
      eventPattern: {
        source: ['aws.backup'],
        detailType: ['Backup Job State Change'],
        detail: { state: ['FAILED', 'EXPIRED'] },
      },
      targets: [
        new eventTargets.SnsTopic(alertTopic, {
          message: events.RuleTargetInput.fromText(
            `A backup job ended ${events.EventField.fromPath('$.detail.state')}. ` +
              `Look in AWS Backup, under Jobs, for job ${events.EventField.fromPath('$.detail.backupJobId')}. ` +
              'HANDOFF.md, "Backups and restore", says how to check the copies.',
          ),
        }),
      ],
    });

    // CI
    // No output for its ARN: the deploy log is public.
    const diffRole = new iam.Role(this, 'InfraDiffRole', {
      roleName: DIFF_ROLE_NAME,
      description: 'Lets a pull request in the gnl-books repo read the template of this stack',
      assumedBy: new iam.WebIdentityPrincipal(
        `arn:${this.partition}:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`,
        {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': DIFF_ROLE_SUBJECT,
          },
        },
      ),
    });
    diffRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudformation:GetTemplate'],
        resources: [this.formatArn({ service: 'cloudformation', resource: 'stack', resourceName: `${this.stackName}/*` })],
      }),
    );
    // Route 53 has no resource to narrow this one to.
    diffRole.addToPolicy(new iam.PolicyStatement({ actions: ['route53:ListHostedZonesByName'], resources: ['*'] }));

    new cdk.CfnOutput(this, 'AlertTopicArn', { value: alertTopic.topicArn });
    new cdk.CfnOutput(this, 'SiteUrl', { value: `https://${SITE_DOMAIN}` });
    new cdk.CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId });
    new cdk.CfnOutput(this, 'WebClientId', { value: this.webClient.userPoolClientId });
    new cdk.CfnOutput(this, 'HostedUiUrl', { value: userPoolDomain.baseUrl() });
  }
}

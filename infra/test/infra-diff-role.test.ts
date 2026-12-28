import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as cdk from 'aws-cdk-lib/core';
import { Template } from 'aws-cdk-lib/assertions';
import cdkJson from '../cdk.json';
import { GnlBooksStack } from '../lib/gnl-books-stack';

const app = new cdk.App({
  context: { ...cdkJson.context, 'aws:cdk:bundling-stacks': [], webDist: path.join(__dirname, '..', 'placeholder') },
});
const template = Template.fromStack(
  new GnlBooksStack(app, 'TestStack', { env: { account: '111111111111', region: 'us-west-2' } }),
);

describe('the role for the infra diff', () => {
  const [roleId, role] = Object.entries(
    template.findResources('AWS::IAM::Role', { Properties: { RoleName: 'gnl-books-infra-diff' } }),
  )[0]!;
  const statements = () =>
    Object.values(template.findResources('AWS::IAM::Policy'))
      .filter((policy) => JSON.stringify(policy.Properties.Roles).includes(roleId))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement);

  it("trusts only GitHub's token for a pull request in this repository", () => {
    expect(role.Properties.AssumeRolePolicyDocument.Statement).toEqual([
      {
        Effect: 'Allow',
        Action: 'sts:AssumeRoleWithWebIdentity',
        Principal: { Federated: 'arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com' },
        Condition: {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': 'repo:agiannell/gnl-books:pull_request',
          },
        },
      },
    ]);
  });

  it("may read this stack's template and look up hosted zones by name, and nothing else", () => {
    expect(statements()).toEqual([
      {
        Effect: 'Allow',
        Action: 'cloudformation:GetTemplate',
        Resource: 'arn:aws:cloudformation:us-west-2:111111111111:stack/TestStack/*',
      },
      { Effect: 'Allow', Action: 'route53:ListHostedZonesByName', Resource: '*' },
    ]);
  });

  it('has no other policy, managed or inline', () => {
    expect(role.Properties.ManagedPolicyArns).toBeUndefined();
    expect(role.Properties.Policies).toBeUndefined();
  });

  it("imports the account's GitHub sign-in provider instead of making one", () => {
    template.resourceCountIs('AWS::IAM::OIDCProvider', 0);
    template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
  });

  // Outputs are printed in the deploy log, which is public.
  it('is not named in any output', () => {
    expect(JSON.stringify(template.findOutputs('*'))).not.toContain(roleId);
  });
});

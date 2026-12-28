import { handlers, startServerAndCreateLambdaHandler } from '@as-integrations/aws-lambda';
import { runAsRequest } from '@gnl-books/core';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { createApp, required } from './app';
import { createOriginCheck, onlyFromSite, originSecretReader } from './origin';

// Built once per container; the connection pool and JWKS cache live across invocations.
const app = createApp();
const isFromSite = createOriginCheck(originSecretReader(required(process.env, 'ORIGIN_SECRET_ARN')));

const graphql = startServerAndCreateLambdaHandler(
  app.server,
  handlers.createAPIGatewayProxyEventV2RequestHandler(),
  // API Gateway v2 lowercases header names.
  {
    context: async ({ event }) =>
      app.context(event.headers.authorization, event.headers['x-parent-token']),
  },
);

const fromSite = onlyFromSite(isFromSite, graphql);

export const handler = (event: APIGatewayProxyEventV2, context: Context) =>
  runAsRequest(context.awsRequestId, () => fromSite(event, context));

// The public token API, mounted under /api by the web server (src/lib/web/server.ts):
//   /api/docs          Swagger UI           /api/openapi.json   OpenAPI 3.1 document (generated from ./routes.ts)
//   /api/v1/...        the endpoints, which need an API key (see ./keys.ts and /admin api-key)
import { swaggerUI } from '@hono/swagger-ui';
import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { Op } from 'sequelize';
import { sequelize } from '../database/connections';
import { ApiIdempotency } from '../database/models';
import { apiDescription } from './docs';
import { ApiError, errorBody } from './errors';
import { findActiveKey, presentedKey } from './keys';
import { RATE_LIMIT_PER_MINUTE } from './limits';
import { type ApiEnv, registerRoutes } from './routes';

/** Stored idempotent results are kept this long; a retry after that counts as a new award. */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function sendError(c: Context, error: ApiError): Response {
  for (const [name, value] of Object.entries(error.headers)) c.header(name, value);
  return c.json(errorBody(error.code, error.message), error.status);
}

// ---- Rate limiting: a fixed one-minute window per key, in memory ----

const windows = new Map<string, { start: number; count: number }>();

function rateLimit(keyId: string): Record<string, string> {
  const now = Date.now();
  const minute = now - (now % 60_000);
  let window = windows.get(keyId);
  if (!window || window.start !== minute) {
    window = { start: minute, count: 0 };
    windows.set(keyId, window);
  }
  window.count++;
  const reset = String(Math.ceil((minute + 60_000 - now) / 1000));
  const headers = {
    'X-RateLimit-Limit': String(RATE_LIMIT_PER_MINUTE),
    'X-RateLimit-Remaining': String(Math.max(0, RATE_LIMIT_PER_MINUTE - window.count)),
    'X-RateLimit-Reset': reset,
  };
  if (window.count > RATE_LIMIT_PER_MINUTE) {
    throw new ApiError(429, 'rate_limited', `Rate limit of ${RATE_LIMIT_PER_MINUTE} requests per minute exceeded.`, {
      ...headers,
      'Retry-After': reset,
    });
  }
  return headers;
}

let lastCleanup = 0;
function cleanupIdempotency() {
  const now = Date.now();
  if (now - lastCleanup < 60 * 60 * 1000) return;
  lastCleanup = now;
  // createdAt is typed as a non-attribute (see TimestampedModel), so it is filtered through sequelize.where.
  ApiIdempotency.destroy({
    where: sequelize.where(sequelize.col('createdAt'), Op.lt, new Date(now - IDEMPOTENCY_TTL_MS)),
  }).catch((error) => console.error('Failed to clean up API idempotency keys', error));
}

// ---- The versioned API ----

const v1 = new OpenAPIHono<ApiEnv>({
  // Validation failures use the same error shape as everything else, naming the first bad field.
  defaultHook: (result, c) => {
    if (result.success) return;
    const issue = result.error.issues[0];
    const field = issue?.path.join('.') || result.target;
    return c.json(errorBody('invalid_request', `${field}: ${issue?.message ?? 'invalid'}`), 400);
  },
});

v1.use('*', async (c, next) => {
  const secret = presentedKey(c.req.raw);
  if (!secret) throw new ApiError(401, 'missing_api_key', 'Send your API key in the X-API-Key header.');
  const key = await findActiveKey(secret);
  if (!key) throw new ApiError(401, 'invalid_api_key', 'This API key is invalid or has been revoked.');
  for (const [name, value] of Object.entries(rateLimit(key.id))) c.header(name, value);
  cleanupIdempotency();
  c.set('apiKey', key);
  await next();
});

v1.openAPIRegistry.registerComponent('securitySchemes', 'ApiKey', { type: 'apiKey', in: 'header', name: 'X-API-Key' });
registerRoutes(v1);

// ---- The /api app: docs, spec and errors ----

export const apiApp = new OpenAPIHono().basePath('/api');

apiApp.route('/v1', v1);

let openApiDocument: ReturnType<typeof v1.getOpenAPI31Document> | undefined;
apiApp.get('/openapi.json', (c) => {
  openApiDocument ??= v1.getOpenAPI31Document({
    openapi: '3.1.0',
    info: { title: 'E&L Token API', version: '1.0.0', description: apiDescription() },
    // Relative, so "Try it out" works on whichever hostname serves the docs.
    servers: [{ url: '/api/v1' }],
    tags: [
      { name: 'Key', description: 'Check your API key.' },
      { name: 'Balances', description: 'Read token balances.' },
      { name: 'Awards', description: 'Give players tokens.' },
    ],
  });
  return c.json(openApiDocument);
});

apiApp.get('/docs', swaggerUI({ url: '/api/openapi.json', title: 'E&L Token API', persistAuthorization: false }));
apiApp.get('/', (c) => c.redirect('/api/docs'));

apiApp.notFound((c) => c.json(errorBody('not_found', 'Unknown endpoint. See /api/docs.'), 404));

apiApp.onError((error, c) => {
  if (error instanceof ApiError) return sendError(c, error);
  // Hono's own errors, e.g. a body that is not valid JSON or a missing Content-Type.
  if (error instanceof HTTPException && error.status < 500) {
    return c.json(errorBody('invalid_request', error.message || 'Bad request.'), error.status);
  }
  console.error('Token API request failed', c.req.method, c.req.path, error);
  return c.json(errorBody('internal_error', 'Something went wrong. Try again later.'), 500);
});

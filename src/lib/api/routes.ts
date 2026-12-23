// The token API endpoints under /api/v1. Each route is declared once with zod schemas, which both validate requests and
// generate the OpenAPI document served at /api/openapi.json. Games identify players by Roblox ID, so every call works
// on members who have linked a Roblox account with /logging verify.
import { container } from '@sapphire/framework';
import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { Op, UniqueConstraintError } from 'sequelize';
import { v4 as uuidv4 } from 'uuid';
import { CHANNELS, GUILD_ID } from '../constants';
import { sequelize } from '../database/connections';
import { ApiIdempotency, type ApiKey, UserData } from '../database/models';
import { sendToChannel } from '../discord';
import { elEmbed } from '../embeds';
import { recordEvent } from '../events';
import { ApiError, errorResponse } from './errors';
import { AWARDS_ENABLED, LOG_TRANSACTIONS, MAX_AMOUNT, MAX_BALANCE, MAX_BATCH, RATE_LIMIT_PER_MINUTE } from './limits';

export type ApiEnv = { Variables: { apiKey: ApiKey } };

const ROBLOX_ID = /^[1-9]\d{0,19}$/;

// ---- Schemas ----

const UserSchema = z
  .object({
    robloxId: z.string().openapi({ example: '1' }),
    tokens: z.number().int().openapi({ description: 'Current balance.', example: 120 }),
    totalTokens: z.number().int().openapi({ description: 'All-time tokens earned.', example: 480 }),
    totalJobs: z.number().int().openapi({ description: 'Approved token logs.', example: 32 }),
  })
  .openapi('User');

const KeyInfoSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().openapi({ example: 'My Roblox Game' }),
    awardsEnabled: z
      .boolean()
      .openapi({ description: 'False while the E&L team has paused awards; awards then return `503 awards_disabled`.', example: true }),
    limits: z.object({
      maxAmount: z.number().int().openapi({ example: MAX_AMOUNT }),
      requestsPerMinute: z.number().int().openapi({ example: RATE_LIMIT_PER_MINUTE }),
    }),
  })
  .openapi('KeyInfo');

const AwardBodySchema = z
  .object({
    amount: z.number().int().min(1).max(MAX_AMOUNT).openapi({ example: 5 }),
    reason: z.string().trim().min(1).max(200).openapi({ example: 'Repaired a bridge' }),
    countsTowardTotal: z.boolean().default(true).openapi({ description: 'Also add the tokens to the all-time total (`totalTokens`).' }),
  })
  .openapi('AwardRequest');

const AwardResultSchema = UserSchema.extend({
  transactionId: z.string().uuid(),
  awarded: z.number().int().openapi({ description: 'Tokens actually added: less than requested only when capped.', example: 5 }),
  capped: z.boolean().openapi({ description: `True if the balance hit the ${MAX_BALANCE.toLocaleString('en-GB')} cap.`, example: false }),
}).openapi('AwardResult');
type AwardResult = z.infer<typeof AwardResultSchema>;

const RobloxIdParams = z.object({
  robloxId: z
    .string()
    .regex(ROBLOX_ID, 'must be a Roblox user ID')
    .openapi({ description: 'Roblox user ID (`Player.UserId`).', example: '1' }),
});

const security = [{ ApiKey: [] }];
const authErrors = {
  401: errorResponse('Missing, invalid or revoked API key (`missing_api_key`, `invalid_api_key`).'),
  429: errorResponse('Rate limit exceeded (`rate_limited`). Wait the number of seconds in `Retry-After`.'),
};

// ---- Routes ----

const meRoute = createRoute({
  method: 'get',
  path: '/me',
  tags: ['Key'],
  summary: 'Check your API key',
  description: 'Returns the key and its limits. Use it to test that the key works.',
  security,
  responses: {
    200: { description: 'The key.', content: { 'application/json': { schema: KeyInfoSchema } } },
    ...authErrors,
  },
});

const getUserRoute = createRoute({
  method: 'get',
  path: '/users/{robloxId}',
  tags: ['Balances'],
  summary: "Get a player's balance",
  security,
  request: { params: RobloxIdParams },
  responses: {
    200: { description: 'The player.', content: { 'application/json': { schema: UserSchema } } },
    400: errorResponse('Not a Roblox user ID (`invalid_request`).'),
    404: errorResponse('The Roblox account is not linked to an E&L member (`user_not_linked`).'),
    ...authErrors,
  },
});

const getUsersRoute = createRoute({
  method: 'get',
  path: '/users',
  tags: ['Balances'],
  summary: 'Get several balances at once',
  description: 'Look up everyone in a server with one request instead of one per player.',
  security,
  request: {
    query: z.object({
      robloxIds: z.string().openapi({ description: `Comma-separated Roblox user IDs, 1 to ${MAX_BATCH}.`, example: '1,156,261' }),
    }),
  },
  responses: {
    200: {
      description: 'Linked players, and the IDs that are not linked.',
      content: {
        'application/json': {
          schema: z.object({
            users: z.array(UserSchema),
            notLinked: z.array(z.string()).openapi({ example: ['261'] }),
          }),
        },
      },
    },
    400: errorResponse('Bad or too many IDs (`invalid_request`).'),
    ...authErrors,
  },
});

const leaderboardRoute = createRoute({
  method: 'get',
  path: '/leaderboard',
  tags: ['Balances'],
  summary: 'Top linked players by tokens',
  security,
  request: {
    query: z.object({
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(MAX_BATCH)
        .default(10)
        .openapi({ description: `1 to ${MAX_BATCH}.` }),
      sort: z
        .enum(['tokens', 'totalTokens'])
        .default('tokens')
        .openapi({ description: '`tokens` (current balance) or `totalTokens` (all-time earned).' }),
    }),
  },
  responses: {
    200: {
      description: 'The leaderboard, highest first.',
      content: {
        'application/json': {
          schema: z.object({
            sort: z.enum(['tokens', 'totalTokens']),
            entries: z.array(UserSchema.extend({ rank: z.number().int().openapi({ example: 1 }) })),
          }),
        },
      },
    },
    400: errorResponse('Bad `limit` or `sort` (`invalid_request`).'),
    ...authErrors,
  },
});

const awardRoute = createRoute({
  method: 'post',
  path: '/users/{robloxId}/tokens/award',
  tags: ['Awards'],
  summary: 'Award tokens to a player',
  description:
    'Adds tokens to the balance and, unless `countsTowardTotal` is false, to the all-time total. If the balance would pass the cap it stops at the cap and `capped` is true. Send an `Idempotency-Key` so retries never pay twice.',
  security,
  request: {
    params: RobloxIdParams,
    // Lowercase, because Hono validates headers by their lowercased names (HTTP header names ignore case).
    headers: z.object({
      'idempotency-key': z.string().min(1).max(128).optional().openapi({
        description:
          'Recommended. A unique string per award (e.g. `HttpService:GenerateGUID()`), reused when you retry. A repeat within 24 hours returns the first result instead of paying again.',
      }),
    }),
    body: { required: true, content: { 'application/json': { schema: AwardBodySchema } } },
  },
  responses: {
    200: {
      description: 'Tokens awarded.',
      headers: z.object({
        'Idempotent-Replayed': z
          .string()
          .optional()
          .openapi({ description: '`true` when this is the stored result of an earlier request with the same Idempotency-Key.' }),
      }),
      content: { 'application/json': { schema: AwardResultSchema } },
    },
    400: errorResponse('Bad body or header (`invalid_request`).'),
    404: errorResponse('The Roblox account is not linked to an E&L member (`user_not_linked`).'),
    409: errorResponse('A request with this Idempotency-Key is still being processed (`idempotency_conflict`). Retry shortly.'),
    422: errorResponse('This Idempotency-Key was already used for a different award (`idempotency_key_reused`).'),
    503: errorResponse(
      'Awards are paused by the E&L team (`awards_disabled`). Nothing was awarded; balance lookups still work. Do not retry in a loop.',
    ),
    ...authErrors,
  },
});

// ---- Helpers ----

function userView(user: UserData): z.infer<typeof UserSchema> {
  return { robloxId: user.robloxId!, tokens: user.tokens, totalTokens: user.totaltokens, totalJobs: user.totaljobs };
}

function notLinked(robloxId: string): ApiError {
  return new ApiError(404, 'user_not_linked', `Roblox user ${robloxId} has not linked their Discord account with the E&L bot.`);
}

async function award(key: ApiKey, robloxId: string, input: z.infer<typeof AwardBodySchema>, idemKey: string | undefined) {
  const fingerprint = JSON.stringify([robloxId, input.amount, input.reason, input.countsTowardTotal]);
  const transactionId = uuidv4();
  try {
    return await sequelize.transaction(async (transaction) => {
      // Claim the idempotency key first. A concurrent retry with the same key waits on the primary key until this
      // commits, then fails with a unique violation and replays the stored result below. If this rolls back (e.g. the
      // player is not linked), nothing is stored and a retry is evaluated afresh.
      if (idemKey) {
        await ApiIdempotency.create({ apiKeyId: key.id, idempotencyKey: idemKey, fingerprint, body: {} }, { transaction });
      }
      const user = await UserData.findOne({ where: { robloxId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!user) throw notLinked(robloxId);

      const before = user.tokens;
      const newTokens = Math.min(MAX_BALANCE, before + input.amount);
      const delta = newTokens - before;
      await user.update({ tokens: newTokens, totaltokens: user.totaltokens + (input.countsTowardTotal ? delta : 0) }, { transaction });
      await recordEvent(
        'tokens_awarded',
        {
          actorId: `api:${key.id}`,
          subjectId: user.userId,
          amount: delta,
          refId: transactionId,
          meta: {
            source: 'api',
            apiKey: key.name,
            reason: input.reason,
            requested: input.amount,
            countsTowardTotal: input.countsTowardTotal,
            robloxId,
          },
        },
        transaction,
      );
      const body: AwardResult = { transactionId, awarded: delta, capped: delta < input.amount, ...userView(user) };
      if (idemKey) {
        await ApiIdempotency.update({ body }, { where: { apiKeyId: key.id, idempotencyKey: idemKey }, transaction });
      }
      return { body, replayed: false, discordId: user.userId };
    });
  } catch (error) {
    if (!idemKey || !(error instanceof UniqueConstraintError)) throw error;
    const prior = await ApiIdempotency.findOne({ where: { apiKeyId: key.id, idempotencyKey: idemKey } });
    if (!prior) throw new ApiError(409, 'idempotency_conflict', 'A request with this Idempotency-Key is still running; retry shortly.');
    if (prior.fingerprint !== fingerprint) {
      throw new ApiError(422, 'idempotency_key_reused', 'This Idempotency-Key was already used for a different award.');
    }
    return { body: prior.body as AwardResult, replayed: true, discordId: null };
  }
}

async function logAward(key: ApiKey, discordId: string, reason: string, body: AwardResult) {
  if (!LOG_TRANSACTIONS || body.awarded === 0) return;
  const guild = container.client?.guilds.cache.get(GUILD_ID);
  if (!guild) return;
  const embed = elEmbed()
    .setTitle('Token API Award')
    .setDescription(`Awarded by API key **${key.name}**`)
    .addFields(
      { name: 'User', value: `<@${discordId}> (Roblox ${body.robloxId})`, inline: true },
      { name: 'Change', value: `+${body.awarded}${body.capped ? ' (capped)' : ''}`, inline: true },
      { name: 'New Balance', value: `${body.tokens}`, inline: true },
      { name: 'Reason', value: reason.slice(0, 1024) },
    )
    .setTimestamp();
  await sendToChannel(guild, CHANNELS.TRANSACTIONS, { embeds: [embed], allowedMentions: { parse: [] } }).catch((error) =>
    console.error('Failed to log API token award', error),
  );
}

// ---- Registration ----

export function registerRoutes(v1: OpenAPIHono<ApiEnv>) {
  v1.openapi(meRoute, (c) => {
    const key = c.get('apiKey');
    return c.json(
      {
        id: key.id,
        name: key.name,
        awardsEnabled: AWARDS_ENABLED,
        limits: { maxAmount: MAX_AMOUNT, requestsPerMinute: RATE_LIMIT_PER_MINUTE },
      },
      200,
    );
  });

  v1.openapi(getUserRoute, async (c) => {
    const { robloxId } = c.req.valid('param');
    const user = await UserData.findOne({ where: { robloxId } });
    if (!user) throw notLinked(robloxId);
    return c.json(userView(user), 200);
  });

  v1.openapi(getUsersRoute, async (c) => {
    const ids = [
      ...new Set(
        c.req
          .valid('query')
          .robloxIds.split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length === 0 || ids.length > MAX_BATCH)
      throw new ApiError(400, 'invalid_request', `robloxIds: pass 1 to ${MAX_BATCH} Roblox IDs.`);
    const bad = ids.find((id) => !ROBLOX_ID.test(id));
    if (bad) throw new ApiError(400, 'invalid_request', `robloxIds: "${bad.slice(0, 32)}" is not a Roblox user ID.`);
    const users = await UserData.findAll({ where: { robloxId: { [Op.in]: ids } } });
    const found = new Set(users.map((user) => user.robloxId));
    return c.json({ users: users.map(userView), notLinked: ids.filter((id) => !found.has(id)) }, 200);
  });

  v1.openapi(leaderboardRoute, async (c) => {
    const { limit, sort } = c.req.valid('query');
    const users = await UserData.findAll({
      where: { robloxId: { [Op.ne]: null } },
      order: [
        [sort === 'tokens' ? 'tokens' : 'totaltokens', 'DESC'],
        ['userId', 'ASC'],
      ],
      limit,
    });
    return c.json({ sort, entries: users.map((user, index) => ({ rank: index + 1, ...userView(user) })) }, 200);
  });

  v1.openapi(awardRoute, async (c) => {
    if (!AWARDS_ENABLED) throw new ApiError(503, 'awards_disabled', 'Token awards are paused by the E&L team. Nothing was awarded.');
    const key = c.get('apiKey');
    const { robloxId } = c.req.valid('param');
    const input = c.req.valid('json');
    const result = await award(key, robloxId, input, c.req.valid('header')['idempotency-key']);
    if (result.replayed) c.header('Idempotent-Replayed', 'true');
    else if (result.discordId) void logAward(key, result.discordId, input.reason, result.body);
    return c.json(result.body, 200);
  });
}

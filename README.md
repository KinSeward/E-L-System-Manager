# Engineering & Logistics bot

Discord bot for the E&L department: tokens, medals, logs, casino and Roblox verification.
Built with TypeScript, [Sapphire](https://sapphirejs.dev/) and discord.js, run with [Bun](https://bun.sh/).

## Running

```bash
bun install
cp .env.example .env   # then fill it in
bun run start          # or: bun run dev (restarts on file changes)
```

Other scripts: `bun run typecheck`, `bun run format`, `bun run db:sync` (create missing tables).

Slash commands are registered with Discord automatically when the bot starts.

## One-time setup

1. **Database (Supabase).** Create a project, copy the *Session pooler* connection string into `DATABASE_URL`.
   Tables are created on first start; browse them in Supabase's table editor. Row Level Security is
   enabled on every table so they are not readable through Supabase's public API.
2. **Roblox Open Cloud API key.** Create one at <https://create.roblox.com/dashboard/credentials> with
   group read and write access to the E&L group and user read access. Put it in `ROBLOX_CLOUD_KEY`.
3. **Roblox cookie (optional).** `ROBLOX_COOKIE` is only used to remove members from the Roblox group
   when they leave the Discord server, because Open Cloud has no call for that. Without it the bot asks
   HR to remove them by hand.
4. **Callisto Verify.** Roblox verification is done by the separate Callisto Verify service
   (`../callisto-verify`, served at `https://verify.callistoinnovations.com`), which every Callisto app shares. In that
   project, create a client for the bot and put what it prints in `VERIFY_API_KEY` and `VERIFY_WEBHOOK_SECRET`:
   `bun run client:create --name el-bot --scopes link:start,links:read,links:write --webhook http://127.0.0.1:<PORT>/hooks/verify`.
   `/logging verify` starts a verification there; the service then calls `POST /hooks/verify` on this bot (signed with
   the webhook secret), which stores `users.robloxId`, pays legacy tokens, syncs roles and updates the member's message.
   Members can also link, re-link or unlink at the verify site; the bot hears about those through the same webhook.
5. **Tunnel.** Point `el.callistoinnovations.com` (`LEGAL_HOST` and `API_HOST`) at this machine's `PORT`, for example
   with a Cloudflare Tunnel ingress rule to `http://localhost:<PORT>`. `verify.callistoinnovations.com` points at
   Callisto Verify, not at the bot.

### Migrating an existing database

Keep the old database connection in `DATABASE_URL` and put the destination connection in `NEW_DATABASE_URL`.
Install PostgreSQL client tools (`pg_dump` and `pg_restore`) at the same or a newer major version than the source.
Stop the bot before migrating. `bun run db:migrate` checks the source without writing; `bun run db:migrate --commit`
replaces matching objects in the destination's `public` schema and restores the source schema and data in one
transaction.

## Public token API

Roblox games can read token balances and award tokens over HTTP. The API is for the game's developers only and is
called from Roblox server scripts. It runs on the same web server as the legal pages, at
`https://el.callistoinnovations.com/api/v1` (the hostname is set by `API_HOST`; verify.* does not answer API calls).

- Docs: `https://el.callistoinnovations.com/api/docs` (Swagger UI, with a Luau module the game can copy) and
  `/api/openapi.json`. The OpenAPI document is generated from the zod schemas in `src/lib/api/routes.ts`, so adding
  or changing a route there updates the docs too.
- Players are identified by Roblox user ID. Only members who linked their account with `/logging verify` have a
  balance; anyone else gets `404 user_not_linked`.
- Keys: `/admin api-key create name:<game>` (admins and developers). The key is shown once in an ephemeral reply and
  only its hash is stored. `/admin api-key list` shows when each key was last used; `/admin api-key revoke` stops a
  key within 30 seconds. Every key can read balances and award tokens; there is no way to spend tokens through the API.
- Every award is recorded in `el_events` as `tokens_awarded` (actor `api:<key id>`, `meta.source = 'api'`) and posted
  to the transactions channel. Retries with the same `Idempotency-Key` header never pay twice.
- To pause awards temporarily without revoking the key, set `API_AWARDS_ENABLED=false` in `.env` and restart the bot.
  Balance lookups keep working; awards return `503 awards_disabled`. Set it back to `true` (or remove it) and restart
  to turn awards back on.
- Limits and options are the `API_*` variables in `.env.example`.

## Layout

- `src/index.ts` — entry point
- `src/commands/` — the slash commands (`/admin`, `/casino`, `/gif`, `/logging`, `/user`, `/mod`, `/shop`) and the
  "Select Image" message context menu. These only define the command and say which handler and precondition each
  subcommand uses.
- `src/features/` — what each subcommand does, one folder per command (`features/user` backs `/user`), plus
  `events/` for message-triggered behaviour such as FAQ replies
- `src/interaction-handlers/` — component handlers, split into `buttons/`, `modals/` and `select-menus/`. Sapphire
  names each handler after its filename, so filenames must be unique across these folders.
- `src/preconditions/` — who may run a subcommand (`ELMember`, `HROnly`, `AdminOnly`, `DeveloperOnly`). Add one to a
  subcommand with `preconditions: ['HROnly']`; the shared logic is in `src/lib/permissions.ts`.
- `src/listeners/` — Discord event listeners; `listeners/commands/` replies when a subcommand is denied or errors
- `src/lib/` — shared code:
  - `discord.ts` (channel, member and role helpers), `embeds.ts` (`elEmbed()` house-style embed), `permissions.ts`
  - `reviews/` — token log and build log review flow, duties and review button IDs
  - `panels/` — the application, verification and info panels
  - `roblox.ts` — every Roblox call (Open Cloud first, cookie only for exile)
  - `media/` — image processing for the image commands, ported from [esmBot](https://github.com/esmBot/esmBot)
    onto [sharp](https://sharp.pixelplumbing.com/) (libvips); `ops/` holds the caption, caption2 and watermark effects
  - `exams/`, `jobs/` (scheduled tasks), `web/` (legal pages, health and the Callisto Verify webhook), `api/` (public token API), `database/` (Postgres connection and models)
  - `constants.ts` — role, channel and group IDs; `config.ts` loads the files in `data/`
- `data/` — `config.json`, `rolebinds.json`, `medalroleids.json` (medal definitions and rank-to-role bindings) and
  `grouprolebinds.json` (one Discord role per extra Roblox group, any rank; entries with a blank `groupId`/`roleId`
  are ignored. Every synced role also requires membership in the main group, `MAIN_GROUP_ID` in `src/lib/constants.ts`)
- `assets/fonts/`, `assets/images/` — caption fonts, emoji font, fontconfig rules and speech bubble images
  (see `THIRD_PARTY_NOTICES.md`)

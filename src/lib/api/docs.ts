// The introduction shown at the top of the Swagger docs (/api/docs), including a Luau module for Roblox games.
import { API_HOSTS, MAX_AMOUNT, MAX_BALANCE, MAX_BATCH, RATE_LIMIT_PER_MINUTE } from './limits';

const luauModule = () => `\`\`\`lua
-- ModuleScript in ServerScriptService, named TokenApi. Server only: never require it from a LocalScript.
local HttpService = game:GetService("HttpService")

local BASE_URL = "https://${API_HOSTS[0]}/api/v1"
local API_KEY = HttpService:GetSecret("EL_TOKEN_API")

local TokenApi = {}

-- Errors worth retrying: the request never arrived, or the server was busy.
local RETRYABLE = { http_error = true, bad_response = true, rate_limited = true, internal_error = true }

local function request(method, path, body, idempotencyKey)
	local headers = { ["X-API-Key"] = API_KEY }
	if body then headers["Content-Type"] = "application/json" end
	if idempotencyKey then headers["Idempotency-Key"] = idempotencyKey end

	local ok, res = pcall(HttpService.RequestAsync, HttpService, {
		Url = BASE_URL .. path,
		Method = method,
		Headers = headers,
		Body = body and HttpService:JSONEncode(body) or nil,
	})
	if not ok then return nil, { code = "http_error", message = tostring(res) } end

	local decoded, data = pcall(HttpService.JSONDecode, HttpService, res.Body)
	if not decoded then return nil, { code = "bad_response", message = "HTTP " .. res.StatusCode } end
	if not res.Success then return nil, data.error end
	return data
end

-- { robloxId, tokens, totalTokens, totalJobs }, or nil and an error ({ code, message }).
function TokenApi.getBalance(userId)
	return request("GET", "/users/" .. userId)
end

-- { users = { ... }, notLinked = { "123", ... } } for up to ${MAX_BATCH} players at once.
function TokenApi.getBalances(userIds)
	return request("GET", "/users?robloxIds=" .. table.concat(userIds, ","))
end

-- Awards tokens, retrying up to 3 times. The same Idempotency-Key is reused on every retry, so the
-- player is paid once even if an earlier attempt went through but its response was lost.
function TokenApi.award(userId, amount, reason)
	local idempotencyKey = HttpService:GenerateGUID(false)
	local result, err
	for attempt = 1, 3 do
		result, err = request("POST", "/users/" .. userId .. "/tokens/award", { amount = amount, reason = reason }, idempotencyKey)
		if result or not RETRYABLE[err.code] then break end
		task.wait(attempt * 2)
	end
	return result, err
end

return TokenApi
\`\`\`

Using it from a server Script:

\`\`\`lua
local TokenApi = require(game:GetService("ServerScriptService").TokenApi)

local result, err = TokenApi.award(player.UserId, 5, "Repaired a bridge")
if result then
	print(player.Name .. " now has " .. result.tokens .. " tokens")
elseif err.code == "user_not_linked" then
	-- Tell the player to link their account in the E&L Discord with /logging verify
else
	warn("Token award failed: " .. err.code .. " " .. err.message)
end
\`\`\``;

export function apiDescription(): string {
  return [
    'Read E&L token balances and award tokens from a Roblox game. This API is for the game developers only.',
    '',
    '## Players',
    'Players are identified by their **Roblox user ID** (`Player.UserId`). Only members who have linked their Roblox account in the E&L Discord with `/logging verify` have a balance; anyone else returns `404 user_not_linked`.',
    '',
    '## Authentication',
    'Send your API key in the `X-API-Key` header (or `Authorization: Bearer <key>`). Keys are issued by the E&L bot developers. Use **Authorize** above to try the endpoints here.',
    '',
    '**Keep the key on the server.** Store it in Roblox Secrets (Game Settings → Security → Secrets, name `EL_TOKEN_API`, domain `' +
      API_HOSTS[0] +
      '`), turn on **Allow HTTP Requests**, and call the API only from server Scripts. Never put the key in a LocalScript or in a ModuleScript under ReplicatedStorage: anyone could read it and award themselves tokens.',
    '',
    '## Limits',
    `- ${RATE_LIMIT_PER_MINUTE} requests per minute per key, shared by all your game servers (see the \`X-RateLimit-*\` headers; a \`429\` has \`Retry-After\`).`,
    `- At most ${MAX_AMOUNT} tokens per award. Balances are capped at ${MAX_BALANCE.toLocaleString('en-GB')}.`,
    `- Batch lookups and the leaderboard take up to ${MAX_BATCH} players.`,
    '- The E&L team can pause awards. While paused, awards return `503 awards_disabled` and nothing is awarded; balance lookups keep working. `GET /me` shows `awardsEnabled`.',
    '',
    "Every award is recorded and posted to the E&L transactions channel under your key's name. Tokens are virtual and have no real-world value; do not sell them or trade them for Robux.",
    '',
    '## Retries',
    'Roblox HTTP requests sometimes time out after the server has already done the work. Send an `Idempotency-Key` header (e.g. `HttpService:GenerateGUID()`) with each award and reuse it when you retry: a repeat returns the first result with `Idempotent-Replayed: true` instead of paying again.',
    '',
    '## Errors',
    'Every error is JSON: `{ "error": { "code": "user_not_linked", "message": "..." } }`. Branch on `code`; `message` is for logs.',
    '',
    '## Luau example',
    luauModule(),
  ].join('\n');
}

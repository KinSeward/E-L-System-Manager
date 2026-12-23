// Entry point: prepares the database and Roblox credentials, starts the verification web server, logs in to Discord.
// Commands (src/commands) and listeners (src/listeners) are loaded automatically by Sapphire.
import 'dotenv/config';
import '@sapphire/plugin-subcommands/register';
import { SapphireClient } from '@sapphire/framework';
import { GatewayIntentBits } from 'discord.js';
import { initDatabase } from './lib/database/connections';
import './lib/database/models';
import { configureRoblox } from './lib/roblox';
import { startWebServer } from './lib/web/server';

const client = new SapphireClient({
  // Load pieces (commands, listeners) from next to this file. Bun runs the TypeScript directly.
  baseUserDirectory: __dirname,
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildVoiceStates],
});

configureRoblox();
await initDatabase();
startWebServer();
await client.login(process.env.DISCORD_TOKEN);

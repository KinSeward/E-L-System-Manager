// Posts the verification panel without starting the bot: bun src/scripts/postVerifyPanel.ts [channelId]
// The buttons are handled by the running bot, so it must be on a version that includes verifyPanel.ts.
import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { CHANNELS } from '../lib/constants';
import { verifyPanelMessage } from '../lib/panels/verifyPanel';

const channelId = process.argv[2] ?? CHANNELS.VERIFICATION;
const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error('DISCORD_TOKEN is not set');

const { components, flags } = verifyPanelMessage();
const rest = new REST().setToken(token);
const message = (await rest.post(Routes.channelMessages(channelId), {
  body: { components: components!.map((c) => ('toJSON' in c ? c.toJSON() : c)), flags },
})) as { id: string; channel_id: string };
console.log(`Posted verification panel ${message.id} in channel ${message.channel_id}`);

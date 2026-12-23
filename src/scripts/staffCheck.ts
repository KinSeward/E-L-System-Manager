// Runs the read-only main-group Staff tracker now instead of waiting for the daily 14:00 job: records who gained or
// lost Staff since the last run (for the Staff Promotions dashboard) and posts any changes to the transactions
// channel. Changes no Roblox ranks. Safe while the bot is running. The run is recorded in job_runs.
//
//   bun run staff:check
import 'dotenv/config';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { addStaffDepartmentColumn } from '../lib/database/connections';
import { StaffTracker } from '../lib/database/models';
import { runJob } from '../lib/jobs/runJob';
import { recordStaffChanges } from '../lib/mainStaff';
import { configureRoblox } from '../lib/roblox';

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error('DISCORD_TOKEN is not set');

configureRoblox();
await StaffTracker.sync(); // creates el_staff if the bot has never started with this version
await addStaffDepartmentColumn(); // and adds the department column if el_staff is older

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
await client.login(token);
await new Promise<void>((resolve) => (client.isReady() ? resolve() : client.once(Events.ClientReady, () => resolve())));

const guild = await client.guilds.fetch(GUILD_ID);
console.log(`Checking main-group Staff for ${guild.name}...`);
await runJob('main-staff', async () => {
  await recordStaffChanges(guild);
})();
console.log('Done. Any changes are in the transactions channel.');

await client.destroy();
process.exit(0);

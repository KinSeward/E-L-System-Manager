import { Listener } from '@sapphire/framework';
import { Events } from 'discord.js';
import type { Client } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { startScheduledJobs } from '../lib/jobs/scheduled';
import { startHealthChecks } from '../lib/health';

export class ReadyListener extends Listener<typeof Events.ClientReady> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: Events.ClientReady, once: true });
  }

  public async run(client: Client<true>) {
    const guild = await client.guilds.fetch(GUILD_ID);
    startScheduledJobs(guild);
    startHealthChecks();
    console.log(`Ready! Logged in as ${client.user.username}`);
  }
}

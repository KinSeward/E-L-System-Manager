import { Listener } from '@sapphire/framework';
import { Events } from 'discord.js';
import type { GuildMember, PartialGuildMember } from 'discord.js';
import { CHANNELS, ROLES } from '../lib/constants';
import { sendToChannel } from '../lib/discord';
import { recordEvent } from '../lib/events';

export class GuildMemberUpdateListener extends Listener<typeof Events.GuildMemberUpdate> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberUpdate });
  }

  public run(olduser: GuildMember | PartialGuildMember, newuser: GuildMember) {
    const hadRole = olduser.roles.cache.some((role) => role.id === ROLES.NITRO_BOOSTER);
    const hasRole = newuser.roles.cache.some((role) => role.id === ROLES.NITRO_BOOSTER);

    if (!hadRole && hasRole) {
      void recordEvent('nitro_boost', { subjectId: newuser.user.id });
      sendToChannel(newuser.guild, CHANNELS.BOOSTS, { content: `User <@${newuser.user.id}> has boosted the server! 🎉` });
      newuser
        .send(
          `🎉 Thank you for choosing to boost the Engineering & Logistics Discord Server! 🎉\n You'll find access to your perks has been given automatically, and you'll receive your 250 tokens on the 1st of the next month.`,
        )
        .catch(() => console.log(`User has DMs disabled`));
    }
  }
}

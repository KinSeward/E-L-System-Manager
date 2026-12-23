import { Listener } from '@sapphire/framework';
import { Events } from 'discord.js';
import type { GuildMember, PartialGuildMember } from 'discord.js';
import { CHANNELS, ROLES } from '../lib/constants';
import { UserData } from '../lib/database/models';
import { sendToChannel } from '../lib/discord';
import { recordEvent } from '../lib/events';
import { exile, getRankInGroup } from '../lib/roblox';

type LeaveOutcome = 'not_el' | 'unverified' | 'not_in_group' | 'kicked' | 'kick_failed';

export class GuildMemberRemoveListener extends Listener<typeof Events.GuildMemberRemove> {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberRemove });
  }

  public async run(member: GuildMember | PartialGuildMember) {
    const outcome = await this.handle(member);
    // joinedAt is null for uncached partial members.
    const daysInServer = member.joinedAt ? Math.floor((Date.now() - member.joinedAt.getTime()) / 86_400_000) : null;
    await recordEvent('member_left', { subjectId: member.id, meta: { outcome, daysInServer } });
  }

  private async handle(member: GuildMember | PartialGuildMember): Promise<LeaveOutcome> {
    if (!member.roles.cache.some((role) => role.id === ROLES.EL)) {
      sendToChannel(member.guild, CHANNELS.TRANSACTIONS, { content: `<@${member.id}> has left the server.` });
      return 'not_el';
    }

    const name = member.nickname || member.displayName;
    // The Roblox account comes from the member's verified link, not from their nickname.
    const robloxId = (await UserData.findByPk(member.id))?.robloxId ?? null;
    if (robloxId === null) {
      sendToChannel(member.guild, CHANNELS.TRANSACTIONS, {
        content: `<@${member.id}> has left the server. They never verified, so check the E&L group by hand, display name: ${name}.`,
      });
      return 'unverified';
    }

    const playerRank = await getRankInGroup(robloxId).catch((err) => {
      console.log(`Error getting player rank: ${err}`);
      return undefined;
    });
    if (playerRank === 0) {
      sendToChannel(member.guild, CHANNELS.TRANSACTIONS, {
        content: `<@${member.id}> has left the server. They were not in the E&L group, display name: ${name}.`,
      });
      return 'not_in_group';
    }

    if (playerRank !== undefined && (await exile(robloxId))) {
      sendToChannel(member.guild, CHANNELS.TRANSACTIONS, {
        content: `<@${member.id}> has left the server and been kicked from the E&L group, display name: ${name}.`,
      });
      return 'kicked';
    }
    sendToChannel(member.guild, CHANNELS.TRANSACTIONS, {
      content: `<@${member.id}> has left the server but could NOT be kicked from the E&L group automatically. Please remove them by hand: https://www.roblox.com/users/${robloxId}/profile (display name: ${name}).`,
    });
    return 'kick_failed';
  }
}

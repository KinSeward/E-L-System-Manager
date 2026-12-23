import type { GuildMember } from 'discord.js';
import { isDeveloper, MemberPrecondition } from '../lib/permissions';

/** User is one of DEVELOPER_USER_IDS. */
export class DeveloperOnlyPrecondition extends MemberPrecondition {
  protected override readonly denial = 'This command is limited to the bot developers.';

  protected allows(member: GuildMember) {
    return isDeveloper(member.id);
  }
}

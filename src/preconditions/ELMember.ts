import type { GuildMember } from 'discord.js';
import { isEL, MemberPrecondition } from '../lib/permissions';

/** Member has the E&L role. */
export class ELMemberPrecondition extends MemberPrecondition {
  protected allows(member: GuildMember) {
    return isEL(member);
  }
}

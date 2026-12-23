import type { GuildMember } from 'discord.js';
import { isHR, MemberPrecondition } from '../lib/permissions';

/** Member has the HR role. */
export class HROnlyPrecondition extends MemberPrecondition {
  protected allows(member: GuildMember) {
    return isHR(member);
  }
}

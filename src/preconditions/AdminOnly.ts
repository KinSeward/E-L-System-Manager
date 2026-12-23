import type { GuildMember } from 'discord.js';
import { isAdmin, MemberPrecondition } from '../lib/permissions';

/** Member has one of ADMIN_ROLE_IDS. */
export class AdminOnlyPrecondition extends MemberPrecondition {
  protected allows(member: GuildMember) {
    return isAdmin(member);
  }
}

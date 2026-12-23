import { Precondition } from '@sapphire/framework';
import type { ChatInputCommandInteraction, GuildMember } from 'discord.js';
import { ADMIN_ROLE_IDS, DEVELOPER_USER_IDS, ROLES } from './constants';

export const NO_PERMISSION = 'You do not have permission to use this command.';

export function hasAnyRole(member: GuildMember, roleIds: readonly string[]): boolean {
  return member.roles.cache.some((role) => roleIds.includes(role.id));
}

export const isEL = (member: GuildMember) => member.roles.cache.has(ROLES.EL);
export const isHR = (member: GuildMember) => member.roles.cache.has(ROLES.HR);
export const isAdmin = (member: GuildMember) => hasAnyRole(member, ADMIN_ROLE_IDS);
export const isDeveloper = (userId: string) => DEVELOPER_USER_IDS.includes(userId);

/**
 * Base for the role preconditions in src/preconditions. Subclasses say who passes; a denial's message is sent
 * back to the member by src/listeners/commands/chatInputSubcommandDenied.ts.
 */
export abstract class MemberPrecondition extends Precondition {
  protected abstract allows(member: GuildMember): boolean;
  protected readonly denial: string = NO_PERMISSION;

  public override chatInputRun(interaction: ChatInputCommandInteraction) {
    return interaction.inCachedGuild() && this.allows(interaction.member) ? this.ok() : this.error({ message: this.denial });
  }
}

declare module '@sapphire/framework' {
  interface Preconditions {
    ELMember: never;
    HROnly: never;
    AdminOnly: never;
    DeveloperOnly: never;
  }
}

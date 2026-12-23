import { ContainerBuilder, EmbedBuilder, MessageFlags, TextDisplayBuilder } from 'discord.js';
import type { Guild, Role, User } from 'discord.js';
import { grouprolebinds, rolebinds } from '../../lib/config';
import { MAIN_GROUP_ID, MAIN_GROUP_MIN_RANK, ROLES } from '../../lib/constants';
import { TraineeTicker, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, type GuildRepliableInteraction, requireRole } from '../../lib/discord';
import { getGroupRanks, getRankInGroup, getRobloxUser } from '../../lib/roblox';

// <<<----------- NEEDS TO BE SET BACK TO true ONCE THE BOT IS UPDATED AND TESTED
// While this is false, /user update always answers "You do not have permission to do this."
const UPDATE_ENABLED = true as boolean;

export async function update(interaction: GuildCommandInteraction) {
  let canRun = UPDATE_ENABLED;
  if (interaction.options.getUser('user') && !interaction.member.roles.cache.some((role) => role.id === ROLES.HR)) {
    // HR Role ID (1269329264734375988))
    canRun = false;
  }
  if (canRun === true) {
    await updateMember(interaction, interaction.options.getUser('user') || interaction.user, false);
  } else {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply(`You do not have permission to do this.`);
  }
}

export interface RoleSyncResult {
  robloxName: string;
  added: Role[];
  removed: Role[];
  meetsMainRank: boolean;
}

const JOIN_MAIN_GROUP = `be at least Intern in the main group (https://www.roblox.com/communities/${MAIN_GROUP_ID}) to get your roles.`;

// Syncs a member's nickname and rank roles with a Roblox account. Used by /user update and by the verification panel,
// which runs it straight after a successful Roblox link so the member never has to press a second button.
export async function syncMemberRoles(guild: Guild, userId: string, robloxId: string | number): Promise<RoleSyncResult> {
  const rbxPlayer = await getRobloxUser(robloxId);
  const playerRank = await getRankInGroup(robloxId);
  const groupRanks = await getGroupRanks(robloxId);
  const meetsMainRank = (groupRanks.get(MAIN_GROUP_ID) ?? 0) >= MAIN_GROUP_MIN_RANK;
  const member = await guild.members.fetch(userId);

  member.setNickname(rbxPlayer.name).catch((err) => {
    console.log(`Error setting nickname: ${err}`);
  });

  const neededRoles = meetsMainRank ? (rolebinds[String(playerRank)] ?? []) : [];
  const removeRoles = rolebinds['Remove'] ?? [];

  const toRemove = removeRoles.filter((id) => !neededRoles.includes(id) && member.roles.cache.has(id)).map((id) => requireRole(guild, id));
  const toAdd = neededRoles.filter((id) => !member.roles.cache.has(id)).map((id) => requireRole(guild, id));

  for (const bind of grouprolebinds) {
    const inGroup = meetsMainRank && groupRanks.has(bind.groupId);
    const hasRole = member.roles.cache.has(bind.roleId);
    if (inGroup && !hasRole) toAdd.push(requireRole(guild, bind.roleId));
    if (!inGroup && hasRole) toRemove.push(requireRole(guild, bind.roleId));
  }

  const removed: Role[] = [];
  const added: Role[] = [];
  await Promise.all([
    ...toRemove.map((role) =>
      member.roles.remove(role).then(
        () => removed.push(role),
        (err) => console.log(`Error removing role ${role.name}: ${err}`),
      ),
    ),
    ...toAdd.map((role) =>
      member.roles.add(role).then(
        () => added.push(role),
        (err) => console.log(`Error adding role ${role.name}: ${err}`),
      ),
    ),
  ]);

  if (added.some((role) => role.name === 'Trainee')) {
    const ttdb = await TraineeTicker.findOne({ where: { userId } });
    if (!ttdb) await TraineeTicker.create({ userId, robloxId: String(robloxId) });
  }

  return { robloxName: rbxPlayer.name, added, removed, meetsMainRank };
}

export function syncResultContainer(result: RoleSyncResult, extra = ''): ContainerBuilder {
  const list = (roles: Role[]) => (roles.length ? roles.map((role) => `<@&${role.id}>`).join(', ') : 'None');
  const lines = [
    `## Welcome to Engineering & Logistics, ${result.robloxName}`,
    result.meetsMainRank ? `You're verified and your roles are up to date.` : `You're verified, but you need to ${JOIN_MAIN_GROUP}`,
    ``,
    `**Added roles:** ${list(result.added)}`,
    `**Removed roles:** ${list(result.removed)}`,
  ];
  if (extra) lines.push(``, extra);
  return new ContainerBuilder().setAccentColor(0xa77a2a).addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
}

async function updateMember(interaction: GuildRepliableInteraction, playerProfile: User, ephemeral: boolean) {
  await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  await interaction.editReply({ content: `<a:loading:1361778653788110979> Updating account...` });
  const [db] = await UserData.findOrCreate({ where: { userId: playerProfile.id } });
  if (db.robloxId === null) {
    await interaction.editReply(`You need to verify your account first.`);
    return;
  }

  const result = await syncMemberRoles(interaction.guild, playerProfile.id, db.robloxId);
  const addedRoles = result.added.map((role) => role.name).join(', ');
  const removedRoles = result.removed.map((role) => role.name).join(', ');
  const content = result.meetsMainRank
    ? `Welcome to Engineering & Logistics, ${result.robloxName}`
    : `${result.robloxName} is below Intern in the main group. They need to ${JOIN_MAIN_GROUP}`;
  if (addedRoles === '' && removedRoles === '') {
    await interaction.editReply(content);
  } else {
    const updateEmbed = new EmbedBuilder()
      .setColor(`#A77A2A`)
      .addFields(
        { name: `Added Roles`, value: addedRoles || `None`, inline: true },
        { name: `Removed Roles`, value: removedRoles || `None`, inline: true },
      );
    await interaction.editReply({ content, embeds: [updateEmbed] });
  }
}

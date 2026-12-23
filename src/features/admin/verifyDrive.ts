import { MessageFlags } from 'discord.js';
import { type GuildCommandInteraction } from '../../lib/discord';
import {
  VERIFY_DRIVE_DAYS,
  cancelVerifyDrive,
  findUnverifiedElMembers,
  getOpenDrive,
  pingVerifyDrive,
  startVerifyDrive,
} from '../../lib/verifyDrive';

const ts = (date: Date) => `<t:${Math.floor(date.getTime() / 1000)}:F> (<t:${Math.floor(date.getTime() / 1000)}:R>)`;

export async function startDrive(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await startVerifyDrive(interaction.guild, interaction.user.id);
  if (!result.ok) {
    await interaction.editReply(result.message);
    return;
  }
  await interaction.editReply(
    `${result.unverified} unverified E&L members got <@&${result.drive.unverifiedRoleId}>. Nobody has been pinged and the countdown hasn't started.\n` +
      `The role keeps updating every hour. When you're ready, run \`/admin verify-drive ping\` to ping them and start the ${VERIFY_DRIVE_DAYS}-day countdown.`,
  );
}

/** /admin verify-drive ping: pings the Unverified role; the first ping starts the countdown. */
export async function pingDrive(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await pingVerifyDrive(interaction.guild, interaction.user.id);
  if (!result.ok) {
    await interaction.editReply(result.message);
    return;
  }
  const pinged =
    result.unverified > 0
      ? `Pinged ${result.unverified} unverified E&L members in the verification channel.`
      : 'Every E&L member is verified, so nobody was pinged.';
  const countdown = result.startedCountdown
    ? `\nThe ${VERIFY_DRIVE_DAYS}-day countdown has started: pings every 12 hours, DMs in the last 24 hours, and a Confirm / Cancel preview at the deadline, ${ts(result.drive.deadline)}. Nothing is removed until an admin confirms.`
    : `\nThe 12-hour pings carry on from this one. Deadline: ${ts(result.drive.deadline)}.`;
  await interaction.editReply(pinged + countdown);
}

/** /admin verify-drive status */
export async function driveStatus(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const drive = await getOpenDrive();
  if (!drive) {
    await interaction.editReply('No verification drive is running.');
    return;
  }
  const unverified = await findUnverifiedElMembers(interaction.guild);
  const state =
    drive.status === 'staged'
      ? 'Role given, not pinged yet. Run `/admin verify-drive ping` to start the countdown'
      : drive.status === 'active'
        ? 'Running'
        : drive.status === 'awaiting_confirm'
          ? 'Deadline reached, waiting for an admin to confirm the removal preview'
          : 'Removing members now';
  await interaction.editReply(
    `**Verification drive** (started by <@${drive.startedBy}>)\n` +
      `- Status: ${state}\n` +
      `- Deadline: ${drive.status === 'staged' ? 'not set until the first ping' : ts(drive.deadline)}\n` +
      `- Unverified E&L members right now: **${unverified.length}**\n` +
      `- Last ping: ${drive.lastPingAt ? ts(drive.lastPingAt) : 'never'}\n` +
      `- Final DMs: ${drive.warnedAt ? `sent ${ts(drive.warnedAt)}` : 'not sent yet'}`,
  );
}

/** /admin verify-drive cancel */
export async function cancelDrive(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const drive = await getOpenDrive();
  if (!drive) {
    await interaction.editReply('No verification drive is running.');
    return;
  }
  if (drive.status === 'running') {
    await interaction.editReply('The removal is already in progress and cannot be cancelled.');
    return;
  }
  await cancelVerifyDrive(interaction.guild, drive);
  await interaction.editReply('Verification drive cancelled and the Unverified role deleted. Nobody was removed.');
}

import { EmbedBuilder, MessageFlags } from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { CHANNELS } from '../../lib/constants';
import { TempRole } from '../../lib/database/models';
import { type GuildCommandInteraction, requireMember, requireRole, sendToChannel } from '../../lib/discord';
import { recordEvent } from '../../lib/events';

//--tempRole

export async function tempRole(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.options.getUser('user', true);
  const keyIdGenerated = uuidv4();
  const role = requireRole(interaction.guild, interaction.options.getString('role', true));
  var duration = interaction.options.getInteger('duration', true);
  if (duration > 365) {
    duration = 365;
  } // Max duration is 365 days
  if (duration < 1) {
    duration = 1;
  } // Min duration is 1 day

  //--
  const dbCheck = await TempRole.findOne({ where: { userId: playerProfile.id, role: role.id } });
  if (dbCheck) {
    await TempRole.destroy({ where: { userId: playerProfile.id, role: role.id } });
  } // Delete the old entry if it exists
  const db = await TempRole.create({ keyId: keyIdGenerated, userId: playerProfile.id, role: role.id, duration: duration });
  const virtuser = requireMember(interaction.guild, playerProfile.id);
  const virtrole = requireRole(interaction.guild, role.id);
  await virtuser.roles.add(virtrole); // Add the role to the user
  void recordEvent('temp_role_granted', {
    actorId: interaction.user.id,
    subjectId: playerProfile.id,
    refId: db.keyId,
    meta: { role: role.id, roleName: role.name, days: duration },
  });
  const temproleEmbed = new EmbedBuilder()
    .setColor(`#A77A2A`)
    .setTitle(`Temporary Role Granted`)
    .setDescription(`Action performed by <@${interaction.user.id}>`)
    .addFields({ name: `Role`, value: `${role.name}`, inline: true }, { name: `Duration`, value: `${duration} days`, inline: true })
    .setFooter({ text: `E&L | System Manager - Steel Hearts, Work Never Ends` })
    .setTimestamp();
  await sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
    content: `Temporary Role given to <@${playerProfile.id}>`,
    embeds: [temproleEmbed],
  }); // E&L Token Transactions Channel ID (1274037246663725126)
  await interaction.editReply(`Temporary Role Assigned`);
}

import { EmbedBuilder, MessageFlags } from 'discord.js';
import { rolebinds } from '../../lib/config';
import { CHANNELS, ROLES } from '../../lib/constants';
import { Suspended, UserData } from '../../lib/database/models';
import { type GuildCommandInteraction, requireMember, requireRole, sendToChannel } from '../../lib/discord';
import { recordEvent } from '../../lib/events';
import { getRankInGroup, setRank } from '../../lib/roblox';

// The whole body of this command was commented out in the JavaScript version, so /mod suspend
// did nothing (Discord shows "The application did not respond"). The implementation is kept
// compiling behind this switch so it can be turned back on deliberately.
const SUSPEND_ENABLED = true as boolean;

export async function suspend(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!SUSPEND_ENABLED) {
    await interaction.editReply('This command is currently disabled.');
    return;
  }

  const playerProfile = interaction.options.getUser('user', true);
  let duration = interaction.options.getInteger('duration', true);
  if (duration > 365) {
    duration = 365;
  } // Max duration is 365 days
  if (duration < 1) {
    duration = 1;
  } // Min duration is 1 day

  // Set up the database records
  const maindb = await UserData.findOne({ where: { userId: playerProfile.id } }).catch((err) => {
    console.log(`Error getting main database: ${err}`);
    return null;
  });
  if (maindb) {
    const dbCheck = await Suspended.findOne({ where: { userId: playerProfile.id } });
    const robloxId = maindb.robloxId;
    if (robloxId === null) throw new Error(`User ${playerProfile.id} is not verified`);
    if (dbCheck) {
      await Suspended.destroy({ where: { userId: playerProfile.id } });
    } // Delete the old entry if it exists
    // Create new suspended entry
    const playerRank = await getRankInGroup(robloxId).catch((err) => {
      console.log(`Error getting player rank: ${err}`);
      return undefined;
    });
    if (playerRank !== undefined && playerRank > 6) {
      await interaction.editReply(`User cannot be suspended through this command!`);
      return;
    } // Trainee rank
    await Suspended.create({ userId: playerProfile.id, robloxId: maindb.robloxId, previousrank: playerRank, duration: duration });
    void recordEvent('member_suspended', {
      actorId: interaction.user.id,
      subjectId: playerProfile.id,
      meta: { days: duration, previousRank: playerRank ?? null },
    });
    //
    setRank(robloxId, 1).catch((err) => {
      console.log(`Error setting player rank: ${err}`);
    }); // Set to Suspended rank
    const virtuser = requireMember(interaction.guild, playerProfile.id);
    const removeRoles = rolebinds['Remove'];
    await interaction.editReply(`<a:loading:1361778653788110979> Suspending User...`);
    removeRoles.forEach((role) => {
      const virtrole = requireRole(interaction.guild, role);
      if (virtuser.roles.cache.some((role) => role.id === virtrole.id)) {
        virtuser.roles.remove(virtrole).catch((err) => {
          console.log(`Error removing role: ${err}`);
        });
      }
    });
    const susrole = requireRole(interaction.guild, ROLES.SUSPENDED);
    await virtuser.roles.add(susrole).catch((err) => {
      console.log(`Error adding role: ${err}`);
    }); // Add the suspended role
    await virtuser
      .send(`You have been suspended from Engineering & Logistics for ${duration} days.`)
      .catch(() => console.log(`User has DMs disabled`));
    // Create the suspended log
    const suspendEmbed = new EmbedBuilder()
      .setColor(`#A77A2A`)
      .setTitle(`User Suspended`)
      .setDescription(`Action performed by <@${interaction.user.id}>`)
      .addFields({ name: `Duration`, value: `${duration} days`, inline: true })
      .setFooter({ text: `E&L | System Manager - Steel Hearts, Work Never Ends` })
      .setTimestamp();
    sendToChannel(interaction.guild, CHANNELS.TRANSACTIONS, {
      content: `The following user was suspended <@${playerProfile.id}>`,
      embeds: [suspendEmbed],
    });
    await interaction.editReply({ content: `<@${playerProfile.id}> was successfully suspended` });
  } else {
    await interaction.editReply(`You do not have permission to use this command.`);
  }
}

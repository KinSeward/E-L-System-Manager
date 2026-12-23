import { MessageFlags } from 'discord.js';
import { getMedal, roleids } from '../../lib/config';
import { Medal } from '../../lib/database/models';
import { type GuildCommandInteraction, requireMember, requireRole } from '../../lib/discord';

//

export async function fetchmedal(interaction: GuildCommandInteraction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const playerProfile = interaction.user;
  const virtuser = requireMember(interaction.guild, playerProfile.id);
  const rawmedalstring = interaction.options.getString('medal');
  if (rawmedalstring) {
    const medal = rawmedalstring.split(';');
    const db = await Medal.findOne({ where: { userId: playerProfile.id, medal: medal[1] } });
    if (db) {
      await roleids.forEach((role) => {
        const virtrole = requireRole(interaction.guild, role);
        if (virtuser.roles.cache.some((role) => role.id === virtrole.id)) {
          virtuser.roles.remove(virtrole).catch((err) => {
            console.log(`Error removing role: ${err}`);
          });
        }
      });
      const addrole = requireRole(interaction.guild, getMedal(medal[0], medal[1]).roleid);
      if (!virtuser.roles.cache.some((role) => role.id === addrole.id)) {
        virtuser.roles.add(addrole).catch((err) => {
          console.log(`Error adding role: ${err}`);
        });
      }
      await interaction.editReply(`Medal fetched`);
    } else {
      await interaction.editReply(`You do not have this medal`);
    }
  } else {
    await roleids.forEach((role) => {
      const virtrole = requireRole(interaction.guild, role);
      if (virtuser.roles.cache.some((role) => role.id === virtrole.id)) {
        virtuser.roles.remove(virtrole).catch((err) => {
          console.log(`Error removing role: ${err}`);
        });
      }
    });
    await interaction.editReply(`Medal removed`);
  }
}

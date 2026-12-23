import { EmbedBuilder, MessageFlags } from 'discord.js';
import { v4 as uuidv4 } from 'uuid';
import { CHANNELS, ROLES } from '../../lib/constants';
import { adjustTokens } from '../../lib/balances';
import { sequelize } from '../../lib/database/connections';
import { TempRole } from '../../lib/database/models';
import { type GuildCommandInteraction, requireMember, requireRole, sendToChannel } from '../../lib/discord';
import { recordEvent } from '../../lib/events';

//--purchase

const rolecost: Record<string, number> = {
  [ROLES.IMAGE_PERMS]: 15,
  [ROLES.HIGH_STAKES]: 50,
};

export async function purchase(interaction: GuildCommandInteraction) {
  const subcommand = interaction.options.getSubcommand();
  //
  if (subcommand === `unique-perms`) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await interaction.editReply('Processing purchase <a:loading:1570923021416538153>');
    const updateReply = (content: string) =>
      interaction.editReply(content).catch((error) => console.error('Failed to update purchase reply', error));

    // E&L Role ID (1213878454865502258)
    const playerProfile = interaction.member;
    const keyIdGenerated = uuidv4();
    const role = requireRole(interaction.guild, interaction.options.getString('role', true));
    let duration = interaction.options.getInteger('duration', true);
    if (duration > 365) {
      duration = 365;
    } // Max duration is 365 days
    const price = Object.hasOwn(rolecost, role.id) ? rolecost[role.id] : undefined;
    if (price === undefined || duration <= 0) {
      await updateReply('That role or duration is not valid.');
      return;
    }
    const cost = duration * price;
    //--
    // Check, charge and record in one locked transaction, so two purchases at once can't both pass the checks.
    const outcome = await sequelize.transaction(async (transaction) => {
      // Prevent overriding an old entry
      const existing = await TempRole.findOne({ where: { userId: playerProfile.id, role: role.id }, transaction });
      if (existing) return { status: 'owned' as const };
      const charge = await adjustTokens(playerProfile.id, -cost, {}, transaction);
      if (!charge.ok) return { status: 'funds' as const };
      await TempRole.create({ keyId: keyIdGenerated, userId: playerProfile.id, role: role.id, duration: duration }, { transaction });
      await recordEvent(
        'tokens_spent',
        {
          actorId: playerProfile.id,
          subjectId: playerProfile.id,
          amount: cost,
          refId: keyIdGenerated,
          meta: { item: 'temp_role', role: role.id, roleName: role.name, duration },
        },
        transaction,
      );
      return { status: 'bought' as const, newTokens: charge.after };
    });
    if (outcome.status === 'owned') {
      await updateReply('You already have this role!');
    } else if (outcome.status === 'funds') {
      await updateReply('You do not have the funds for this!');
    } else {
      const virtuser = requireMember(interaction.guild, playerProfile.id);
      const virtrole = requireRole(interaction.guild, role.id);
      // Paid for already; if Discord refuses the role, say so rather than failing silently. The temprole job keeps the
      // entry, so staff can add the role by hand.
      const roleAdded = await virtuser.roles
        .add(virtrole)
        .then(() => true)
        .catch((error) => {
          console.error(`Failed to add purchased role ${role.id} to ${playerProfile.id}`, error);
          return false;
        });
      const temproleEmbed = new EmbedBuilder()
        .setColor(`#A77A2A`)
        .setTitle(`Temporary Role Bought`)
        .setDescription(`Action performed by <@${playerProfile.id}>${roleAdded ? '' : '\n**The role could not be added; please add it by hand.**'}`)
        .addFields(
          { name: `Role`, value: `${role.name}`, inline: true },
          { name: `Duration`, value: `${duration} days`, inline: true },
          { name: `Cost`, value: `${cost} tokens`, inline: true },
          { name: `New Token Amount`, value: `${outcome.newTokens} tokens`, inline: true },
        )
        .setFooter({ text: `E&L | System Manager - Steel Hearts, Work Never Ends` })
        .setTimestamp();
      await sendToChannel(interaction.guild, CHANNELS.SHOP_LOG, { embeds: [temproleEmbed] }).catch((error) =>
        console.error('Failed to log role purchase', error),
      );
      await updateReply(roleAdded ? 'Unique Permissions Bought' : 'Purchase recorded, but the role could not be added. Staff have been told.');
    }
  }
}

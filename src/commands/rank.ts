import { Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly, type GuildCommandInteraction } from '../lib/discord';
import { UserData } from '../lib/database/models';
import { getRankInGroup, setRank } from '../lib/roblox';

async function rank(interaction: GuildCommandInteraction) {
  // If the user is a developer:
  if (!interaction.memberPermissions?.has('Administrator')) {
    await interaction.reply({
      content: 'You do not have permission to use this command.',
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const member = interaction.options.getUser('user', true);
  const targetRank = interaction.options.getInteger('rank', true);
  if (targetRank < 1 || targetRank > 255) {
    await interaction.editReply('Rank must be between 1 and 255.');
    return;
  }

  try {
    const user = await UserData.findByPk(member.id);
    if (!user?.robloxId) {
      await interaction.editReply('That Discord user does not have a linked Roblox account.');
      return;
    }

    const currentRank = await getRankInGroup(user.robloxId);
    if (currentRank === targetRank) {
      await interaction.editReply(`That Roblox account is already at rank ${targetRank}. Choose a different rank to test a change.`);
      return;
    }

    await setRank(user.robloxId, targetRank);
    console.info(
      `Temporary /rank test: developer ${interaction.user.id} changed Roblox user ${user.robloxId} from rank ${currentRank} to ${targetRank}`,
    );
    await interaction.editReply(`Rank change succeeded: <@${member.id}> moved from rank ${currentRank} to rank ${targetRank}.`);
  } catch (error) {
    console.error(`Temporary /rank test failed for Discord user ${member.id}`, error);
    const message = error instanceof Error ? error.message : 'Unknown Roblox API error';
    await interaction.editReply(`Rank change failed: ${message}`);
  }
}

export class RankCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: 'rank', preconditions: ['DeveloperOnly'] });
  }

  public override registerApplicationCommands(registry: Command.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('rank')
          .setDescription('Temporary developer-only test for Roblox group rank changes.')
          .setContexts(InteractionContextType.Guild)
          .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
          .addUserOption((option) => option.setName('user').setDescription('Linked Discord member to rank').setRequired(true))
          .addIntegerOption((option) =>
            option
              .setName('rank')
              .setDescription('Target rank number in the Roblox group')
              .setMinValue(1)
              .setMaxValue(255)
              .setRequired(true),
          ),
      { guildIds: [GUILD_ID] },
    );
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return guildOnly(rank)(interaction);
  }
}
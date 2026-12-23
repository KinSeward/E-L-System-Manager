import { Subcommand } from '@sapphire/plugin-subcommands';
import { InteractionContextType, PermissionFlagsBits } from 'discord.js';
import type { SlashCommandSubcommandBuilder } from 'discord.js';
import { GUILD_ID } from '../lib/constants';
import { guildOnly } from '../lib/discord';
import { caption } from '../features/gif/caption';
import { caption2 } from '../features/gif/caption2';
import { speechbubble } from '../features/gif/speechbubble';
import { addMediaOptions, allowedFonts } from '../lib/media/mediaCommand';

export class GifCommand extends Subcommand {
  public constructor(context: Subcommand.LoaderContext, options: Subcommand.Options) {
    super(context, {
      ...options,
      name: 'gif',
      subcommands: [
        { name: 'caption', chatInputRun: guildOnly(caption) },
        { name: 'caption2', chatInputRun: guildOnly(caption2) },
        { name: 'speechbubble', chatInputRun: guildOnly(speechbubble) },
      ],
    });
  }

  public override registerApplicationCommands(registry: Subcommand.Registry) {
    registry.registerChatInputCommand(
      (builder) =>
        builder
          .setName('gif')
          .setDescription('Edit images and GIFs.')
          .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
          .setContexts(InteractionContextType.Guild)
          .addSubcommand((subcommand) =>
            addMediaOptions(subcommand.setName('caption').setDescription('Adds a caption to an image'), { textParam: true })
              .addBooleanOption((option) => option.setName('noegg').setDescription('Disable... something. Not saying what it is though.'))
              .addStringOption((option) =>
                option
                  .setName('font')
                  .setDescription('Specify the font you want to use (default: futura)')
                  .addChoices(allowedFonts.map((font) => ({ name: font, value: font }))),
              ),
          )
          .addSubcommand((subcommand) =>
            addMediaOptions(subcommand.setName('caption2').setDescription('Adds a bottom caption/tag list to an image'), {
              textParam: true,
              textOptional: true,
            })
              .addBooleanOption((option) =>
                option.setName('top').setDescription('Put the caption on the top of an image instead of the bottom'),
              )
              .addStringOption((option) =>
                option
                  .setName('font')
                  .setDescription('Specify the font you want to use (default: helvetica)')
                  .addChoices(allowedFonts.map((font) => ({ name: font, value: font }))),
              ),
          )
          .addSubcommand((subcommand) =>
            addMediaOptions(subcommand.setName('speechbubble').setDescription('Adds a speech bubble to an image'), {})
              .addBooleanOption((option) => option.setName('alpha').setDescription('Make the top of the speech bubble transparent'))
              .addBooleanOption((option) => option.setName('flip').setDescription('Flips the speech bubble'))
              .addBooleanOption((option) => option.setName('bottom').setDescription('Puts the speech bubble on the bottom of the image'))
              .addNumberOption((option) =>
                option
                  .setName('scale')
                  .setDescription('A multiplier to resize the speech bubble (0.01 is smallest, 1.0 is largest, default is 0.2)')
                  .setMinValue(0.01)
                  .setMaxValue(1.0),
              ),
          ),
      { guildIds: [GUILD_ID] },
    );
  }
}

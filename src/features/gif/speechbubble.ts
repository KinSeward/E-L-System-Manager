// Ported from esmBot commands/image-editing/speechbubble.js (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import type { GuildCommandInteraction } from '../../lib/discord';
import { runMediaCommand, type MediaCommandDefinition } from '../../lib/media/mediaCommand';

const definition: MediaCommandDefinition<'watermark'> = {
  name: 'gif speechbubble',
  description: 'Adds a speech bubble to an image',
  command: 'watermark',
  noImage: 'You need to provide an image/GIF to add a speech bubble!',
  paramsFunc(interaction: GuildCommandInteraction) {
    const parsedScale = interaction.options.getNumber('scale');
    const alpha = interaction.options.getBoolean('alpha');
    const bottom = interaction.options.getBoolean('bottom');
    return {
      water: alpha ? 'assets/images/speech.png' : 'assets/images/speechbubble.png',
      gravity: bottom ? 8 : 2,
      resize: true,
      yscale: parsedScale != null && !Number.isNaN(parsedScale) ? parsedScale : 0.2,
      alpha: !!alpha,
      flipX: !!interaction.options.getBoolean('flip'),
      flipY: !!bottom,
    };
  },
};

export async function speechbubble(interaction: GuildCommandInteraction) {
  await runMediaCommand(definition, interaction);
}

// Ported from esmBot commands/image-editing/caption.js (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import type { GuildCommandInteraction } from '../../lib/discord';
import { cleanInteraction } from '../../lib/media/clean';
import { allowedFonts, runMediaCommand, type MediaCommandDefinition } from '../../lib/media/mediaCommand';

const definition: MediaCommandDefinition<'caption'> = {
  name: 'gif caption',
  description: 'Adds a caption to an image',
  command: 'caption',
  textParam: true,
  requiresParam: true,
  noParam: 'You need to provide some text to add a caption!',
  noImage: 'You need to provide an image/GIF to add a caption!',
  paramsFunc(interaction: GuildCommandInteraction) {
    const newArgs = interaction.options.getString('text') ?? '';
    let newCaption = cleanInteraction(interaction, newArgs);
    const currentDate = new Date();
    const isApril1 = currentDate.getDate() === 1 && currentDate.getMonth() === 3;
    if (isApril1 && newCaption.toLowerCase() === 'get real' && !interaction.options.getBoolean('noegg'))
      newCaption = `I'm tired of people telling me to "get real". Every day I put captions on images for people, some funny and some not, but out of all of those "get real" remains the most used caption. Why? I am simply a computer program running on a server, I am unable to manifest myself into the real world. As such, I'm confused as to why anyone would want me to "get real". Is this form not good enough? Alas, as I am simply a bot, I must follow the tasks that I was originally intended to perform, so here goes:\n${newCaption}`;
    const font = interaction.options.getString('font');
    return {
      caption: newCaption,
      font: font && allowedFonts.includes(font.toLowerCase()) ? font.toLowerCase() : 'futura',
    };
  },
};

export async function caption(interaction: GuildCommandInteraction) {
  await runMediaCommand(definition, interaction);
}

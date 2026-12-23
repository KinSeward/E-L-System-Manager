// Ported from esmBot commands/image-editing/caption2.js (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import type { GuildCommandInteraction } from '../../lib/discord';
import { cleanInteraction } from '../../lib/media/clean';
import { allowedFonts, runMediaCommand, type MediaCommandDefinition } from '../../lib/media/mediaCommand';

const words = [
  'me irl',
  'dank',
  'follow my second account @esmBot_',
  '2016',
  'meme',
  'wholesome',
  'reddit',
  'instagram',
  'twitter',
  'facebook',
  'fortnite',
  'minecraft',
  'relatable',
  'gold',
  'funny',
  'template',
  'hilarious',
  'memes',
  'deep fried',
  '2020',
  'leafy',
  'pewdiepie',
];

const definition: MediaCommandDefinition<'captionTwo'> = {
  name: 'gif caption2',
  description: 'Adds a bottom caption/tag list to an image',
  command: 'captionTwo',
  textParam: true,
  textOptional: true,
  noParam: 'You need to provide some text to add a caption!',
  noImage: 'You need to provide an image/GIF to add a caption!',
  paramsFunc(interaction: GuildCommandInteraction) {
    const newArgs = interaction.options.getString('text');
    const font = interaction.options.getString('font');
    return {
      caption: newArgs?.trim()
        ? cleanInteraction(interaction, newArgs)
        : words
            .sort(() => 0.5 - Math.random())
            .slice(0, Math.floor(Math.random() * words.length + 1))
            .join(' '),
      top: !!interaction.options.getBoolean('top'),
      font: font && allowedFonts.includes(font.toLowerCase()) ? font.toLowerCase() : 'helvetica',
    };
  },
};

export async function caption2(interaction: GuildCommandInteraction) {
  await runMediaCommand(definition, interaction);
}

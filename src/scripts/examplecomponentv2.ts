import 'dotenv/config';
import {
  Client,
  GatewayIntentBits,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from 'discord.js';

// Example data (replace with real values when testing)
const playerId = '471040217030328320';
const playerAvatar = 'a_1234567890abcdef'; // replace with real avatar hash if you want a real image
const location = 'RCP';
const furtherinf = 'Built some stuff';
const evidence = 'https://cdn.discordapp.com/embed/avatars/0.png'; // replace with real image URL

function buildBuildLogContainer() {
  const avatarURL = `https://cdn.discordapp.com/avatars/${playerId}/${playerAvatar}.png?size=128`;

  return new ContainerBuilder()
    .setAccentColor(0xa77a2a)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent('## Build Log Submitted'),
          new TextDisplayBuilder().setContent(`Action performed by <@${playerId}>`),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarURL).setDescription(playerId)),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**Location**\n${location}`),
      new TextDisplayBuilder().setContent(`**Further Information**\n${furtherinf}`),
    )
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(evidence)))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**Expected token gain**: 10`),
      new TextDisplayBuilder().setContent('-# E&L | System Manager - Steel Hearts, Work Never Ends'),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('acceptbl').setLabel('Accept Build Log').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('denybl').setLabel('Deny Build Log').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('threadbl').setLabel('Open Thread').setStyle(ButtonStyle.Secondary),
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('edit_tokens').setLabel('Edit Amount').setStyle(ButtonStyle.Secondary),
      ),
    );
}

async function main() {
  const token = process.env.DISCORD_TOKEN;
  if (!token) {
    console.error('DISCORD_TOKEN is missing. Add it to your .env file.');
    process.exit(1);
  }

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  client.once('ready', async () => {
    console.log(`Logged in as ${client.user?.tag}`);

    try {
      const channel = await client.channels.fetch('1570116710302883910');
      if (!channel || !channel.isTextBased() || channel.isDMBased()) {
        console.error('Channel not found or is not a text channel.');
        process.exit(1);
      }

      const container = buildBuildLogContainer();

      await channel.send({
        components: [container],
        flags: MessageFlags.IsComponentsV2,
      });

      console.log('✅ Components V2 Build Log message sent successfully!');
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      client.destroy();
      process.exit(0);
    }
  });

  await client.login(token);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

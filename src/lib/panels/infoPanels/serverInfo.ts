import { join } from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from 'discord.js';
import { examStartId } from '../applicationPanel';
import { CHANNELS } from '../../constants';
import type { InfoPanel } from './index';
import type { PanelBlock } from './pack';

// The server-info panel: Callisto moderation notice, reporting, server rules, the Information Hub and booster perks.
// Replaces the old webhook embeds. Edit the text here and run /admin panel-update in the channel to apply it.

const ACCENT = 0xa77a2a;
const CALLISTO_ICON = 'https://cdn.discordapp.com/emojis/1550458769010331688.webp?size=64';

const LINKS = {
  CALLISTO_INVITE: 'https://discord.gg/altezpi',
  CALLISTO_RULES: 'https://discord.com/channels/1204450808444231730/1204451529206276108',
  EL_SUPPORT: 'https://discord.com/channels/1204054562311512084/1569064221709439106',
  CALLISTO_SUPPORT: 'https://discord.com/channels/1207919107651928065/1351177264414588930',
  DISCORD_TOS: 'https://discord.com/terms',
  TRELLO: 'https://trello.com/b/0nFFXRYx/pi-engineering-logistics-handbook-revamp',
  INTERDEPARTMENTAL: 'https://discord.gg/6twZN7b9E',
} as const;

const text = (...lines: string[]) => new TextDisplayBuilder().setContent(lines.join('\n'));
const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

/** Images are kept in ./assets: the original Discord attachment links expire. */
function image(fileName: string, description: string) {
  const file = new AttachmentBuilder(join(__dirname, 'assets', fileName), { name: fileName, description });
  const gallery = new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL(`attachment://${fileName}`).setDescription(description),
  );
  return { file, gallery };
}

/** A container whose text sits beside the Callisto icon. */
function callistoNotice(...lines: string[]): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(text(...lines))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(CALLISTO_ICON).setDescription('Callisto Innovations')),
    );
}

function callisto(): PanelBlock {
  return {
    container: callistoNotice(
      `## [Callisto Innovations](${LINKS.CALLISTO_INVITE})`,
      `All departmental servers are moderated by the Callisto Innovations Moderation Team. Please refer to the [server-rules](${LINKS.CALLISTO_RULES}) within the main server to find our official list of rules, upon joining this department you have automatically agreed to adhere to said rules.`,
    ),
  };
}

function reporting(): PanelBlock {
  return {
    container: callistoNotice(
      `## Reporting Rules Breakers`,
      `If you wish to report an E&L member for violating rules, you must submit a ticket in official E&L Support: [here](${LINKS.EL_SUPPORT})`,
      ``,
      `If you wish to report a member of another department or those who violate Callisto Innovations rules, submit your report through [Support Server](${LINKS.CALLISTO_SUPPORT})`,
      ``,
      `Do not contact departmental supervisors directly regarding server-rule violation reports.`,
    ),
  };
}

function rules(): PanelBlock {
  const banner = image('rules-banner.png', 'Engineering & Logistics banner');
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addMediaGalleryComponents(banner.gallery)
    .addTextDisplayComponents(text(`## Engineering & Logistics. “Steel Hearts, Work Never Ends”`))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### General Rules`,
        `• **Adhere to Discord’s Terms of Service (TOS):** All members must comply with [Discord’s Terms of Service](${LINKS.DISCORD_TOS})`,
        `• **Follow Department Regulations:** All E&L members must follow official E&L regulations and instructions posted in the department Trello and Discord.`,
        `• **Stay Professional:** Maintain professional behavior during all your department activities and duties.`,
        `• **Profile Pictures:** Offensive or inappropriate profile pictures are not allowed.`,
        `• **Illegal Activities:** Engaging in or promoting illegal activities is strictly prohibited.`,
        `• **Respect and Decency:** Treat everyone with respect. Harassment, discrimination, and harmful behavior will not be tolerated.`,
        `• **No Advertising:** Advertising of any kind is not permitted.`,
        `• **Zero Tolerance for Toxicity:** Toxic behavior, slandering, or insulting any group, server, or individual is forbidden.`,
        `• **Drama-Free Zone:** Do not engage in or discuss drama or slander against others.`,
        `• **Respect Chain of Command:** Follow instructions from higher-ranking E&L members and do not ignore their correct orders.`,
        `• **No Abuse of Permissions:** Do not misuse department roles, permissions, or access for personal benefit.`,
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Text Chat Rules`,
        `• **No Spamming:** Avoid spamming, flooding, or excessive use of emojis or capital letters.`,
        `• **Content Standards:** Do not post inappropriate or offensive content, including sexually explicit, suggestive, NSFW, or illegal material.`,
        `• **Privacy Matters:** Do not share personal or sensitive information about yourself or others.`,
        `• **No Suspicious Links:** Sharing suspicious or malicious links is strictly prohibited.`,
        `• **Language:** Keep all conversations in English.`,
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Voice Chat Rules`,
        `• **Follow Chat Rules:** All chat rules apply to voice chats as well.`,
        `• **No Disruptions:** Avoid using voice changers or playing loud, disruptive audio.`,
        `• **Manage Background Noise:** Mute yourself if you have unavoidable background noise.`,
        `• **Do Not Interrupt:** Avoid interrupting activity leaders or other members when they are giving important instructions.`,
      ),
    );
  return { container, files: [banner.file] };
}

function informationHub(): PanelBlock {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(
      text(
        `# 🎓 Information Hub`,
        `Welcome to the E&L Information Hub. Here you can find important department documents, exams, databases, and server links.`,
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Documentation & Databases`,
        `**Engineering & Logistics Trello**`,
        `• Official source for department rules, regulations, duties, and procedures.`,
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('E&L Trello').setURL(LINKS.TRELLO),
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Important Servers`,
        `**Interdepartmental Server**`,
        `• Access to important interdepartmental communications that brings together IR, G&R, and E&L.`,
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Interdepartmental Server').setURL(LINKS.INTERDEPARTMENTAL),
      ),
    );
  return { container };
}

function boosterPerks(): PanelBlock {
  const picture = image('booster-perks.png', 'Server Booster Perks');
  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      text(
        `## Server Booster Perks`,
        `• 200 Tokens a Month + 10% for every month you are boosted for (does not contribute to your total tokens), rewarded on the 1st date of each month.`,
        `• Image Permissions.`,
        `• Exclusive Role.`,
        `• Exclusive Booster-Only channel.`,
      ),
    )
    .addMediaGalleryComponents(picture.gallery);
  return { container, files: [picture.file] };
}

function engineeringExams(): PanelBlock {
  const banner = image('trainee-exam.png', 'Trainee Exam Banner');
  const container = new ContainerBuilder()
    .addSeparatorComponents(divider())
    .setAccentColor(ACCENT)
    .addMediaGalleryComponents(banner.gallery)
    .addTextDisplayComponents(
      text(
        `## Engineering Exams`,
        `Complete the exam for your current rank to progress through the Logistics ranks.`,
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Trainee Exam`,
        `**Progression:** Trainee → Junior Logistics Technician`,
        `• Press the button below and the exam will be sent to your DMs.`,
        `• Make sure you are verified and your DMs are open before starting.`,
      ),
    )
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(
      text(
        `### Specialist Logistics Exam`,
        `**Progression:** Logistics Technician → Specialist Logistics Technician`,
        `• Requires 1,000 total tokens earned. Scenario-based questions, sent to your DMs like the Trainee Exam.`,
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(examStartId('trainee')).setLabel('Trainee Exam').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(examStartId('specialist')).setLabel('Specialist Logistics Exam').setStyle(ButtonStyle.Success),
      ),
    );
  return { container, files: [banner.file] };
}

export const serverInfoPanel: InfoPanel = {
  id: 'server-info',
  label: 'Server info (rules + Information Hub)',
  defaultChannelId: CHANNELS.INFORMATION,
  // Add, remove or reorder blocks freely: they are packed into as few messages as Discord allows. Set
  // `newMessage: true` on a block to force it to start a new message.
  blocks: () => [callisto(), reporting(), rules(), { ...informationHub(), newMessage: true }, boosterPerks(), engineeringExams()],
};

// Port of esmBot's MediaCommand (src/classes/mediaCommand.ts) and the reply flow of invokeCommand (src/utils/invoke.ts)
// onto discord.js slash commands (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import {
  MessageFlags,
  PermissionFlagsBits,
  type InteractionReplyOptions,
  type Message,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import type { GuildCommandInteraction } from '../discord';
import { maxFileSize, isEmpty } from './clean';
import { pendingCommands, runningCommands, selectedImages, type MediaMeta } from './collections';
import mediaDetect from './detect';
import { runMediaJob, type MediaCommandName, type MediaJobs, type MediaParams } from './runner';
import { format, imageStrings, noAttachFiles } from './strings';

/** MediaCommand.allowedFonts */
export const allowedFonts = ['futura', 'impact', 'helvetica', 'arial', 'roboto', 'noto', 'times', 'comic sans ms', 'ubuntu'];

export interface MediaCommandDefinition<C extends MediaCommandName = MediaCommandName> {
  /** The slash command name (also used in the re-run prompt). */
  name: string;
  description: string;
  /** The media job to run; also the output file name, as in esmBot. */
  command: C;
  /** Adds the text option (MediaCommand.addTextParam). */
  textParam?: boolean;
  requiresParam?: boolean;
  textOptional?: boolean;
  noImage: string;
  noParam?: string;
  paramsFunc(interaction: GuildCommandInteraction): MediaJobs[C];
}

type RunResult = string | (InteractionReplyOptions & { flags?: MessageFlags.Ephemeral }) | undefined;

/**
 * Adds esmBot's media options in order: text, image, link, togif, spoiler, ephemeral.
 * The parent command and subcommand name/description are configured by the caller.
 */
export function addMediaOptions(builder: SlashCommandSubcommandBuilder, def: Pick<MediaCommandDefinition, 'textParam' | 'textOptional'>) {
  if (def.textParam) {
    builder.addStringOption((option) =>
      option.setName('text').setDescription('The text to put on the image').setMaxLength(4096).setRequired(!def.textOptional),
    );
  }
  builder
    .addAttachmentOption((option) => option.setName('image').setDescription('An image/GIF attachment'))
    .addStringOption((option) => option.setName('link').setDescription('An image/GIF URL'))
    .addBooleanOption((option) => option.setName('togif').setDescription('Force GIF output'))
    .addBooleanOption((option) => option.setName('spoiler').setDescription('Attempt to send output as a spoiler'))
    .addBooleanOption((option) => option.setName('ephemeral').setDescription('Attempt to send output as an ephemeral/temporary response'));
  return builder;
}

/** `${noImage} ${tip}`, the reply when no image could be found. */
function noImageMessage(def: MediaCommandDefinition, interaction: GuildCommandInteraction) {
  const user = interaction.client.user;
  return `${def.noImage} ${format(imageStrings.tip, { name: user.globalName ?? user.username })}`;
}

async function run(def: MediaCommandDefinition, interaction: GuildCommandInteraction): Promise<{ result: RunResult; success: boolean }> {
  const fail = (result: RunResult) => ({ result, success: false });
  const userId = interaction.user.id;

  if (!interaction.appPermissions.has(PermissionFlagsBits.AttachFiles)) return fail(noAttachFiles);

  const timestamp = interaction.createdAt;
  // check if this command has already been run in this channel with the same arguments, and we are awaiting its result
  // if so, don't re-run it
  const running = runningCommands.get(userId);
  if (running && running.getTime() - timestamp.getTime() < 5000) {
    return fail(imageStrings.slowDown);
  }

  const ephemeral = interaction.options.getBoolean('ephemeral') ?? false;
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
  }

  // before awaiting the command result, add this command to the set of running commands
  runningCommands.set(userId, timestamp);
  pendingCommands.delete(userId);

  try {
    const spoiler = interaction.options.getBoolean('spoiler') ?? false;
    const sizeLimit = interaction.attachmentSizeLimit ?? maxFileSize(interaction.guild);
    const canUseSelection = !interaction.options.getAttachment('image') && !interaction.options.getString('link');
    const rememberPending = () => {
      if (canUseSelection) {
        pendingCommands.set(userId, { cmdName: def.name, rerun: () => runMediaCommand(def, interaction) });
      }
    };

    let selection: MediaMeta | undefined;
    if (canUseSelection) {
      selection = selectedImages.get(userId);
    }
    const media =
      selection && !selection.result
        ? [selection]
        : await mediaDetect(interaction.client, interaction.appPermissions, undefined, interaction).catch((e: Error) => {
            if (e.name === 'AbortError' || e.name === 'TimeoutError') return imageStrings.timeout;
            if (selection) return [] as MediaMeta[];
            throw e;
          });
    if (typeof media === 'string') return fail(media);
    if (selection && selection.result) {
      media.push(selection);
    }
    if (media.length === 0) {
      rememberPending();
      return fail(noImageMessage(def, interaction));
    }
    selectedImages.delete(userId);

    if (def.requiresParam) {
      const text = interaction.options.getString('text')?.trim() ?? '';
      if (!text || isEmpty(text)) {
        return fail(def.noParam ?? imageStrings.noParam);
      }
    }

    const mediaParams = {
      cmd: def.command,
      params: {
        togif: !!interaction.options.getBoolean('togif'),
        ...def.paramsFunc(interaction),
      },
      inputs: media,
      spoiler,
    } as MediaParams;

    try {
      const result = await runMediaJob(mediaParams);
      const buffer = result.buffer;
      const type = result.type;
      if (type === 'large') return fail(imageStrings.large);
      if (type === 'frames') return fail(imageStrings.frames);
      if (type === 'small') return fail(imageStrings.small);
      if (type === 'avis') return fail(imageStrings.animatedAVIF);
      if (type === 'unknown') return fail(imageStrings.unknown);
      if (type === 'noresult') return fail(imageStrings.noResult);
      if (type === 'ratelimit') return fail(imageStrings.ratelimit);
      if (type === 'nocmd') return fail(imageStrings.nocmd);
      if (type === 'noanim') return fail(imageStrings.noanim);
      if (type === 'nomedia') {
        rememberPending();
        return fail(noImageMessage(def, interaction));
      }
      if (type === 'empty' || buffer.length === 0) return fail(imageStrings.empty);

      const flags = ephemeral ? MessageFlags.Ephemeral : undefined;
      const file = {
        attachment: buffer,
        name: `${spoiler || result.spoiler ? 'SPOILER_' : ''}${def.command}.${type}`,
      };
      if (buffer.length > sizeLimit) {
        // esmBot can upload oversized results to its own temp file host; this bot has none.
        return { result: { content: imageStrings.noTempServer, flags: MessageFlags.Ephemeral }, success: true };
      }
      return { result: { files: [file], flags }, success: true };
    } catch (e) {
      const errString = String(e);
      if (errString.includes('media_not_working')) return fail(imageStrings.notWorking);
      if (errString.includes('Request ended prematurely due to a closed connection')) return fail(imageStrings.tryAgain);
      if (errString.includes('image_pixel_limit')) return fail(imageStrings.pixelLimit);
      if (errString.includes('media_job_killed') || errString.includes('Timeout')) return fail(imageStrings.tooLong);
      if (errString.includes('No available servers')) return fail(imageStrings.noServers);
      throw e;
    }
  } finally {
    runningCommands.delete(userId);
  }
}

/** Stores the sent image so the user's next command can use it (MediaCommand.finalize). */
function finalize(interaction: GuildCommandInteraction, res?: Message) {
  const attachment = res?.attachments.first();
  if (!attachment) return;
  const path = new URL(attachment.proxyURL);
  path.searchParams.set('animated', 'true');
  selectedImages.set(interaction.user.id, {
    path: path.toString(),
    spoiler: attachment.spoiler,
    result: true,
  });
}

/** Runs a media command and sends its result or error, like esmBot's invokeCommand. */
export async function runMediaCommand(def: MediaCommandDefinition, interaction: GuildCommandInteraction): Promise<void> {
  try {
    const { result, success } = await run(def, interaction);
    const ephemeral = !success || !!interaction.options.getBoolean('ephemeral');
    // The interaction is always acknowledged by now, so replies are follow-ups: the first one fills in the deferred
    // reply, and a re-run from "Select Image" posts a new message.
    let res: Message | undefined;
    if (typeof result === 'string') {
      res = await interaction.followUp({ content: result, flags: ephemeral ? MessageFlags.Ephemeral : undefined });
    } else if (typeof result === 'object') {
      res = await interaction.followUp(result);
    }
    finalize(interaction, res);
  } catch (error) {
    console.error(`Failed to handle /${def.name}`, error);
    const content = 'An error occurred while processing this command. Please try again later.';
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}

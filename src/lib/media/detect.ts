// Port of esmBot src/utils/mediadetect.ts onto discord.js (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import {
  ComponentType,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
  type MessageSnapshot,
  type PermissionsBitField,
  type TopLevelComponent,
} from 'discord.js';
import type { MediaMeta } from './collections';

const tenorURLs = ['tenor.com', 'www.tenor.com'];
const giphyURLs = ['giphy.com', 'www.giphy.com', 'i.giphy.com'];
const giphyMediaURLs = [
  // there could be more of these
  'media.giphy.com',
  'media0.giphy.com',
  'media1.giphy.com',
  'media2.giphy.com',
  'media3.giphy.com',
  'media4.giphy.com',
];
const klipyURLs = ['klipy.com'];
const gifdexURLs = ['gifdex.net'];

const combined = [...tenorURLs, ...giphyURLs, ...giphyMediaURLs, ...klipyURLs, ...gifdexURLs];

const providerUrls = ['https://tenor.co', 'https://tenor.com', 'https://giphy.com', 'https://klipy.com'];

const discordRegex = /\w+\.discordapp\.(com|net)$/;
const attachmentRegex = /^\/(?:ephemeral-)?attachments\/\d+\/\d+\//;

type KlipyMediaObject = { url: string; width: number; height: number; size: number };
type KlipyMediaTypes = {
  gif: KlipyMediaObject;
  webp: KlipyMediaObject;
  jpg: KlipyMediaObject;
  mp4: KlipyMediaObject;
  webm: KlipyMediaObject;
};
type KlipyResponse = {
  result: boolean;
  errors?: { message: string[] };
  data: { data: { file: { hd: KlipyMediaTypes; md: KlipyMediaTypes; sm: KlipyMediaTypes; xs: KlipyMediaTypes } }[] };
};

const tenorRegex = /^https:\/\/media\d?\.tenor\.com(?:\/m)?\/([\w-%]+)\/[\w-%]+\.gif$/;

type MessageLike = Message | MessageSnapshot;

/**
 * Gets proper media paths.
 */
async function getMedia(media: string, media2: string, spoiler = false, client?: Client): Promise<MediaMeta | undefined> {
  let mediaURL: URL;
  try {
    mediaURL = new URL(media);
  } catch {
    return;
  }
  if (!mediaURL.host) return;
  if (mediaURL.protocol !== 'http:' && mediaURL.protocol !== 'https:') return;
  const payload: MediaMeta = {
    path: media,
    spoiler,
  };
  const url2 = new URL(media2);
  const host = url2.host;
  if (combined.includes(host)) {
    if (tenorURLs.includes(host) && url2.pathname.startsWith('/view/')) {
      if (mediaURL.hostname === 'media.tenor.com') {
        // if we have an existing media link, we can extract the ID from it and mess with it a little to get a GIF
        const id = mediaURL.pathname.split('/')[1];
        payload.path = `https://c.tenor.com/${id.substring(0, id.length - 2) + 'AC'}/tenor.gif`;
      } else {
        if (!url2.pathname.endsWith('.gif')) url2.pathname += '.gif';

        const redirectReq = await fetch(url2, { method: 'HEAD', redirect: 'manual' });
        if (redirectReq.status !== 301 && redirectReq.status !== 302) return;

        const redirect = redirectReq.headers.get('location');
        if (!redirect) return;

        // format it into a "proper" raw link
        const match = tenorRegex.exec(redirect);
        if (!match) return;
        payload.path = `https://c.tenor.com/${match[1]}/tenor.gif`;
      }
    } else if (klipyURLs.includes(host)) {
      if (!process.env.KLIPY || process.env.KLIPY === '') return;
      if (!media2.includes('klipy.com/gifs/')) return;

      const id = url2.pathname.replace('/gifs/', '');
      const data = await fetch(`https://api.klipy.com/api/v1/${process.env.KLIPY}/gifs/items?slugs=${id}`);
      if (data.status === 429) return;

      const json = (await data.json()) as KlipyResponse;
      if (json.errors) throw AggregateError(json.errors.message);
      if (json.data.data.length === 0) return;

      payload.path = json.data.data[0].file.hd.gif.url;
    } else if (giphyURLs.includes(host)) {
      // Can result in an HTML page instead of a WEBP
      payload.path = `https://media0.giphy.com/media/${media2.split('/')[4].split('-').pop()}/giphy.webp`;
    } else if (giphyMediaURLs.includes(host)) {
      payload.path = `https://media0.giphy.com/media/${media2.split('/')[4]}/giphy.webp`;
    } else if (gifdexURLs.includes(host)) {
      // technically any atproto blob CDN/proxy could work here
      // (or even fetching the original data from the uploader's PDS!),
      // we're just using gifdex's proxy for now for simplicity's sake
      const split = media2.split('/');
      payload.path = `https://media.gifdex.net/media/gif/${split[4]}/${split[6].split(':')[1]}.webp`;
    }
  } else {
    if (discordRegex.test(mediaURL.host)) {
      if (mediaURL.pathname.match(attachmentRegex) && client && isAttachmentExpired(mediaURL)) {
        const refreshed = (await client.rest.post('/attachments/refresh-urls', {
          body: { attachment_urls: [media] },
        })) as { refreshed_urls: { original: string; refreshed: string }[] };
        mediaURL = new URL(refreshed.refreshed_urls[0].refreshed);
      }
      mediaURL.searchParams.set('animated', 'true');
    }
    payload.path = mediaURL.toString();
  }
  return payload;
}

/**
 * Checks a single message for media
 */
async function checkMedia(message: Message): Promise<MediaMeta[]> {
  const types: MediaMeta[] = [];

  // first check the embeds
  if (message.embeds.length !== 0) {
    const type = await checkEmbeds(message);
    if (type) types.push(...type);
  }

  // then check the components
  if (message.components.length !== 0) {
    const type = await checkComponents(message.components);
    if (type) types.push(...type);
  }

  // then check the attachments
  if (message.attachments.size !== 0) {
    const firstAttachment = message.attachments.first();
    if (firstAttachment) {
      const type = await getMedia(firstAttachment.proxyURL, firstAttachment.url, firstAttachment.spoiler);
      if (type) types.push(type);
    }
  }

  // then check embeds, components, and attachments inside forwards
  const forward = message.messageSnapshots?.first();
  if (forward) {
    if (forward.embeds?.length) {
      const type = await checkEmbeds(forward);
      if (type) types.push(...type);
    }
    if (forward.components?.length) {
      const type = await checkComponents(forward.components);
      if (type) types.push(...type);
    }

    const forwardAttachment = forward.attachments?.first();
    if (forwardAttachment) {
      const type = await getMedia(forwardAttachment.proxyURL, forwardAttachment.url, forwardAttachment.spoiler);
      if (type) types.push(type);
    }
  }

  // if the return value exists then return it
  return types;
}

async function checkComponents(components: TopLevelComponent[]) {
  const arr: MediaMeta[] = [];

  for (const component of components) {
    // full-size image/video
    if (component.type === ComponentType.MediaGallery) {
      const item = component.items[0];
      const media = await getMedia(item.media.data.proxy_url ?? item.media.url, item.media.url, item.spoiler);
      if (media) arr.push(media);
    }
    // section thumbnail
    if (component.type === ComponentType.Section && component.accessory.type === ComponentType.Thumbnail) {
      const accessory = component.accessory;
      const media = await getMedia(accessory.media.data.proxy_url ?? accessory.media.url, accessory.media.url, accessory.spoiler);
      if (media) arr.push(media);
    }
    // raw file
    if (component.type === ComponentType.File) {
      const media = await getMedia(component.file.data.proxy_url ?? component.file.url, component.file.url, component.spoiler);
      if (media) arr.push(media);
    }
  }
  return arr;
}

async function checkEmbeds(message: MessageLike) {
  const embeds = message.embeds ?? [];
  const embed = embeds[0];
  let hasSpoiler = false;
  if (embed.url && message.content) {
    const spoilerRegex = /\|\|.*https?:\/\/.*\|\|/s;
    hasSpoiler = spoilerRegex.test(message.content);
  }

  const arr: MediaMeta[] = [];

  // embeds can vary in types, we check for gifvs first
  if (
    embed.provider?.url &&
    providerUrls.includes(embed.provider.url) &&
    embed.video?.url &&
    embed.url &&
    (embed.provider.url === 'https://klipy.com' ? process.env.KLIPY && process.env.KLIPY !== '' : true)
  ) {
    const media = await getMedia(embed.video.url, embed.url, hasSpoiler);
    if (media) return [media];
  }
  // then thumbnails
  if (embed.thumbnail) {
    const media = await getMedia(embed.thumbnail.proxyURL ?? embed.thumbnail.url, embed.thumbnail.url, hasSpoiler);
    if (media) arr.push(media);
  }
  // and finally direct images
  if (embed.image) {
    const media = await getMedia(embed.image.proxyURL ?? embed.image.url, embed.image.url, hasSpoiler);
    if (media) arr.push(media);
  }

  return arr;
}

/**
 * Checks whether an attachment URL has already expired
 */
function isAttachmentExpired(url: URL): boolean {
  try {
    const expiry = url.searchParams.get('ex');
    return !expiry || expiry.length > 8 || Date.now() >= Number(`0x${expiry}`) * 1000;
  } catch {
    // ignore invalid expiration dates
  }
  return true;
}

/**
 * Checks for the latest message containing media and returns the URL of said media.
 *
 * For a slash command, `interaction` gives the image/link options and the channel to search. For "Select Image",
 * `cmdMessage` is the target message and `singleMessage` keeps the search to it.
 */
export default async function mediaDetect(
  client: Client,
  perms: Readonly<PermissionsBitField> | null,
  cmdMessage?: Message,
  interaction?: ChatInputCommandInteraction,
  singleMessage = false,
): Promise<MediaMeta[]> {
  const arr: MediaMeta[] = [];
  // we start by determining whether or not we're dealing with an interaction or a message
  if (interaction) {
    // we can get a raw attachment or a URL in the interaction itself
    const attachment = interaction.options.getAttachment('image');
    if (attachment) {
      const media = await getMedia(attachment.proxyURL, attachment.url, attachment.spoiler);
      if (media) arr.push(media);
    }
    const link = interaction.options.getString('link');
    if (link) {
      const media = await getMedia(link, link, false, interaction.client);
      if (media) arr.push(media);
    }
  }
  if (arr.length > 0) return arr;
  if (cmdMessage) {
    // check if the message is a reply to another message
    if (cmdMessage.reference?.messageId && !singleMessage) {
      const replyMessage = await cmdMessage.fetchReference().catch(() => undefined);
      if (replyMessage) {
        const replyResult = await checkMedia(replyMessage);
        if (replyResult) arr.push(...replyResult);
      }
    }
    // then we check the current message
    const result = await checkMedia(cmdMessage);
    if (result) arr.push(...result);
  }
  if (arr.length > 0) return arr;
  if (!singleMessage && (cmdMessage || interaction)) {
    // if there aren't any replies or interaction attachments then iterate over the last few messages in the channel
    const context = interaction ?? cmdMessage;
    if (context == null) throw Error('Unknown context');
    const channel =
      context.channel ??
      (await client.channels.fetch(context.channelId).catch((e) => {
        console.warn(`Failed to get a text channel: ${e}`);
        return null;
      }));
    if (!channel?.isTextBased()) return arr;
    if (perms && !perms.has(PermissionFlagsBits.ReadMessageHistory)) return arr;
    const messages = await channel.messages.fetch({ limit: 50 });
    // iterate over each message
    for (const message of messages.values()) {
      const result = await checkMedia(message);
      if (result.length > 0) {
        arr.push(...result);
      }
    }
  }
  return arr;
}

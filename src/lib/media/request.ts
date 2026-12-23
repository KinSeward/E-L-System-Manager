// Port of request() from esmBot src/utils/media.ts and mimeToExt from src/utils/mime.ts
// (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import { lookup } from 'node:dns/promises';
import { fileTypeStream } from 'file-type';
import ipaddr from 'ipaddr.js';

export type MediaTypes = 'image';

export const formats: Record<MediaTypes, string[]> = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heif'],
};

const mediaTypes: MediaTypes[] = ['image'];

/** 40 MB */
const MAX_SIZE = 41943040;

export interface RequestResult {
  buf?: Buffer;
  url: string;
  type: string;
  mediaType: MediaTypes;
  ext: string;
}

export function mimeToExt(mime: string) {
  switch (mime) {
    case 'image/gif':
      return 'gif';
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'image/heif': // avif files can sometimes be misdetected as regular heif
    case 'image/avif':
      return 'avif';
    default:
      return mime.split('/')[1] ?? 'unknown';
  }
}

async function isUnicast(host: string) {
  const remoteIP = await lookup(host);
  return ipaddr.parse(remoteIP.address).range() === 'unicast';
}

/**
 * Downloads media (or, with typeOnly, just sniffs its type). Resolves undefined when the URL is not a supported
 * image or points at a non-public address; throws "large" or "ratelimit" like esmBot.
 */
export async function request(media: URL, typeMedia: MediaTypes[], typeOnly: true): Promise<Omit<RequestResult, 'buf'> | undefined>;
export async function request(media: URL, typeMedia: MediaTypes[], typeOnly: false): Promise<Required<RequestResult> | undefined>;
export async function request(media: URL, typeMedia: MediaTypes[], typeOnly = false): Promise<RequestResult | undefined> {
  // verify that IP address is valid
  try {
    if (!(await isUnicast(media.hostname))) return;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'ENOTFOUND') return;
    throw e;
  }

  let size = 0;

  const res = await fetch(media, {
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    },
  });
  const url = res.url;
  if (res.status === 429) throw 'ratelimit';

  if (res.redirected) {
    if (!(await isUnicast(new URL(res.url).hostname))) return;
  }

  if (res.headers.has('content-range')) {
    const contentRange = res.headers.get('content-range');
    if (contentRange) size = Number.parseInt(contentRange.split('/')[1]);
  } else if (res.headers.has('content-length')) {
    const contentLength = res.headers.get('content-length');
    if (contentLength) size = Number.parseInt(contentLength);
  }

  if (size > MAX_SIZE) {
    throw 'large';
  }

  if (!res.body) return;

  const stream = await fileTypeStream(res.body, { sampleSize: 1024 });
  if (!stream.fileType?.mime) {
    await stream.cancel();
    return;
  }

  if (typeMedia.length === 0) {
    typeMedia = mediaTypes.slice(0); // clone array
  }

  if (!typeMedia.flatMap((v) => formats[v]).includes(stream.fileType.mime)) {
    await stream.cancel();
    return;
  }

  const mediaType = stream.fileType.mime.split('/')[0] as MediaTypes;
  if (!typeMedia.includes(mediaType)) {
    await stream.cancel();
    return;
  }

  const type = stream.fileType.mime;
  const ext = stream.fileType.ext;
  if (typeOnly) {
    await stream.cancel();
    return { url, type, ext, mediaType };
  }

  const reader = stream.getReader();
  const bufs: Uint8Array[] = [];
  let bufSize = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    bufs.push(value);
    bufSize += value.byteLength;

    if (size && bufSize >= size) break;

    if (bufSize > MAX_SIZE) {
      await reader.cancel();
      throw 'large';
    }
  }

  reader.releaseLock();
  if (!stream.locked) await stream.cancel();

  const buf = Buffer.concat(bufs);
  return { buf, ext, url, type, mediaType };
}

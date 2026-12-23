// libvips setup and shared helpers for the image commands, ported from esmBot's natives (common.cc, node/media.cc,
// node/worker.cc). esmBot calls libvips from C++; this calls the same libvips through sharp.
import './fontconfig';
import sharp from 'sharp';

export { BASE_PATH } from './fontconfig';

// esmb_media_init: no operation cache, and only the loaders for the formats esmBot accepts.
sharp.cache(false);
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadNsgif', 'VipsForeignLoadWebp', 'VipsForeignLoadHeif'],
});

/** IMG_TIMEOUT in common.h (seconds). */
const IMG_TIMEOUT = 600;
/** MAX_PIXELS in common.h. */
const MAX_PIXELS = 64 * 1000000;

/** fontPaths in common.h. */
export const fontPaths: Record<string, string> = {
  futura: 'assets/fonts/caption.otf',
  helvetica: 'assets/fonts/caption2.ttf',
  roboto: 'assets/fonts/reddit.ttf',
  ubuntu: 'assets/fonts/Ubuntu.ttf',
};

/** An 8-bit sRGB image with alpha (4 bands), stored as raw pixels. */
export interface RawImage {
  data: Buffer;
  width: number;
  height: number;
}

/** The decoded input: every page stacked vertically, like libvips loads an animation with n=-1. */
export interface InputImage extends RawImage {
  pageHeight: number;
  nPages: number;
  delay?: number[];
  loop?: number;
}

export interface MediaOutput {
  data: Buffer;
  type: string;
}

function readUint32BE(buf: Buffer, offset: number) {
  return buf.readUInt32BE(offset);
}

/** MediaAsyncWorker::Execute: animated AVIF ("avis" brand) is rejected before processing. */
export function isAnimatedAvif(type: string, buf: Buffer) {
  if (type !== 'avif' || buf.length < 20) return false;
  const size = readUint32BE(buf, 0);
  if (size > buf.length) throw new Error('Invalid file');
  let curSize = size - 16;
  while (curSize >= 4) {
    if (buf.toString('latin1', size - curSize, size - curSize + 4) === 'avis') return true;
    curSize -= 4;
  }
  return false;
}

/** CheckPixelLimit: only the header is read, so this is the first page's size. */
export async function checkPixelLimit(buf: Buffer) {
  const probe = await sharp(buf, { limitInputPixels: false }).metadata();
  if (probe.width * probe.height > MAX_PIXELS) throw new Error('image_pixel_limit');
}

/**
 * VImage::new_from_buffer(..., GetInputOptions(type, ...)).colourspace(sRGB), then bandjoin(255) if there is no alpha.
 * GIF and WebP load every page; everything else loads one.
 */
export async function loadInput(buf: Buffer, type: string): Promise<InputImage> {
  const anim = type === 'gif' || type === 'webp';
  const meta = await sharp(buf, { animated: anim, limitInputPixels: false }).metadata();
  const { data, info } = await sharp(buf, { animated: anim, limitInputPixels: false })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // vips_image_get_page_height / vips_image_get_n_pages (AVIF always counts as one page).
  const pageHeight = anim ? (meta.pageHeight ?? info.height) : info.height;
  const nPages = Math.max(1, Math.round(info.height / pageHeight));
  return { data, width: info.width, height: info.height, pageHeight, nPages, delay: meta.delay, loop: meta.loop };
}

/** VImage::text with rgba=true, returned as raw RGBA. */
export async function renderText(options: {
  text: string;
  font: string;
  fontfile?: string;
  align: 'left' | 'centre';
  width: number;
}): Promise<RawImage> {
  const { data, info } = await sharp({
    text: {
      text: options.text,
      font: options.font,
      fontfile: options.fontfile,
      align: options.align,
      width: options.width,
      rgba: true,
    },
  })
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`Unexpected text band count ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

/** (img == zeroVec).bandand().ifthenelse(255, img): fully zero pixels become opaque white. */
export function zeroToWhite(img: RawImage): RawImage {
  const data = Buffer.from(img.data);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 0) {
      data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 255;
    }
  }
  return { data, width: img.width, height: img.height };
}

/**
 * VImage::embed(x, y, width, height) with extend white/black (every band set to fill, alpha included).
 * Parts of the source that land outside the new canvas are cropped, as libvips does.
 */
export function embed(src: RawImage, x: number, y: number, width: number, height: number, fill: number): RawImage {
  const data = Buffer.alloc(width * height * 4, fill);
  const x0 = Math.max(0, x);
  const x1 = Math.min(width, x + src.width);
  if (x1 > x0) {
    for (let row = Math.max(0, y); row < Math.min(height, y + src.height); row++) {
      const srcStart = ((row - y) * src.width + (x0 - x)) * 4;
      src.data.copy(data, (row * width + x0) * 4, srcStart, srcStart + (x1 - x0) * 4);
    }
  }
  return { data, width, height };
}

/** in.crop(0, i * pageHeight, width, pageHeight) as a view into the stacked input. */
export function pageView(input: InputImage, i: number): Buffer {
  const pageBytes = input.width * input.pageHeight * 4;
  return input.nPages > 1 ? input.data.subarray(i * pageBytes, (i + 1) * pageBytes) : input.data;
}

/**
 * final.set(VIPS_META_PAGE_HEIGHT, pageHeight); final.write_to_buffer("." + outType, ...),
 * with dither 0 / reoptimise 1 for GIF, as in every esmBot command.
 */
export async function save(
  img: RawImage,
  pageHeight: number,
  outType: string,
  input: Pick<InputImage, 'delay' | 'loop'>,
): Promise<MediaOutput> {
  const nPages = Math.round(img.height / pageHeight);
  let pipeline = sharp(img.data, {
    raw: { width: img.width, height: img.height, channels: 4, pageHeight: nPages > 1 ? pageHeight : undefined },
    limitInputPixels: false,
  }).timeout({ seconds: IMG_TIMEOUT });
  // Frame timing travels with the image metadata in libvips; raw pixels carry none, so it is passed back explicitly.
  const delay = input.delay && input.delay.length === nPages ? input.delay : undefined;
  // libvips can report loop counts above the 0-65535 sharp accepts (e.g. 65536); clamp rather than fail.
  const loop = input.loop === undefined ? undefined : Math.min(Math.max(0, Math.trunc(input.loop)), 65535);
  const anim = nPages > 1 ? { delay, loop } : {};
  switch (outType) {
    case 'gif':
      // reoptimise=1 is libvips' old name for reuse=false.
      pipeline = pipeline.gif({ dither: 0, reuse: false, ...anim });
      break;
    case 'webp':
      pipeline = pipeline.webp({ quality: 75, ...anim });
      break;
    case 'jpg':
    case 'jpeg':
      pipeline = pipeline.jpeg({ quality: 75 });
      break;
    case 'avif':
      pipeline = pipeline.avif();
      break;
    default:
      pipeline = pipeline.png();
  }
  try {
    return { data: await pipeline.toBuffer(), type: outType };
  } catch (e) {
    if (String(e).toLowerCase().includes('timeout')) throw new Error('media_job_killed');
    throw e;
  }
}

export { sharp };

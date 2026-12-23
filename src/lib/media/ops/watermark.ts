// Port of esmBot natives/image/watermark.cc (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
// Only the options /speechbubble uses are wired up here (water, gravity, resize, yscale, alpha, flipX, flipY);
// append and mc belong to other esmBot commands.
import path from 'node:path';
import { BASE_PATH, embed, type InputImage, type MediaOutput, type RawImage, save, sharp } from '../vips';

export interface WatermarkArgs {
  water: string;
  gravity: number;
  resize?: boolean;
  yscale?: number;
  alpha?: boolean;
  flipX?: boolean;
  flipY?: boolean;
}

interface Band {
  data: Buffer;
  width: number;
  height: number;
}

/** One band of the watermark, flipped and resized on its own so the alpha band is not premultiplied (vips resize doesn't). */
async function transformBand(band: Band, flipX: boolean, flipY: boolean, size?: { width: number; height: number }): Promise<Band> {
  let pipeline = sharp(band.data, { raw: { width: band.width, height: band.height, channels: 1 } });
  if (flipX) pipeline = pipeline.flop();
  if (flipY) pipeline = pipeline.flip();
  if (size) pipeline = pipeline.resize(size.width, size.height, { fit: 'fill', kernel: 'lanczos3' });
  // sharp writes raw output as sRGB unless told to stay single band.
  const { data, info } = await pipeline.toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 1) throw new Error(`Unexpected band count ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

/** Builds an RGBA image from a grey band (copied to R, G and B) and an alpha band, as libvips does for sRGB compositing. */
function greyAlphaToRgba(grey: Band, alpha: Band): RawImage {
  const data = Buffer.alloc(grey.width * grey.height * 4);
  for (let p = 0, o = 0; p < grey.data.length; p++, o += 4) {
    data[o] = data[o + 1] = data[o + 2] = grey.data[p];
    data[o + 3] = alpha.data[p];
  }
  return { data, width: grey.width, height: grey.height };
}

export async function watermark(input: InputImage, outTypeIn: string, args: WatermarkArgs): Promise<MediaOutput> {
  let outType = outTypeIn;
  const { water, gravity } = args;
  const resize = args.resize ?? false;
  // GetArgumentWithFallback<float>(arguments, "yscale", false): stored as a C++ float.
  const yscale = Math.fround(args.yscale ?? 0);
  const alpha = args.alpha ?? false;
  const flipX = args.flipX ?? false;
  const flipY = args.flipY ?? false;

  const width = input.width;
  const pageHeight = input.pageHeight;
  const nPages = input.nPages;

  // VImage::new_from_file(basePath + water): the speech bubble PNGs are grey + alpha. sharp hands them back as RGBA
  // with the grey copied into R, G and B, so band 0 is the grey band and the last band is alpha.
  const { data: wmData, info: wmInfo } = await sharp(path.join(BASE_PATH, water)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const greyBand: Band = { data: Buffer.alloc(wmInfo.width * wmInfo.height), width: wmInfo.width, height: wmInfo.height };
  const alphaBand: Band = { data: Buffer.alloc(wmInfo.width * wmInfo.height), width: wmInfo.width, height: wmInfo.height };
  for (let p = 0; p < greyBand.data.length; p++) {
    greyBand.data[p] = wmData[p * wmInfo.channels];
    alphaBand.data[p] = wmData[p * wmInfo.channels + wmInfo.channels - 1];
  }

  let size: { width: number; height: number } | undefined;
  if (resize) {
    // Only the yscale branch is reachable from /speechbubble (append is never set and yscale is always given).
    if (yscale) {
      size = { width, height: Math.max(1, Math.round(pageHeight * yscale)) };
    } else {
      size = { width: Math.max(1, Math.round((wmInfo.width * pageHeight) / wmInfo.height)), height: pageHeight };
    }
  }
  const grey = await transformBand(greyBand, flipX, flipY, size);
  const wAlpha = await transformBand(alphaBand, flipX, flipY, size);
  const wmWidth = grey.width;
  const wmHeight = grey.height;

  let x = 0;
  let y = 0;
  switch (gravity) {
    case 1:
      break;
    case 2:
      x = Math.trunc(width / 2) - Math.trunc(wmWidth / 2);
      break;
    case 3:
      x = width - wmWidth;
      break;
    case 5:
      x = Math.trunc(width / 2) - Math.trunc(wmWidth / 2);
      y = Math.trunc(pageHeight / 2) - Math.trunc(wmHeight / 2);
      break;
    case 6:
      x = width - wmWidth;
      y = Math.trunc(pageHeight / 2) - Math.trunc(wmHeight / 2);
      break;
    case 8:
      x = Math.trunc(width / 2) - Math.trunc(wmWidth / 2);
      y = pageHeight - wmHeight;
      break;
    case 9:
      x = width - wmWidth;
      y = pageHeight - wmHeight;
      break;
  }

  const raw = { width, height: input.height, channels: 4 as const };
  let final: RawImage;
  if (!alpha) {
    // watermark.embed(x, y, width, pageHeight).replicate(1, nPages); in.composite2(replicated, OVER)
    const placed = embed(greyAlphaToRgba(grey, wAlpha), x, y, width, pageHeight, 0);
    const overlays = [];
    for (let i = 0; i < nPages; i++) {
      overlays.push({ input: placed.data, raw: { width, height: pageHeight, channels: 4 as const }, left: 0, top: i * pageHeight });
    }
    final = {
      data: await sharp(input.data, { raw, limitInputPixels: false }).composite(overlays).raw().toBuffer(),
      width,
      height: input.height,
    };
  } else {
    // contentAlpha = band 0 embedded with extend white; frameAlpha = band 1 embedded with extend black.
    const contentAlpha = embedBand(grey, x, y, width, pageHeight, 255);
    const frameAlpha = embedBand(wAlpha, x, y, width, pageHeight, 0);
    // frame = black sRGB image with frameAlpha as its alpha.
    const frame = Buffer.alloc(width * pageHeight * 4);
    for (let p = 0; p < frameAlpha.length; p++) frame[p * 4 + 3] = frameAlpha[p];
    if (outType === 'jpg' || outType === 'jpeg') outType = 'png';

    // content = img_frame RGB bandjoin (contentAlpha & img_frame alpha)
    const content = Buffer.from(input.data);
    const pagePixels = width * pageHeight;
    for (let i = 0; i < nPages; i++) {
      const base = i * pagePixels;
      for (let p = 0; p < pagePixels; p++) {
        const o = (base + p) * 4 + 3;
        content[o] = contentAlpha[p] & content[o];
      }
    }

    // content.composite2(frame, OVER, x, y): frame is already page sized, so the part pushed past the page is clipped.
    const visible = embed(
      { data: frame, width, height: pageHeight },
      Math.min(0, x),
      Math.min(0, y),
      width - Math.max(0, x),
      pageHeight - Math.max(0, y),
      0,
    );
    const overlays = [];
    if (visible.width > 0 && visible.height > 0) {
      for (let i = 0; i < nPages; i++) {
        overlays.push({
          input: visible.data,
          raw: { width: visible.width, height: visible.height, channels: 4 as const },
          left: Math.max(0, x),
          top: i * pageHeight + Math.max(0, y),
        });
      }
    }
    final = {
      data: await sharp(content, { raw, limitInputPixels: false }).composite(overlays).raw().toBuffer(),
      width,
      height: input.height,
    };
  }

  return save(final, pageHeight, outType, input);
}

/** VImage::embed for a single band. */
function embedBand(src: Band, x: number, y: number, width: number, height: number, fill: number): Buffer {
  const out = Buffer.alloc(width * height, fill);
  const x0 = Math.max(0, x);
  const x1 = Math.min(width, x + src.width);
  if (x1 <= x0) return out;
  for (let row = Math.max(0, y); row < Math.min(height, y + src.height); row++) {
    const start = (row - y) * src.width + (x0 - x);
    src.data.copy(out, row * width + x0, start, start + (x1 - x0));
  }
  return out;
}

// Port of esmBot natives/image/caption.cc (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import path from 'node:path';
import { BASE_PATH, embed, fontPaths, type InputImage, type MediaOutput, pageView, renderText, save, zeroToWhite } from '../vips';

export interface CaptionArgs {
  caption: string;
  font?: string;
}

export async function caption(input: InputImage, outType: string, args: CaptionArgs): Promise<MediaOutput> {
  const caption = args.caption;
  const font = args.font ?? 'futura';

  const width = input.width;
  const size = Math.trunc(width / 10);
  const pageHeight = input.pageHeight;
  const nPages = input.nPages;
  const textWidth = width - Math.trunc(width / 25) * 2;

  const fontString = (font === 'roboto' ? 'Roboto Condensed' : font) + ' ' + (font !== 'impact' ? 'bold' : 'normal') + ' ' + size;

  const captionText = '<span background="white">' + caption + '</span>';

  const fontFile = fontPaths[font];
  const text = await renderText({
    text: captionText,
    align: 'centre',
    font: fontString,
    fontfile: fontFile ? path.join(BASE_PATH, fontFile) : undefined,
    width: textWidth,
  });
  // .ifthenelse(255, text).gravity(VIPS_COMPASS_DIRECTION_CENTRE, width, text.height() + size, extend white)
  const filled = zeroToWhite(text);
  const captionHeight = text.height + size;
  const captionImage = embed(
    filled,
    Math.trunc((width - filled.width) / 2),
    Math.trunc((captionHeight - filled.height) / 2),
    width,
    captionHeight,
    255,
  );

  // captionImage.join(img_frame, VIPS_DIRECTION_VERTICAL) for every page, then arrayjoin across 1.
  const parts: Buffer[] = [];
  for (let i = 0; i < nPages; i++) {
    parts.push(captionImage.data, pageView(input, i));
  }
  const finalPageHeight = pageHeight + captionImage.height;
  const final = { data: Buffer.concat(parts), width, height: finalPageHeight * nPages };

  return save(final, finalPageHeight, outType, input);
}

// Port of esmBot natives/image/caption2.cc (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import path from 'node:path';
import { BASE_PATH, embed, fontPaths, type InputImage, type MediaOutput, pageView, renderText, save, zeroToWhite } from '../vips';

export interface CaptionTwoArgs {
  top?: boolean;
  caption: string;
  font?: string;
}

export async function captionTwo(input: InputImage, outType: string, args: CaptionTwoArgs): Promise<MediaOutput> {
  const top = args.top ?? false;
  const caption = args.caption;
  const font = args.font ?? 'helvetica';

  const width = input.width;
  const size = Math.trunc(width / 13);
  const pageHeight = input.pageHeight;
  const nPages = input.nPages;
  const textWidth = width - Math.trunc(width / 25) * 2;

  const fontString = (font === 'roboto' ? 'Roboto Condensed' : font) + ' ' + size;

  const captionText = '<span background="white">' + caption + '</span>';

  const fontFile = fontPaths[font];
  const text = await renderText({
    text: captionText,
    font: fontString,
    fontfile: fontFile ? path.join(BASE_PATH, fontFile) : undefined,
    align: 'left',
    width: textWidth,
  });
  // .ifthenelse(255, text).embed(width / 25, width / 25, width, text.height() + size, extend white)
  const captionImage = embed(zeroToWhite(text), Math.trunc(width / 25), Math.trunc(width / 25), width, text.height + size, 255);

  const parts: Buffer[] = [];
  for (let i = 0; i < nPages; i++) {
    const frame = pageView(input, i);
    if (top) parts.push(captionImage.data, frame);
    else parts.push(frame, captionImage.data);
  }
  const finalPageHeight = pageHeight + captionImage.height;
  const final = { data: Buffer.concat(parts), width, height: finalPageHeight * nPages };

  return save(final, finalPageHeight, outType, input);
}

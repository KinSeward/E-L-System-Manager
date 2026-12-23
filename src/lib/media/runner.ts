// Port of esmBot src/utils/mediaRunner.ts and the native job dispatch (natives/node/worker.cc)
// (esmBot is MIT licensed, see THIRD_PARTY_NOTICES.md).
import type { MediaMeta } from './collections';
import { caption, type CaptionArgs } from './ops/caption';
import { captionTwo, type CaptionTwoArgs } from './ops/captionTwo';
import { watermark, type WatermarkArgs } from './ops/watermark';
import { mimeToExt, request } from './request';
import { checkPixelLimit, isAnimatedAvif, loadInput } from './vips';

export interface MediaJobs {
  caption: CaptionArgs;
  captionTwo: CaptionTwoArgs;
  watermark: WatermarkArgs;
}

export type MediaCommandName = keyof MediaJobs;

export interface MediaParams<C extends MediaCommandName = MediaCommandName> {
  cmd: C;
  params: MediaJobs[C] & { togif?: boolean };
  inputs: MediaMeta[];
  spoiler?: boolean;
}

export interface JobOutput {
  buffer: Buffer;
  /** The output file extension, or a status such as "nomedia", "large" or "avis". */
  type: string;
  spoiler: boolean;
}

const empty = (type: string): JobOutput => ({ buffer: Buffer.alloc(0), type, spoiler: false });

export async function runMediaJob(object: MediaParams): Promise<JobOutput> {
  let inputBuffer: Buffer | undefined;
  let fileType: string | undefined;
  let spoiler = false;
  try {
    for (const media of object.inputs) {
      const res = await request(new URL(media.path), ['image'], false);
      if (res) {
        inputBuffer = res.buf;
        fileType = res.type;
        spoiler = media.spoiler;
        break;
      }
    }
    if (!inputBuffer || !fileType) throw 'nomedia';
  } catch (e) {
    if (typeof e !== 'string') throw e;
    return empty(e);
  }

  if (object.spoiler) spoiler = true;

  // Convert from a MIME type (e.g. "image/png") to something the media processor understands (e.g. "png").
  const type = mimeToExt(fileType);
  const outType = object.params.togif ? 'gif' : type;

  if (isAnimatedAvif(type, inputBuffer)) return empty('avis');
  await checkPixelLimit(inputBuffer);

  const input = await loadInput(inputBuffer, type);
  let result;
  switch (object.cmd) {
    case 'caption':
      result = await caption(input, outType, object.params as CaptionArgs);
      break;
    case 'captionTwo':
      result = await captionTwo(input, outType, object.params as CaptionTwoArgs);
      break;
    case 'watermark':
      result = await watermark(input, outType, object.params as WatermarkArgs);
      break;
    default:
      return empty('nocmd');
  }
  return { buffer: result.data, type: result.type, spoiler };
}

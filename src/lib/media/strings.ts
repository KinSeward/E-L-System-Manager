// The en-US strings esmBot's image commands reply with (locales/en-US.json, esmBot is MIT licensed, see
// THIRD_PARTY_NOTICES.md).

export const imageStrings = {
  animatedAVIF: 'Animated AVIF files are currently unsupported.',
  couldNotFind: "I couldn't find an image in that message!",
  empty: 'The resulting output was empty!',
  frames: 'That GIF has way too many frames (over 1000)!',
  large: 'That file is too large (>= 40MB)! Try using a smaller file.',
  nocmd: "That command isn't supported on this instance of esmBot.",
  noanim: "That image isn't in an animated format (GIF or WEBP)!",
  noImage: 'You need to provide an image/GIF!',
  noResult: "I couldn't get a response from the media server. Please try again.",
  noServers: "I can't seem to contact the media servers, they might be down or still trying to start up. Please wait a little bit.",
  noTempServer: "The resulting file was larger than Discord's upload limit, so I can't upload it.",
  noParam: 'You need to provide some text!',
  notWorking:
    "I couldn't find a way to process this image; this likely means that I haven't been set up correctly. Please contact the bot owner.",
  pixelLimit: 'That image is too big (over 64 megapixels)! Try using a smaller image.',
  ratelimit: "I've been ratelimited by the server hosting that image. Try uploading your image somewhere else.",
  rerun: 'Run {{command}} with image',
  rerunning: 'Running `{{command}}` again with the selected image. (Tip: you can also use Select Image before running a command.)',
  selected: 'The image has been selected for your next command.',
  slowDown: 'Please slow down a bit.',
  small: 'That image is too small to apply this effect to!',
  timeout: 'The request to get that image timed out. Please try again, upload your image elsewhere, or use another image.',
  tip: '(Tip: try right-clicking/holding on a message and press Apps -> {{name}} -> Select Image, then try again.)',
  tooLong: 'The image is taking too long to process (>=10 minutes), so the job was cancelled. Try using a smaller image.',
  tryAgain: "This job couldn't be completed because the server it was running on went down. Try running your command again.",
  unknown: "The output wasn't in a recognizable format. Please try again.",
} as const;

export const noAttachFiles = "I don't have the `Attach Files` permission!";

/** Fills {{placeholders}}, as esmBot's getString does. */
export function format(template: string, params: Record<string, string>) {
  return template.replace(/{{(\w+)}}/g, (match, key: string) => params[key] ?? match);
}

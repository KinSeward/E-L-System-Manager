# Third-party notices

## esmBot

`/caption`, `/caption2`, `/speechbubble` and the "Select Image" context menu (`src/commands/caption.ts`,
`caption2.ts`, `speechbubble.ts`, `selectImage.ts` and `src/lib/media/`) are ported from
[esmBot](https://github.com/esmBot/esmBot). The fonts in `assets/fonts/` (`caption.otf`, `caption2.ttf`, `reddit.ttf`,
`Ubuntu.ttf`, `twemoji.otf`, `fontconfig.xml`) and the images in `assets/images/` come from esmBot's `assets/` folder.
`fontconfig.xml` was changed in one place: its font directory is relative to the file instead of the working directory.

```
MIT License

Copyright (c) 2026 Essem

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fontconfig

`assets/fonts/conf.d/` holds fontconfig's stock configuration files from
[fontconfig 2.18.3](https://gitlab.freedesktop.org/fontconfig/fontconfig) (the set fontconfig enables by default),
so font names resolve on Windows the way they do on a Linux install. They are distributed under fontconfig's
MIT-style license, see https://gitlab.freedesktop.org/fontconfig/fontconfig/-/blob/main/COPYING.

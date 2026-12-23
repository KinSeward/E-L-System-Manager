// Points fontconfig (used by libvips/Pango to render caption text) at the bundled fonts before sharp renders anything.
//
// esmBot does this in LoadFonts (natives/image/common.cc): it adds assets/fonts as a font folder and loads
// assets/fonts/fontconfig.xml (Twemoji colour emoji and its fallback rules). On Linux the system's fontconfig rules
// (aliases such as times -> Times New Roman) are already there; sharp's Windows build has none, so the stock fontconfig
// rules are bundled in assets/fonts/conf.d. The config is generated with absolute paths because fontconfig does not
// resolve relative <include> paths on Windows.
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Repository root; esmBot's basePath. Asset paths such as assets/images/speechbubble.png are relative to it. */
export const BASE_PATH = path.resolve(import.meta.dirname, '../../..');

function setupFontconfig() {
  if (process.env.FONTCONFIG_FILE) return;
  const fontsDir = path.join(BASE_PATH, 'assets/fonts').replaceAll('\\', '/');
  const systemDirs =
    process.platform === 'win32'
      ? [
          '<dir>WINDOWSFONTDIR</dir>',
          '<dir>WINDOWSUSERFONTDIR</dir>',
          '<cachedir>LOCAL_APPDATA_FONTCONFIG_CACHE</cachedir>',
          // Windows' own emoji fonts would win the fallback over Twemoji (and render without colour). esmBot's Linux
          // setup has neither, so they are hidden to keep Twemoji as the emoji font.
          '<selectfont><rejectfont>',
          '<pattern><patelt name="family"><string>Segoe UI Emoji</string></patelt></pattern>',
          '<pattern><patelt name="family"><string>Segoe UI Symbol</string></patelt></pattern>',
          '</rejectfont></selectfont>',
        ]
      : [
          '<dir>/usr/share/fonts</dir>',
          '<dir>/usr/local/share/fonts</dir>',
          '<dir prefix="xdg">fonts</dir>',
          '<cachedir prefix="xdg">fontconfig</cachedir>',
        ];
  const xml = [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
    '<fontconfig>',
    ...systemDirs,
    `<dir>${fontsDir}</dir>`,
    `<include ignore_missing="yes">${fontsDir}/conf.d</include>`,
    `<include ignore_missing="yes">${fontsDir}/fontconfig.xml</include>`,
    '</fontconfig>',
    '',
  ].join('\n');
  const dir = path.join(os.tmpdir(), 'el-bot-fontconfig');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'fonts.conf');
  writeFileSync(file, xml);
  setNativeEnv('FONTCONFIG_FILE', file);
}

/**
 * Sets an environment variable where native code reads it. On Windows, assigning process.env does not reach the C
 * runtime environment that fontconfig reads with getenv(), so the shared UCRT (which libvips links against) is told
 * directly. Elsewhere process.env is enough.
 */
function setNativeEnv(name: string, value: string) {
  process.env[name] = value;
  if (process.platform !== 'win32') return;
  const { dlopen, FFIType, ptr } = require('bun:ffi') as typeof import('bun:ffi');
  const ucrt = dlopen('ucrtbase.dll', { _wputenv_s: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 } });
  const wide = (s: string) => Buffer.from(`${s}\0`, 'utf16le');
  const nameBuf = wide(name);
  const valueBuf = wide(value);
  const result = ucrt.symbols._wputenv_s(ptr(nameBuf), ptr(valueBuf));
  ucrt.close();
  if (result !== 0) console.warn(`Could not set ${name} for fontconfig (error ${result}); caption fonts may be inaccurate`);
}

setupFontconfig();

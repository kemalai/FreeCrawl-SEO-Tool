import { nativeImage, type NativeImage } from 'electron';
import { crc32, deflateSync } from 'node:zlib';
import type { UrlMarkColor } from '@freecrawl/shared-types';

/**
 * Colour swatches for the grid context menu's "Mark with Colour" items.
 *
 * A native menu item can only carry an image, so each swatch is a small
 * PNG built in memory — no asset files to ship, and the same bytes on
 * Windows, macOS and Linux. (`createFromBitmap` would skip the encoder,
 * but its pixel order is platform-defined.)
 */

/** The solid colour of each mark — Tailwind's -500 shade of the hue. */
const SWATCH_RGB: Record<UrlMarkColor, readonly [number, number, number]> = {
  red: [239, 68, 68],
  orange: [249, 115, 22],
  yellow: [234, 179, 8],
  green: [34, 197, 94],
  blue: [59, 130, 246],
  purple: [168, 85, 247],
  gray: [115, 115, 115],
};

/** Drawn at 2x and declared as such, so the swatch is 16 px in a menu and
 *  still sharp on a HiDPI display. */
const SIZE = 32;
const SCALE = 2;
const INSET = 4;
const RADIUS = 7;
/** Sub-samples per pixel edge for the rounded corners. */
const SAMPLES = 4;

/** Whether the point lies inside the inset rounded square. */
function inside(x: number, y: number): boolean {
  const min = INSET;
  const max = SIZE - INSET;
  if (x < min || x > max || y < min || y > max) return false;
  const cx = Math.min(Math.max(x, min + RADIUS), max - RADIUS);
  const cy = Math.min(Math.max(y, min + RADIUS), max - RADIUS);
  return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS ** 2;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function swatchPng(rgb: readonly [number, number, number]): Buffer {
  // One filter byte, then RGBA per pixel, per scanline.
  const stride = SIZE * 4 + 1;
  const raw = Buffer.alloc(stride * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          if (inside(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES)) hits++;
        }
      }
      const at = y * stride + 1 + x * 4;
      raw[at] = rgb[0];
      raw[at + 1] = rgb[1];
      raw[at + 2] = rgb[2];
      raw[at + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const cache = new Map<UrlMarkColor, NativeImage>();

/** The menu icon for a mark colour. Built on first use, then reused. */
export function markSwatch(color: UrlMarkColor): NativeImage {
  let img = cache.get(color);
  if (!img) {
    img = nativeImage.createFromBuffer(swatchPng(SWATCH_RGB[color]), { scaleFactor: SCALE });
    cache.set(color, img);
  }
  return img;
}

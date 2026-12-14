/**
 * Generates `public/favicon.ico` from the master PWA icon (`public/pwa-512x512.png`).
 *
 * Why this exists:
 * Android/iOS install the PWA straight from the manifest PNG icons, so the home
 * screen icon always looks right. Windows is different — the shell (and Chrome's
 * "Install app") needs a real multi-resolution `.ico` for desktop shortcuts,
 * the Start Menu tile and the taskbar. Without one, browsers fall back to
 * requesting `/favicon.ico` and the shortcut ends up with a blank/generic icon.
 *
 * Run with: npm run generate:icons
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const UPNG = require("upng-js");

const ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE = path.join(ROOT, "public", "pwa-512x512.png");
const TARGET = path.join(ROOT, "public", "favicon.ico");

/** Sizes Windows Explorer / the Start Menu can ask for. */
const BMP_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128];
/** 256px entries are stored as PNG (Vista+ convention) to keep the file small. */
const PNG_SIZE = 256;

function readSourceImage(file) {
  const buffer = fs.readFileSync(file);
  return UPNG.decode(new Uint8Array(buffer));
}

/**
 * High quality box-filter downscale in premultiplied space so transparent
 * edges do not turn into dark halos around the app icon.
 */
function resize(source, width, height, size) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const sy0 = Math.floor((y * height) / size);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * height) / size));
    for (let x = 0; x < size; x += 1) {
      const sx0 = Math.floor((x * width) / size);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / size));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const i = (sy * width + sx) * 4;
          const alpha = source[i + 3];
          r += source[i] * alpha;
          g += source[i + 1] * alpha;
          b += source[i + 2] * alpha;
          a += alpha;
          count += 1;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a / count);
    }
  }
  return out;
}

/** Classic 32-bit BGRA bitmap entry (works with every Windows shell version). */
function toBitmapEntry(rgba, size) {
  const xorSize = size * size * 4;
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const maskSize = maskRowBytes * size;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // biSize
  header.writeInt32LE(size, 4); // biWidth
  header.writeInt32LE(size * 2, 8); // biHeight (XOR + AND mask)
  header.writeUInt16LE(1, 12); // biPlanes
  header.writeUInt16LE(32, 14); // biBitCount
  header.writeUInt32LE(0, 16); // biCompression = BI_RGB
  header.writeUInt32LE(xorSize + maskSize, 20); // biSizeImage

  const xor = Buffer.alloc(xorSize);
  // Bitmap rows are stored bottom-up, pixels as BGRA.
  for (let y = 0; y < size; y += 1) {
    const srcRow = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const s = (srcRow * size + x) * 4;
      const d = (y * size + x) * 4;
      xor[d] = rgba[s + 2];
      xor[d + 1] = rgba[s + 1];
      xor[d + 2] = rgba[s];
      xor[d + 3] = rgba[s + 3];
    }
  }

  const mask = Buffer.alloc(maskSize);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const alpha = rgba[((size - 1 - y) * size + x) * 4 + 3];
      if (alpha === 0) {
        // 1 = fully transparent in the AND mask
        mask[y * maskRowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return Buffer.concat([header, xor, mask]);
}

function toPngEntry(rgba, size) {
  return Buffer.from(UPNG.encode([rgba.buffer.slice(0)], size, size, 0));
}

function buildIco(entries) {
  const directory = Buffer.alloc(6);
  directory.writeUInt16LE(0, 0); // reserved
  directory.writeUInt16LE(1, 2); // type = icon
  directory.writeUInt16LE(entries.length, 4);

  const headerSize = 6 + entries.length * 16;
  let offset = headerSize;
  const directoryEntries = [];
  for (const entry of entries) {
    const block = Buffer.alloc(16);
    block.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0); // width (0 => 256)
    block.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1); // height
    block.writeUInt8(0, 2); // palette colours
    block.writeUInt8(0, 3); // reserved
    block.writeUInt16LE(1, 4); // colour planes
    block.writeUInt16LE(32, 6); // bits per pixel
    block.writeUInt32LE(entry.data.length, 8);
    block.writeUInt32LE(offset, 12);
    directoryEntries.push(block);
    offset += entry.data.length;
  }

  return Buffer.concat([directory, ...directoryEntries, ...entries.map((entry) => entry.data)]);
}

function main() {
  const image = readSourceImage(SOURCE);
  const sizes = [...BMP_SIZES, PNG_SIZE];
  const entries = sizes.map((size) => {
    const rgba = resize(image.data, image.width, image.height, size);
    const data = size === PNG_SIZE ? toPngEntry(rgba, size) : toBitmapEntry(rgba, size);
    return { size, data };
  });

  fs.writeFileSync(TARGET, buildIco(entries));
  const kb = (fs.statSync(TARGET).size / 1024).toFixed(1);
  console.log(`favicon.ico written (${sizes.join(", ")} px) — ${kb} KB`);
}

main();

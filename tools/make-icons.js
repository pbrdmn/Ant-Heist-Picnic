'use strict';
/* Generates PWA icons: a black garden ant on a picnic plate over gingham.
   Pure node (zlib), no dependencies. Run: node tools/make-icons.js */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/* ---------- minimal PNG encoder (8-bit RGBA) ---------- */

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function encodePNG(w, h, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- icon art (32x32 logical pixels) ---------- */

const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const CREAM = hex('#FAF6EE');
const RED = hex('#C83E3B');
const PLATE = hex('#FFF8EF');
const RIM = hex('#E0D4BD');
const ANT = hex('#2A2522');

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const LEGS = [
  [14.2, 13.3, 10.8, 11.3], [14.0, 14.6, 10.2, 14.6], [14.2, 15.9, 10.8, 18.4],
  [17.8, 13.3, 21.2, 11.3], [18.0, 14.6, 21.8, 14.6], [17.8, 15.9, 21.2, 18.4],
];
const ANTENNAE = [[15.0, 9.2, 13.2, 7.2], [17.0, 9.2, 18.8, 7.2]];

function antAt(ax, ay) {
  if (Math.hypot(ax - 16, ay - 11.0) <= 2.3) return true;                       // head
  if (Math.hypot(ax - 16, ay - 14.3) <= 1.9) return true;                       // thorax
  const gx = (ax - 16) / 3.1, gy = (ay - 19.3) / 3.9;
  if (gx * gx + gy * gy <= 1) return true;                                      // gaster
  for (const [a, b, c, d] of LEGS) if (segDist(ax, ay, a, b, c, d) <= 0.55) return true;
  for (const [a, b, c, d] of ANTENNAE) if (segDist(ax, ay, a, b, c, d) <= 0.5) return true;
  return false;
}

function colorAt(ax, ay) {
  if (antAt(ax, ay)) return ANT;
  const dp = Math.hypot(ax - 16, ay - 16.5);
  if (dp <= 8.2) return dp > 7.2 ? RIM : PLATE;
  const bx = Math.floor(ax / 4), by = Math.floor(ay / 4);
  return (bx + by) % 2 === 0 ? CREAM : RED;
}

function renderIcon(size, artScale) {
  const buf = Buffer.alloc(size * size * 4);
  for (let gy = 0; gy < size; gy++) {
    for (let gx = 0; gx < size; gx++) {
      // sample the center of each logical pixel
      const lx = ((gx + 0.5) / size) * 32;
      const ly = ((gy + 0.5) / size) * 32;
      // art-space coords with centered scaling (for maskable safe zone)
      const ax = (lx - 16) / artScale + 16;
      const ay = (ly - 16) / artScale + 16;
      let col;
      if (ax < 0 || ay < 0 || ax >= 32 || ay >= 32) col = CREAM;
      else col = colorAt(ax, ay);
      const o = (gy * size + gx) * 4;
      buf[o] = col[0]; buf[o + 1] = col[1]; buf[o + 2] = col[2]; buf[o + 3] = 255;
    }
  }
  return encodePNG(size, size, buf);
}

const outDir = path.join(__dirname, '..', 'icons');
fs.mkdirSync(outDir, { recursive: true });

const jobs = [
  ['icon-192.png', renderIcon(192, 1)],
  ['icon-512.png', renderIcon(512, 1)],
  ['icon-maskable-512.png', renderIcon(512, 0.78)],
];
for (const [name, data] of jobs) {
  const p = path.join(outDir, name);
  fs.writeFileSync(p, data);
  console.log(`wrote ${p} (${data.length} bytes)`);
}
'use strict';

// Generates the application icon (PNG + multi-size ICO) without any native
// dependency. The artwork follows the supplied TadilBaha icon: navy rounded
// tile, white construction grid and crane, ascending white bars and the
// orange growth arrow.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const NAVY_TOP = [34, 59, 106];
const NAVY_BOTTOM = [19, 33, 63];
const WHITE = [255, 255, 255];
const ORANGE = [245, 166, 35];

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function createBuffer(w, h) {
  return { w: w, h: h, data: new Uint8ClampedArray(w * h * 4) };
}

function blendPixel(buf, x, y, rgb, alpha) {
  if (x < 0 || y < 0 || x >= buf.w || y >= buf.h || alpha <= 0) return;
  const i = (y * buf.w + x) * 4;
  const a = alpha > 1 ? 1 : alpha;
  const da = buf.data[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  const inv = da * (1 - a);
  buf.data[i] = (rgb[0] * a + buf.data[i] * inv) / outA;
  buf.data[i + 1] = (rgb[1] * a + buf.data[i + 1] * inv) / outA;
  buf.data[i + 2] = (rgb[2] * a + buf.data[i + 2] * inv) / outA;
  buf.data[i + 3] = outA * 255;
}

function roundedRectSdf(px, py, x, y, w, h, r) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
}

function fillRoundedRect(buf, x, y, w, h, r, color, alpha) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(buf.w - 1, Math.ceil(x + w));
  const y1 = Math.min(buf.h - 1, Math.ceil(y + h));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if (roundedRectSdf(px + 0.5, py + 0.5, x, y, w, h, r) <= 0) {
        const c = typeof color === 'function' ? color(px, py) : color;
        blendPixel(buf, px, py, c, alpha == null ? 1 : alpha);
      }
    }
  }
}

function strokeRoundedRect(buf, x, y, w, h, r, width, color, alpha) {
  const x0 = Math.max(0, Math.floor(x - width));
  const y0 = Math.max(0, Math.floor(y - width));
  const x1 = Math.min(buf.w - 1, Math.ceil(x + w + width));
  const y1 = Math.min(buf.h - 1, Math.ceil(y + h + width));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const d = roundedRectSdf(px + 0.5, py + 0.5, x, y, w, h, r);
      if (d <= 0 && d >= -width) blendPixel(buf, px, py, color, alpha);
    }
  }
}

function strokeLine(buf, x1, y1, x2, y2, width, color, alpha) {
  const half = width / 2;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - half - 1));
  const maxX = Math.min(buf.w - 1, Math.ceil(Math.max(x1, x2) + half + 1));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - half - 1));
  const maxY = Math.min(buf.h - 1, Math.ceil(Math.max(y1, y2) + half + 1));
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const tx = px + 0.5;
      const ty = py + 0.5;
      let t = len2 === 0 ? 0 : ((tx - x1) * dx + (ty - y1) * dy) / len2;
      t = clamp(t, 0, 1);
      const qx = x1 + t * dx;
      const qy = y1 + t * dy;
      const ddx = tx - qx;
      const ddy = ty - qy;
      if (ddx * ddx + ddy * ddy <= half * half) blendPixel(buf, px, py, color, alpha == null ? 1 : alpha);
    }
  }
}

function fillCircle(buf, cx, cy, radius, color, alpha) {
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const x1 = Math.min(buf.w - 1, Math.ceil(cx + radius + 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const y1 = Math.min(buf.h - 1, Math.ceil(cy + radius + 1));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      if (dx * dx + dy * dy <= radius * radius) blendPixel(buf, px, py, color, alpha == null ? 1 : alpha);
    }
  }
}

function fillPolygon(buf, points, color, alpha) {
  if (!points || points.length < 3) return;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    minY = Math.min(minY, points[i][1]);
    maxY = Math.max(maxY, points[i][1]);
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(buf.h - 1, Math.ceil(maxY));
  for (let py = y0; py <= y1; py++) {
    const sy = py + 0.5;
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if ((a[1] <= sy && b[1] > sy) || (b[1] <= sy && a[1] > sy)) {
        xs.push(a[0] + (sy - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
    }
    xs.sort(function (a, b) { return a - b; });
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xa = Math.max(0, Math.ceil(xs[i] - 0.5));
      const xb = Math.min(buf.w - 1, Math.floor(xs[i + 1] - 0.5));
      for (let px = xa; px <= xb; px++) blendPixel(buf, px, py, color, alpha == null ? 1 : alpha);
    }
  }
}

function strokeCubic(buf, p0, p1, p2, p3, width, color, alpha) {
  const steps = 90;
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
    const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
    strokeLine(buf, prev[0], prev[1], x, y, width, color, alpha);
    prev = [x, y];
  }
}

function drawIcon(buf) {
  const s = buf.w / 1024;
  function X(v) { return v * s; }
  function fillRect(x, y, w, h, r, color, alpha) { fillRoundedRect(buf, X(x), X(y), X(w), X(h), X(r), color, alpha); }
  function line(x1, y1, x2, y2, width, color, alpha) { strokeLine(buf, X(x1), X(y1), X(x2), X(y2), X(width), color, alpha); }
  function circle(cx, cy, radius, color, alpha) { fillCircle(buf, X(cx), X(cy), X(radius), color, alpha); }
  function polygon(points, color, alpha) {
    const p = [];
    for (let i = 0; i < points.length; i++) p.push([X(points[i][0]), X(points[i][1])]);
    fillPolygon(buf, p, color, alpha);
  }
  function cubic(p0, p1, p2, p3, width, color, alpha) {
    strokeCubic(buf, [X(p0[0]), X(p0[1])], [X(p1[0]), X(p1[1])], [X(p2[0]), X(p2[1])], [X(p3[0]), X(p3[1])], X(width), color, alpha);
  }

  // Rounded navy tile
  const tileX = 192, tileY = 192, tileW = 640, tileH = 640, tileR = 142;
  fillRoundedRect(buf, X(tileX), X(tileY), X(tileW), X(tileH), X(tileR), function (px, py) {
    const lx = (px / s - tileX) / tileW;
    const ly = (py / s - tileY) / tileH;
    const t = clamp(0.15 + lx * 0.35 + ly * 0.6, 0, 1);
    return [
      Math.round(NAVY_TOP[0] + (NAVY_BOTTOM[0] - NAVY_TOP[0]) * t),
      Math.round(NAVY_TOP[1] + (NAVY_BOTTOM[1] - NAVY_TOP[1]) * t),
      Math.round(NAVY_TOP[2] + (NAVY_BOTTOM[2] - NAVY_TOP[2]) * t)
    ];
  }, 1);
  // Soft inner bevel
  strokeRoundedRect(buf, X(tileX + 9), X(tileY + 9), X(tileW - 18), X(tileH - 18), X(tileR - 9), X(5), WHITE, 0.13);

  // Faint construction axes
  line(300, 430, 300, 780, 7, WHITE, 0.78);
  line(742, 440, 742, 780, 7, WHITE, 0.78);
  line(292, 712, 752, 712, 10, WHITE, 0.95);
  line(300, 608, 742, 608, 5, WHITE, 0.55);
  line(300, 648, 742, 648, 5, WHITE, 0.45);
  line(300, 688, 742, 688, 5, WHITE, 0.45);

  // Ascending white bars
  const bars = [
    [348, 520, 36, 86],
    [403, 475, 36, 132],
    [458, 432, 36, 176],
    [513, 386, 36, 220],
    [568, 334, 36, 270]
  ];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    fillRect(b[0], b[1], b[2], b[3], 5, WHITE, 0.98);
  }

  // Building frame and grid (left)
  line(338, 590, 590, 506, 11, WHITE, 1);
  line(338, 590, 590, 590, 9, WHITE, 1);
  const cols = [338, 388, 438, 488, 538, 590];
  for (let i = 0; i < cols.length; i++) line(cols[i], 590, cols[i], 712, 7, WHITE, 1);
  line(338, 651, 590, 651, 7, WHITE, 1);
  line(338, 712, 590, 712, 10, WHITE, 1);
  // Small top floor line under the sloping roof
  line(360, 568, 568, 500, 6, WHITE, 0.9);

  // Crane tower and truss
  line(632, 525, 632, 712, 10, WHITE, 1);
  line(664, 525, 664, 712, 10, WHITE, 1);
  line(632, 560, 664, 597, 7, WHITE, 1);
  line(664, 560, 632, 597, 7, WHITE, 1);
  line(632, 614, 664, 651, 7, WHITE, 1);
  line(664, 614, 632, 651, 7, WHITE, 1);
  line(632, 668, 664, 705, 7, WHITE, 1);
  line(664, 668, 632, 705, 7, WHITE, 1);
  // Crane boom
  line(494, 525, 682, 525, 11, WHITE, 1);
  line(494, 525, 588, 478, 9, WHITE, 1);
  line(588, 478, 682, 525, 9, WHITE, 1);
  line(535, 525, 535, 501, 6, WHITE, 1);
  line(588, 478, 588, 525, 6, WHITE, 1);
  line(632, 525, 632, 495, 6, WHITE, 1);
  // Hoist cable and hook
  line(512, 525, 512, 606, 6, WHITE, 1);
  circle(512, 621, 11, WHITE, 1);
  circle(512, 621, 4, NAVY_TOP, 1);
  line(512, 632, 512, 646, 6, WHITE, 1);

  // Orange growth arrow with white core
  const curve0 = [354, 560];
  const curve1 = [468, 544];
  const curve2 = [604, 492];
  const curve3 = [698, 330];
  cubic(curve0, curve1, curve2, curve3, 30, ORANGE, 1);
  cubic([354, 566], [470, 553], [611, 503], [705, 344], 15, WHITE, 1);
  // Secondary orange swoosh under the main curve
  cubic([548, 595], [618, 578], [674, 540], [707, 482], 12, ORANGE, 1);
  // Arrow head
  polygon([[739, 286], [648, 315], [712, 392]], ORANGE, 1);
  polygon([[722, 305], [670, 320], [704, 365]], WHITE, 1);

  // Subtle bottom glow inside the tile
  fillRoundedRect(buf, X(tileX + 30), X(tileY + tileH - 34), X(tileW - 60), X(7), X(3), WHITE, 0.07);
}

function downsample(src, size, factor) {
  const out = createBuffer(size, size);
  const area = factor * factor;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * src.w + (x * factor + dx)) * 4;
          const a = src.data[i + 3] / 255;
          sr += src.data[i] * a;
          sg += src.data[i + 1] * a;
          sb += src.data[i + 2] * a;
          sa += a;
        }
      }
      const j = (y * size + x) * 4;
      const alpha = sa / area;
      if (sa > 0) {
        out.data[j] = sr / sa;
        out.data[j + 1] = sg / sa;
        out.data[j + 2] = sb / sa;
        out.data[j + 3] = alpha * 255;
      }
    }
  }
  return out;
}

function render(size) {
  const ss = size >= 512 ? 2 : 4;
  const hi = createBuffer(size * ss, size * ss);
  drawIcon(hi);
  return downsample(hi, size, ss);
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(img) {
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  let p = 0;
  for (let y = 0; y < img.h; y++) {
    raw[p++] = 0;
    for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * 4;
      raw[p++] = img.data[i];
      raw[p++] = img.data[i + 1];
      raw[p++] = img.data[i + 2];
      raw[p++] = img.data[i + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  const blobs = [];
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const png = encodePng(img);
    const p = i * 16;
    dir[p] = img.w >= 256 ? 0 : img.w;
    dir[p + 1] = img.h >= 256 ? 0 : img.h;
    dir[p + 2] = 0;
    dir[p + 3] = 0;
    dir.writeUInt16LE(1, p + 4);
    dir.writeUInt16LE(32, p + 6);
    dir.writeUInt32LE(png.length, p + 8);
    dir.writeUInt32LE(offset, p + 12);
    offset += png.length;
    blobs.push(png);
  }
  return Buffer.concat([header, dir].concat(blobs));
}

function main() {
  const buildDir = path.join(ROOT, 'build');
  const rendererDir = path.join(ROOT, 'src', 'renderer');
  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(rendererDir, { recursive: true });

  const png512 = encodePng(render(512));
  fs.writeFileSync(path.join(buildDir, 'icon.png'), png512);
  fs.writeFileSync(path.join(rendererDir, 'icon.png'), png512);

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const ico = buildIco(sizes.map(function (n) { return render(n); }));
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);
  console.log('Generated build/icon.ico, build/icon.png and src/renderer/icon.png');
}

main();

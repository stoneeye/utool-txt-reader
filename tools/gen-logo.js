// 生成插件 logo.png（256x256，蓝紫渐变圆角方块 + 白色打开的书）
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

/* ---------- PNG 编码 ---------- */
const CRC_TABLE = (function () {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/* ---------- 几何 ---------- */
function inPoly(px, py, pts) {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    const s = Math.sign(cross);
    if (s === 0) continue;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

function inRoundedRect(px, py, x0, y0, x1, y1, r) {
  if (px < x0 || px > x1 || py < y0 || py > y1) return false;
  const cx = Math.min(Math.max(px, x0 + r), x1 - r);
  const cy = Math.min(Math.max(py, y0 + r), y1 - r);
  const dx = px - cx, dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function lerp(a, b, t) { return a + (b - a) * t; }

/* ---------- 场景（以 size x size 渲染） ---------- */
function sample(x, y, size) {
  // 背景：圆角方块渐变
  const m = Math.round(size * 0.03);
  const r = Math.round(size * 0.2);
  if (!inRoundedRect(x, y, m, m, size - m, size - m, r)) return [0, 0, 0, 0];

  const t = (x + y) / (2 * size);
  const cr = lerp(0x4f, 0x8b, t);
  const cg = lerp(0x7d, 0x5c, t);
  const cb = lerp(0xf3, 0xf6, t);

  // 书页（白色打开的书）
  const leftPage = [[size * 0.5, size * 0.30], [size * 0.26, size * 0.42], [size * 0.26, size * 0.62], [size * 0.5, size * 0.72]];
  const rightPage = [[size * 0.5, size * 0.30], [size * 0.74, size * 0.42], [size * 0.74, size * 0.62], [size * 0.5, size * 0.72]];
  const spineHalf = size * 0.014;
  if (Math.abs(x - size * 0.5) <= spineHalf && y >= size * 0.30 && y <= size * 0.72) {
    return [0xe0, 0xe4, 0xec, 255]; // 书脊浅灰
  }
  if (inPoly(x, y, leftPage) || inPoly(x, y, rightPage)) {
    return [255, 255, 255, 255];
  }
  return [Math.round(cr), Math.round(cg), Math.round(cb), 255];
}

function render(size) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = sample(x + 0.5, y + 0.5, size);
      const i = (y * size + x) * 4;
      buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3];
    }
  }
  return buf;
}

/* ---------- 2x 超采样后降采样到 256 ---------- */
const HI = 512;
const LO = 256;
const hi = render(HI);
const out = Buffer.alloc(LO * LO * 4);
for (let y = 0; y < LO; y++) {
  for (let x = 0; x < LO; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const i = ((y * 2 + dy) * HI + (x * 2 + dx)) * 4;
        const alpha = hi[i + 3] / 255;
        r += hi[i] * alpha; g += hi[i + 1] * alpha; b += hi[i + 2] * alpha; a += alpha;
      }
    }
    const i = (y * LO + x) * 4;
    const aa = a / 4;
    if (aa <= 0) { out[i + 3] = 0; continue; }
    out[i] = Math.round(r / a);
    out[i + 1] = Math.round(g / a);
    out[i + 2] = Math.round(b / a);
    out[i + 3] = Math.round(aa * 255);
  }
}

const png = encodePNG(LO, LO, out);
const dest = path.join(__dirname, '..', 'logo.png');
fs.writeFileSync(dest, png);
console.log('logo.png written:', dest, png.length, 'bytes');

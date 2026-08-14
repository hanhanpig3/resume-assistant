/* =========================================================
 * tools/make-icons.js —— 纯 Node（零依赖）生成 PWA 图标
 * 用法：node tools/make-icons.js
 * 产出：icons/icon-192.png、icon-512.png、icon-maskable-512.png、favicon 备用
 * 图形：深墨蓝底 + 白色简历卡片 + 古铜色解析箭头
 * ========================================================= */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'icons');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const C = {
  bg: [0x22, 0x38, 0x4b],
  paper: [0xff, 0xff, 0xff],
  line: [0xc3, 0xd0, 0xd9],
  accent: [0xa9, 0x7a, 0x45]
};

function createCanvas(size) {
  const buf = Buffer.alloc(size * size * 4);
  return {
    size, buf,
    px(x, y, c, a = 255) {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      const i = (y * size + x) * 4;
      const na = a / 255, oa = buf[i + 3] / 255;
      const outA = na + oa * (1 - na);
      for (let k = 0; k < 3; k++) {
        buf[i + k] = outA ? Math.round((c[k] * na + buf[i + k] * oa * (1 - na)) / outA) : 0;
      }
      buf[i + 3] = Math.round(outA * 255);
    },
    rect(x, y, w, h, c, a) {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.px(i, j, c, a);
    },
    roundRect(x, y, w, h, r, c) {
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          let dx = 0, dy = 0;
          if (i < r) dx = r - i; else if (i >= w - r) dx = i - (w - r - 1);
          if (j < r) dy = r - j; else if (j >= h - r) dy = j - (h - r - 1);
          const d = Math.hypot(dx, dy);
          if (d <= r) this.px(x + i, y + j, c, d > r - 1 ? Math.round(255 * (r - d)) : 255);
        }
      }
    },
    // 简易三角（向右箭头）
    triangle(cx, cy, s, c) {
      for (let j = -s; j <= s; j++) {
        const w = s - Math.abs(j);
        for (let i = 0; i <= w; i++) this.px(cx - s / 2 + i, cy + j, c);
      }
    }
  };
}

function png(canvas) {
  const { size, buf } = canvas;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    buf.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const chunks = [];
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

let TBL = null;
function crc32(buf) {
  if (!TBL) {
    TBL = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      TBL[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TBL[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

function draw(size, maskable) {
  const cv = createCanvas(size);
  const u = size / 100;                    // 百分比单位
  const pad = maskable ? 0 : 6 * u;        // maskable 需满幅出血

  // 背景
  if (maskable) cv.rect(0, 0, size, size, C.bg);
  else cv.roundRect(0, 0, size, size, Math.round(20 * u), C.bg);

  // 简历卡片
  const cw = Math.round(46 * u), ch = Math.round(58 * u);
  const cx = Math.round((size - cw) / 2 - 6 * u), cy = Math.round((size - ch) / 2);
  cv.roundRect(cx, cy, cw, ch, Math.round(4 * u), C.paper);

  // 文本线
  const lx = cx + Math.round(7 * u);
  const lw = cw - Math.round(14 * u);
  cv.rect(lx, cy + Math.round(9 * u), Math.round(lw * 0.55), Math.round(4.5 * u), C.accent);
  [20, 28, 36, 44].forEach((t, i) => {
    cv.rect(lx, cy + Math.round(t * u), Math.round(lw * (i % 2 ? 0.7 : 1)), Math.round(3 * u), C.line);
  });

  // 解析箭头（古铜色圆 + 白三角）
  const r = Math.round(15 * u);
  const ax = size - Math.round(24 * u) - pad / 2, ay = size - Math.round(24 * u) - pad / 2;
  for (let j = -r; j <= r; j++) {
    for (let i = -r; i <= r; i++) {
      const d = Math.hypot(i, j);
      if (d <= r) cv.px(ax + i, ay + j, C.accent, d > r - 1.2 ? 180 : 255);
    }
  }
  cv.triangle(ax + Math.round(1.5 * u), ay, Math.round(7 * u), C.paper);

  return png(cv);
}

const files = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true]
];
files.forEach(([name, size, mask]) => {
  fs.writeFileSync(path.join(OUT, name), draw(size, mask));
  console.log('generated icons/' + name);
});

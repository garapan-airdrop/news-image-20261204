// The World Today — front page of Friday 4 December 2026.
// A program that draws one newspaper front page (1024x1024 PNG) summing up
// the day's world news, using only the Node standard library: it rasterises
// its own 5x7 bitmap font and writes its own PNG encoder. Deterministic:
// no network, no clock, no randomness — two runs write identical bytes.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const W = 1024;
const H = 1024;

// ---- PNG encoding (colour type 2, 8-bit RGB, filter 0) --------------------

const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePng(rgb: Buffer, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + width * 3) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- Canvas ----------------------------------------------------------------

type RGB = [number, number, number];
const PAPER: RGB = [247, 242, 231];
const INK: RGB = [17, 17, 17];
const RED: RGB = [163, 22, 33];
const BLUE: RGB = [29, 53, 87];
const GREY: RGB = [107, 107, 107];
const LIGHT: RGB = [232, 226, 214];
const WHITE: RGB = [255, 255, 255];

class Canvas {
  buf = Buffer.alloc(W * H * 3);
  constructor() {
    for (let i = 0; i < W * H; i++) {
      this.buf[i * 3] = PAPER[0];
      this.buf[i * 3 + 1] = PAPER[1];
      this.buf[i * 3 + 2] = PAPER[2];
    }
  }
  px(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const o = (y * W + x) * 3;
    this.buf[o] = c[0];
    this.buf[o + 1] = c[1];
    this.buf[o + 2] = c[2];
  }
  rect(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) this.px(i, j, c);
  }
  frame(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
    this.rect(x, y, w, t, c);
    this.rect(x, y + h - t, w, t, c);
    this.rect(x, y, t, h, c);
    this.rect(x + w - t, y, t, h, c);
  }
  hline(x: number, y: number, w: number, c: RGB, t = 1): void {
    this.rect(x, y, w, t, c);
  }
  vline(x: number, y: number, h: number, c: RGB, t = 1): void {
    this.rect(x, y, t, h, c);
  }
  // Bresenham line.
  line(x0: number, y0: number, x1: number, y1: number, c: RGB, t = 1): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.rect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++)
        if (x * x + y * y <= r * r) this.px(cx + x, cy + y, c);
  }
  ring(cx: number, cy: number, r: number, c: RGB, t = 2): void {
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (d <= r && d > r - t) this.px(cx + x, cy + y, c);
      }
  }
}

// ---- 5x7 bitmap font (each glyph: 7 rows of 5 bits) -----------------------
// Rows are written as five-character strings, "1" = ink. Only capitals,
// digits and the punctuation the page needs.

const GLYPHS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "+": ["00000", "00100", "00100", "01110", "00100", "00100", "00000"],
  "=": ["00000", "00000", "01110", "00000", "01110", "00000", "00000"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  '"': ["01010", "01010", "00000", "00000", "00000", "00000", "00000"],
  "[": ["01110", "01000", "01000", "01000", "01000", "01000", "01110"],
  "]": ["01110", "00010", "00010", "00010", "00010", "00010", "01110"],
};

// ---- Text ------------------------------------------------------------------
// One glyph cell is 5*scale wide plus 1*scale of spacing; height 7*scale.

function charW(scale: number): number {
  return 6 * scale;
}
function textW(s: string, scale: number): number {
  return s.length * charW(scale) - scale;
}

function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB): void {
  let cx = x;
  for (const ch of s) {
    const g = GLYPHS[ch] ?? GLYPHS["?"];
    for (let r = 0; r < 7; r++) {
      const row = g[r];
      for (let col = 0; col < 5; col++) {
        if (row[col] === "1") cv.rect(cx + col * scale, y + r * scale, scale, scale, c);
      }
    }
    cx += charW(scale);
  }
}

function drawTextCentered(cv: Canvas, s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(cv, s, cx - Math.floor(textW(s, scale) / 2), y, scale, c);
}

// Greedy word wrap to maxWidth pixels; returns the lines.
function wrap(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur === "" ? w : cur + " " + w;
    if (textW(trial, scale) <= maxW) {
      cur = trial;
    } else {
      if (cur !== "") lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

function drawPara(cv: Canvas, s: string, x: number, y: number, maxW: number, scale: number, c: RGB, lh: number): number {
  const lines = wrap(s, maxW, scale);
  for (let i = 0; i < lines.length; i++) drawText(cv, lines[i], x, y + i * lh, scale, c);
  return y + lines.length * lh;
}

// A kicker: small red label with a rule under it.
function kicker(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB = RED): number {
  drawText(cv, s, x, y, scale, c);
  return y + 7 * scale + 4;
}

// Headline: wrapped, bold-feeling (drawn twice, 1px offset) for weight.
function headline(cv: Canvas, s: string, x: number, y: number, maxW: number, scale: number, c: RGB = INK): number {
  const lines = wrap(s, maxW, scale);
  const lh = 7 * scale + 4;
  for (let i = 0; i < lines.length; i++) {
    drawText(cv, lines[i], x, y + i * lh, scale, c);
    drawText(cv, lines[i], x + 1, y + i * lh, scale, c);
  }
  return y + lines.length * lh;
}

// ---- Illustrations (flat, geometric, drawn from shapes) --------------------

// A parliament house: plinth, columns, pediment and dome, with a small flag.
function drawParliament(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.frame(x, y, w, h, INK, 2);
  const baseY = y + h - 18;
  cv.rect(x + 8, baseY, w - 16, 10, BLUE);
  const colW = 14;
  const gap = (w - 16 - 5 * colW) / 6;
  for (let i = 0; i < 5; i++) {
    const cx = x + 8 + gap + i * (colW + gap);
    cv.rect(cx, y + 62, colW, baseY - (y + 62), BLUE);
  }
  cv.rect(x + 8, y + 54, w - 16, 8, BLUE);
  // Pediment triangle.
  const midX = x + Math.floor(w / 2);
  for (let r = 0; r < 22; r++) {
    const half = Math.floor((22 - r) * (w / 2 - 20) / 22);
    cv.hline(midX - half, y + 32 + r, half * 2, BLUE);
  }
  // Dome.
  cv.circle(midX, y + 32, 16, RED);
  cv.rect(midX - 16, y + 32, 32, 4, RED);
  // Flag.
  cv.vline(midX, y + 4, 14, INK, 2);
  cv.rect(midX + 2, y + 4, 18, 10, RED);
}

// City skyline at dusk with smoke rising from one building.
function drawSkyline(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.frame(x, y, w, h, INK, 2);
  const baseY = y + h - 8;
  cv.rect(x + 2, baseY, w - 4, 6, INK);
  const heights = [0.55, 0.8, 0.45, 0.95, 0.6, 0.75, 0.5];
  const bw = Math.floor((w - 4) / heights.length);
  for (let i = 0; i < heights.length; i++) {
    const bh = Math.floor((h - 20) * heights[i]);
    const bx = x + 2 + i * bw;
    cv.rect(bx + 2, baseY - bh, bw - 4, bh, BLUE);
    // Lit windows.
    for (let wy = baseY - bh + 8; wy < baseY - 8; wy += 14)
      for (let wx = bx + 6; wx < bx + bw - 8; wx += 12)
        if ((wx + wy) % 3 === 0) cv.rect(wx, wy, 4, 5, [255, 214, 120]);
  }
  // Smoke puffs above the tallest building.
  const sx = x + 2 + 3 * bw + Math.floor(bw / 2);
  cv.circle(sx - 8, y + 26, 9, GREY);
  cv.circle(sx + 4, y + 16, 11, GREY);
  cv.circle(sx + 14, y + 8, 7, GREY);
  // A small red burst at the rooftop.
  cv.rect(sx - 2, baseY - Math.floor((h - 20) * 0.95) - 8, 4, 8, RED);
}

// A warming globe: circled world with rising heat waves.
function drawGlobe(cv: Canvas, x: number, y: number, w: number, h: number): void {
  cv.frame(x, y, w, h, INK, 2);
  const cx = x + Math.floor(w / 2);
  const cy = y + h - 24;
  const r = Math.floor((h - 18) / 2);
  cv.ring(cx, cy, r, BLUE, 3);
  cv.hline(cx - r + 6, cy - Math.floor(r / 2), (r - 6) * 2, BLUE, 2);
  cv.hline(cx - r + 2, cy, (r - 2) * 2, BLUE, 2);
  cv.hline(cx - r + 6, cy + Math.floor(r / 2), (r - 6) * 2, BLUE, 2);
  // Heat waves rising above the globe.
  for (let k = -1; k <= 1; k++) {
    const wx = cx + k * 30;
    for (let s = 0; s < 3; s++) {
      const yy = y + 6 + s * 3;
      const xx = wx + (s % 2 === 0 ? 4 : -4);
      cv.rect(xx, yy, 4, 4, RED);
    }
  }
}

// ---- Front page ------------------------------------------------------------

function buildPage(): Buffer {
  const cv = new Canvas();
  const MX = 36; // side margin
  const CW = W - 2 * MX; // content width = 952

  // Top rules + masthead.
  cv.hline(MX, 22, CW, RED, 4);
  drawTextCentered(cv, "THE WORLD TODAY", W / 2, 34, 6, INK);
  cv.hline(MX, 86, CW, INK, 2);
  drawTextCentered(cv, "FRIDAY, 4 DECEMBER 2026", W / 2, 96, 3, RED);
  cv.hline(MX, 124, CW, INK, 2);
  drawTextCentered(cv, "ONE DAY, ONE PAGE, THE WHOLE WORLD", W / 2, 132, 2, GREY);
  cv.hline(MX, 154, CW, INK, 4);

  // ---- Lead story: India ----
  let y = kicker(cv, "INDIA - NEW DELHI", MX, 168, 2);
  y = headline(cv, "PARLIAMENT PASSES WOMEN'S RESERVATION BILLS", MX, y + 2, CW, 4);
  const bodyY = y + 8;
  const illW = 300;
  const illH = 132;
  drawParliament(cv, MX + CW - illW, bodyY, illW, illH);
  drawPara(
    cv,
    "THE RAJYA SABHA VOTED 177-65 TO CLEAR THE CONSTITUTION (132ND AMENDMENT) BILL, THE DELIMITATION BILL AND A COMPANION LAW, PAVING THE WAY FOR RESERVED SEATS FOR WOMEN IN PARLIAMENT AND STATE ASSEMBLIES.",
    MX, bodyY + 4, CW - illW - 24, 2, INK, 18,
  );
  const leadEnd = bodyY + illH;
  cv.hline(MX, leadEnd + 14, CW, INK, 2);

  // ---- Middle row: two stories ----
  const midY = leadEnd + 28;
  const colW = Math.floor((CW - 24) / 2);
  const col2X = MX + colW + 24;

  let y1 = kicker(cv, "UKRAINE - KYIV", MX, midY, 2);
  y1 = headline(cv, "KYIV MALL HIT AS STRIKES ENTER THIRD DAY", MX, y1 + 2, colW, 3);
  drawSkyline(cv, MX, y1 + 8, colW, 64);
  const y1End = drawPara(
    cv,
    "FOUR PEOPLE WERE KILLED WHEN A RUSSIAN STRIKE HIT A KYIV SHOPPING MALL, AFTER DAYS OF HEAVY ATTACKS.",
    MX, y1 + 80, colW, 2, INK, 18,
  );

  let y2 = kicker(cv, "CLIMATE - GENEVA", col2X, midY, 2);
  y2 = headline(cv, "STRONGEST EL NINO ON RECORD TO PEAK", col2X, y2 + 2, colW, 3);
  drawGlobe(cv, col2X, y2 + 8, colW, 64);
  const y2End = drawPara(
    cv,
    "THE UN WEATHER AGENCY SAYS SEAS WILL AVERAGE 3.7C ABOVE NORMAL, WITH THE EVENT RUNNING INTO 2027.",
    col2X, y2 + 80, colW, 2, INK, 18,
  );
  const midEnd = Math.max(y1End, y2End);
  cv.hline(MX, midEnd + 12, CW, INK, 2);

  // ---- Bottom row: three stories ----
  const botY = midEnd + 26;
  const col3W = Math.floor((CW - 48) / 3);
  const bx2 = MX + col3W + 24;
  const bx3 = MX + 2 * (col3W + 24);

  let z1 = kicker(cv, "MIDDLE EAST", MX, botY, 2);
  z1 = headline(cv, "UAE QUITS SUDAN PEACE GROUP", MX, z1 + 2, col3W, 3);
  const z1End = drawPara(
    cv,
    "ABU DHABI LEAVES THE QUAD MEDIATING SUDAN'S WAR OVER DIFFERENCES ON PEACE.",
    MX, z1 + 8, col3W, 2, INK, 18,
  );

  let z2 = kicker(cv, "AFRICA - UNITED NATIONS", bx2, botY, 2);
  z2 = headline(cv, "UN SEEKS $2.8BN TO FIGHT HUNGER", bx2, z2 + 2, col3W, 3);
  const z2End = drawPara(
    cv,
    "THE UN APPEALS FOR AID FOR THE HORN OF AFRICA AS FAMINE RISK GROWS.",
    bx2, z2 + 8, col3W, 2, INK, 18,
  );

  let z3 = kicker(cv, "SCIENCE", bx3, botY, 2);
  z3 = headline(cv, "MATH'S $1M PRIZE IN LIMBO AFTER AI PROOF", bx3, z3 + 2, col3W, 3);
  const z3End = drawPara(
    cv,
    "THE INSTITUTE IS UNDECIDED ON ITS $1M RIEMANN PRIZE FOR THE AI-BUILT PROOF.",
    bx3, z3 + 8, col3W, 2, INK, 18,
  );
  const botEnd = Math.max(z1End, z2End, z3End);
  cv.hline(MX, botEnd + 10, CW, INK, 2);

  // ---- Also today ----
  const atY = botEnd + 24;
  drawText(cv, "ALSO TODAY", MX, atY, 2, RED);
  const atItems: [string, string][] = [
    ["CHESS", "GUKESH DRAWS GAME 7 IN GENEVA"],
    ["TECH", "NVIDIA CHIEF GRILLED BY THE US SENATE"],
    ["ASIA", "KIM ENDS CHINA VISIT AFTER TALKS WITH XI"],
  ];
  for (let i = 0; i < 3; i++) {
    const ix = i === 0 ? MX : i === 1 ? bx2 : bx3;
    const iy = atY + 22;
    drawText(cv, atItems[i][0] + " -", ix, iy, 2, RED);
    drawPara(cv, atItems[i][1], ix, iy + 18, col3W, 2, INK, 18);
  }
  const atEnd = atY + 22 + 18 + 2 * 18;

  // ---- Footer ----
  cv.hline(MX, atEnd + 10, CW, INK, 4);
  drawTextCentered(cv, "THE WORLD TODAY - FRIDAY, 4 DECEMBER 2026", W / 2, atEnd + 20, 2, INK);
  drawTextCentered(cv, "SOURCES: REUTERS, BBC, WMO, UNITED NATIONS", W / 2, atEnd + 40, 1, GREY);

  return encodePng(cv.buf, W, H);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  const png = buildPage();
  writeFileSync(`${outDir}/entry.png`, png);
  console.log(`wrote ${outDir}/entry.png (${png.length} bytes, ${W}x${H})`);
}

main();



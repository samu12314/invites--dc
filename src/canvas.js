const path = require('node:path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const FONT_FILE = path.join(__dirname, '..', 'assets', 'DejaVuSans-Bold.ttf');
try {
  GlobalFonts.registerFromPath(FONT_FILE, 'GameFont');
} catch (err) {
  console.warn('[canvas] No pude registrar la fuente:', err.message);
}
const FONT = 'GameFont, sans-serif';

const W = 760;
const H = 280;

/** La fuente solo dibuja letras latinas, griegas y cirílicas: quitamos emojis y símbolos raros. */
function safeText(value, max = 22, fallback = 'Jugador') {
  const cleaned = String(value ?? '')
    .replace(/[^\u0020-\u007E\u00A1-\u024F\u0370-\u03FF\u0400-\u04FF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

async function loadAvatar(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

function fitFont(ctx, str, maxWidth, startSize, minSize = 16) {
  let size = startSize;
  do {
    ctx.font = `${size}px ${FONT}`;
    if (ctx.measureText(str).width <= maxWidth) break;
    size -= 2;
  } while (size > minSize);
  return size;
}

function drawAvatar(ctx, img, cx, cy, r, { gray = false } = {}) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (!img) {
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, '#5865f2');
    g.addColorStop(1, '#2b2d7c');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  } else if (gray) {
    const size = r * 2;
    const tmp = createCanvas(size, size);
    const tctx = tmp.getContext('2d');
    tctx.drawImage(img, 0, 0, size, size);
    const data = tctx.getImageData(0, 0, size, size);
    for (let i = 0; i < data.data.length; i += 4) {
      const lum = data.data[i] * 0.3 + data.data[i + 1] * 0.59 + data.data[i + 2] * 0.11;
      data.data[i] = lum * 0.8;
      data.data[i + 1] = lum * 0.8;
      data.data[i + 2] = lum * 0.8;
    }
    tctx.putImageData(data, 0, 0);
    ctx.drawImage(tmp, cx - r, cy - r, size, size);
  } else {
    ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  }
  ctx.restore();
}

/** Tambor de revólver con 6 cámaras; una lleva la bala. */
function drawCylinder(ctx, cx, cy, r, bulletColor = '#ff4655') {
  ctx.save();
  ctx.fillStyle = '#2a2c36';
  ctx.strokeStyle = '#8b8fa3';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    const x = cx + Math.cos(angle) * r * 0.62;
    const y = cy + Math.sin(angle) * r * 0.62;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = i === 0 ? bulletColor : '#12131a';
    ctx.fill();
    ctx.strokeStyle = '#555a70';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.12, 0, Math.PI * 2);
  ctx.fillStyle = '#8b8fa3';
  ctx.fill();
  ctx.restore();
}

function drawStar(ctx, cx, cy, outer, inner, color) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI * i) / 5 - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function background(ctx, from, to, glowColor, glowX) {
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, from);
  bg.addColorStop(1, to);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(glowX, H / 2, 10, glowX, H / 2, 220);
  glow.addColorStop(0, glowColor);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
}

/** Imagen "ELIMINADO" con el avatar en gris y una X roja. */
async function eliminationCard({ name, avatarUrl, remaining }) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const avatar = await loadAvatar(avatarUrl);

  background(ctx, '#12131c', '#3a0d18', 'rgba(255,70,85,0.35)', 150);

  const cx = 150;
  const cy = 140;
  const r = 90;
  drawAvatar(ctx, avatar, cx, cy, r, { gray: true });
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.strokeStyle = '#ff4655';
  ctx.lineWidth = 8;
  ctx.stroke();

  ctx.save();
  ctx.strokeStyle = 'rgba(255,70,85,0.9)';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  const d = r * 0.55;
  ctx.beginPath();
  ctx.moveTo(cx - d, cy - d);
  ctx.lineTo(cx + d, cy + d);
  ctx.moveTo(cx + d, cy - d);
  ctx.lineTo(cx - d, cy + d);
  ctx.stroke();
  ctx.restore();

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ff4655';
  ctx.font = `56px ${FONT}`;
  ctx.fillText('ELIMINADO', 285, 108);

  const label = safeText(name);
  ctx.fillStyle = '#ffffff';
  fitFont(ctx, label, 400, 40);
  ctx.fillText(label, 285, 166);

  ctx.fillStyle = '#a7a9b8';
  ctx.font = `24px ${FONT}`;
  ctx.fillText(`Quedan ${remaining} ${remaining === 1 ? 'participante' : 'participantes'}`, 285, 214);

  drawCylinder(ctx, 700, 232, 30);

  ctx.fillStyle = '#ff4655';
  ctx.fillRect(0, H - 8, W, 8);

  return canvas.toBuffer('image/png');
}

/** Imagen "GANADOR" con marco dorado. */
async function winnerCard({ name, avatarUrl, prize }) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const avatar = await loadAvatar(avatarUrl);

  background(ctx, '#17130a', '#4d3d08', 'rgba(255,204,51,0.4)', 150);

  const cx = 150;
  const cy = 140;
  const r = 90;
  drawAvatar(ctx, avatar, cx, cy, r);
  const ring = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ring.addColorStop(0, '#fff3b0');
  ring.addColorStop(0.5, '#f1c40f');
  ring.addColorStop(1, '#b8860b');
  ctx.beginPath();
  ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
  ctx.strokeStyle = ring;
  ctx.lineWidth = 10;
  ctx.stroke();

  drawStar(ctx, 60, 50, 16, 7, '#f1c40f');
  drawStar(ctx, 240, 36, 11, 5, '#fff3b0');
  drawStar(ctx, 705, 50, 18, 8, '#f1c40f');
  drawStar(ctx, 640, 238, 12, 5, '#fff3b0');

  ctx.textBaseline = 'alphabetic';
  const title = ctx.createLinearGradient(285, 50, 285, 110);
  title.addColorStop(0, '#fff3b0');
  title.addColorStop(1, '#f1c40f');
  ctx.fillStyle = title;
  ctx.font = `60px ${FONT}`;
  ctx.fillText('GANADOR', 285, 110);

  const label = safeText(name);
  ctx.fillStyle = '#ffffff';
  fitFont(ctx, label, 430, 42);
  ctx.fillText(label, 285, 168);

  const prizeLabel = safeText(prize, 40, 'Premio sorpresa');
  ctx.fillStyle = '#f1c40f';
  fitFont(ctx, `Premio: ${prizeLabel}`, 430, 26, 14);
  ctx.fillText(`Premio: ${prizeLabel}`, 285, 216);

  ctx.fillStyle = '#f1c40f';
  ctx.fillRect(0, H - 8, W, 8);

  return canvas.toBuffer('image/png');
}

module.exports = { eliminationCard, winnerCard, safeText };

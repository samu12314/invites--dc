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


/* ---------------------------------------------------------------
 * Imagen de la palabra (minijuego "Escribe rápido")
 * La palabra se dibuja EXACTAMENTE como se escribió: mayúsculas, tildes, comas...
 * ------------------------------------------------------------- */
const WORD_W = 1000;
const WORD_H = 400;
const WORD_MAX_CHARS = 45;
// Letras, números y signos de un teclado en español (todos tienen glifo en la fuente).
const ALLOWED_CHARS = /^[\u0021-\u007E\u00A1-\u00AC\u00AE-\u00FF\u0100-\u017F]+$/;
const TINTS = ['#ffffff', '#fff3b0', '#b8f2ff'];

const scratchCtx = () => createCanvas(8, 8).getContext('2d');

function textWidth(ctx, line, spacing) {
  const chars = [...line];
  let total = 0;
  for (const ch of chars) total += ctx.measureText(ch).width;
  return total + spacing * Math.max(0, chars.length - 1);
}

/** Busca el tamaño de letra más grande con el que la palabra cabe en máximo 3 líneas. */
function layoutWord(ctx, word) {
  const maxWidth = WORD_W - 130;
  const maxHeight = 235;
  const tokens = word.split(' ');
  for (let size = 108; size >= 28; size -= 2) {
    ctx.font = `${size}px ${FONT}`;
    const spacing = Math.max(2, Math.round(size * 0.07));
    const lines = [];
    let current = '';
    let fits = true;
    for (const token of tokens) {
      if (textWidth(ctx, token, spacing) > maxWidth) {
        fits = false;
        break;
      }
      const candidate = current ? `${current} ${token}` : token;
      if (textWidth(ctx, candidate, spacing) <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = token;
      }
    }
    if (!fits) continue;
    lines.push(current);
    const lineHeight = size * 1.3;
    if (lines.length > 3 || lines.length * lineHeight > maxHeight) continue;
    return { size, spacing, lines, lineHeight };
  }
  return null;
}

/** Devuelve un mensaje de error si la palabra no se puede usar, o null si está bien. */
function checkWord(raw) {
  const word = String(raw ?? '');
  if (!word.trim()) return 'Escribe una palabra.';
  if (/\s/.test(word)) return 'Tiene que ser **una sola palabra**, sin espacios.';
  if ([...word].length > WORD_MAX_CHARS) return `Máximo ${WORD_MAX_CHARS} caracteres.`;
  if (!ALLOWED_CHARS.test(word)) {
    const bad = [...new Set([...word].filter((ch) => !ALLOWED_CHARS.test(ch)))].slice(0, 6).join('  ');
    return `Hay caracteres que la imagen no puede dibujar con claridad: ${bad}\nUsa letras, números, tildes, ñ y signos del teclado.`;
  }
  if (!layoutWord(scratchCtx(), word)) return 'Es demasiado larga para caber en la imagen. Acórtala un poco.';
  return null;
}

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Imagen con la palabra para copiar. Lleva un poco de "ruido" detrás y letras
 * ligeramente movidas para que sea difícil que un lector de texto (OCR) la copie sola.
 */
async function wordCard({ word, badge = 'PALABRA', color = '#5865f2' }) {
  const ctx0 = scratchCtx();
  const layout = layoutWord(ctx0, word);
  if (!layout) throw new Error('La palabra no cabe en la imagen.');

  const canvas = createCanvas(WORD_W, WORD_H);
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, WORD_W, WORD_H);
  bg.addColorStop(0, '#10121c');
  bg.addColorStop(1, '#2a1b47');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WORD_W, WORD_H);

  // Ruido de fondo (detrás del texto, no lo tapa)
  for (let i = 0; i < 18; i += 1) {
    ctx.beginPath();
    ctx.moveTo(Math.random() * WORD_W, Math.random() * WORD_H);
    ctx.lineTo(Math.random() * WORD_W, Math.random() * WORD_H);
    ctx.strokeStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.09})`;
    ctx.lineWidth = 1 + Math.random() * 2.5;
    ctx.stroke();
  }
  for (let i = 0; i < 320; i += 1) {
    ctx.beginPath();
    ctx.arc(Math.random() * WORD_W, Math.random() * WORD_H, 1 + Math.random() * 2.2, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.14})`;
    ctx.fill();
  }

  // Encabezado
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#a7a9b8';
  ctx.font = `26px ${FONT}`;
  ctx.fillText('COPIA LA PALABRA', 50, 58);

  ctx.font = `22px ${FONT}`;
  const badgeW = ctx.measureText(badge).width + 40;
  roundedRect(ctx, WORD_W - 50 - badgeW, 30, badgeW, 38, 19);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge, WORD_W - 50 - badgeW / 2, 50);

  // Palabra, letra por letra
  ctx.font = `${layout.size}px ${FONT}`;
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 8;
  const centerY = 212;
  let tint = 0;
  layout.lines.forEach((line, index) => {
    const y = centerY + (index - (layout.lines.length - 1) / 2) * layout.lineHeight;
    const chars = [...line];
    let x = WORD_W / 2 - textWidth(ctx, line, layout.spacing) / 2;
    for (const ch of chars) {
      const w = ctx.measureText(ch).width;
      if (ch !== ' ') {
        ctx.save();
        ctx.translate(x + w / 2, y + (Math.random() - 0.5) * layout.size * 0.07);
        ctx.rotate((Math.random() - 0.5) * 0.08);
        ctx.fillStyle = TINTS[tint % TINTS.length];
        ctx.fillText(ch, 0, 0);
        ctx.restore();
        tint += 1;
      }
      x += w + layout.spacing;
    }
  });
  ctx.shadowBlur = 0;

  // Pie
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8b8fa3';
  ctx.font = `20px ${FONT}`;
  ctx.fillText('Cópiala igual: mayúsculas, minúsculas, tildes y signos', WORD_W / 2, WORD_H - 24);

  ctx.fillStyle = color;
  ctx.fillRect(0, WORD_H - 8, WORD_W, 8);

  return canvas.toBuffer('image/png');
}

module.exports = { eliminationCard, winnerCard, safeText, wordCard, checkWord, WORD_MAX_CHARS };

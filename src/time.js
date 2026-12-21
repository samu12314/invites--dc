/** Utilidades de tiempo compartidas por el panel y los minijuegos. */

/** "90s", "2m", "1h" (con unidad obligatoria). Devuelve segundos o null si no es válido. */
function parseDuration(raw, min = 15, max = 3600) {
  const m = String(raw || '').trim().toLowerCase().match(/^(\d+)\s*(s|seg|segundos?|m|min|minutos?|h|horas?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2][0];
  const seconds = unit === 's' ? n : unit === 'm' ? n * 60 : n * 3600;
  return seconds >= min && seconds <= max ? seconds : null;
}

/** Pausa entre eliminaciones: "6", "6s" o "1m". Entre 1 y 120 segundos. */
function parseDelay(raw) {
  const m = String(raw || '').trim().toLowerCase().match(/^(\d+)\s*(s|seg|segundos?|m|min|minutos?)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const seconds = m[2] && m[2][0] === 'm' ? n * 60 : n;
  return seconds >= 1 && seconds <= 120 ? seconds : null;
}

function formatSeconds(s) {
  if (s % 3600 === 0) return `${s / 3600} h`;
  if (s % 60 === 0) return `${s / 60} min`;
  if (s > 60) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${s} s`;
}

/** 1220 ms -> "1.22s", 3000 ms -> "3s", 75300 ms -> "1 min 15.3s". */
function formatElapsed(ms) {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 60) return `${Number(seconds.toFixed(2))}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${Number((seconds - minutes * 60).toFixed(2))}s`;
}

module.exports = { parseDuration, parseDelay, formatSeconds, formatElapsed };

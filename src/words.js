const crypto = require('node:crypto');

/**
 * Palabras para "Escribe rápido".
 * Todo se escribe tal cual aparece: mayúsculas, tildes, comas y signos cuentan.
 * Solo usamos caracteres que se pueden teclear en un teclado en español.
 */

const EASY = [
  'casa', 'perro', 'gato', 'luna', 'mesa', 'silla', 'libro', 'playa', 'pelota', 'flor',
  'nube', 'cielo', 'fuego', 'tierra', 'agua', 'leche', 'queso', 'mono', 'pato', 'vaca',
  'oveja', 'tigre', 'zorro', 'lobo', 'pollo', 'sapo', 'rana', 'isla', 'sol', 'dedo',
  'mano', 'boca', 'nariz', 'cara', 'pierna', 'brazo', 'coche', 'tren', 'barco', 'moto',
  'bici', 'calle', 'puerta', 'techo', 'pared', 'cama', 'mundo', 'tiempo', 'dulce', 'verde',
  'rojo', 'azul', 'negro', 'blanco', 'fuerte', 'grande', 'feliz', 'juego', 'taza', 'plato',
  'vaso', 'llave', 'reloj', 'carta', 'papel', 'goma', 'mochila', 'amigo', 'fiesta', 'pastel',
];

const MEDIUM = [
  'computadora', 'mariposa', 'aventura', 'chocolate', 'bicicleta', 'murciélago', 'teléfono',
  'escalera', 'helicóptero', 'universo', 'pingüino', 'cumpleaños', 'guitarra', 'elefante',
  'refrigerador', 'montaña', 'ventilador', 'calcetines', 'paraguas', 'hormiga', 'dinosaurio',
  'planeta', 'castillo', 'caramelo', 'relámpago', 'terremoto', 'trampolín', 'ardilla', 'cangrejo',
  'dragón', 'fantasma', 'pirámide', 'vitamina', 'zapatilla', 'teclado', 'pantalla', 'auriculares',
  'volcán', 'esmeralda', 'tiburón', 'delfín', 'medianoche', 'rompecabezas', 'sacapuntas',
  'lavadora', 'microondas', 'escritorio', 'melocotón', 'sandía', 'pimiento', 'camiseta',
  'linterna', 'brújula', 'tesoro', 'naufragio', 'submarino', 'astronauta', 'cohete', 'galaxia',
  'eclipse', 'tormenta', 'aguacero', 'carrusel', 'acordeón', 'trompeta', 'bailarín', 'campeón',
  'canción', 'corazón', 'estrella', 'jardín', 'Colombia', 'México', 'Argentina', 'Medellín',
  'Bogotá', 'Cartagena', 'Antioquia',
];

const HARD = [
  'otorrinolaringólogo', 'paralelepípedo', 'desafortunadamente', 'anticonstitucionalmente',
  'esternocleidomastoideo', 'electroencefalografía', 'extraordinariamente', 'desoxirribonucleico',
  'incomprensiblemente', 'institucionalización', 'contrarrevolucionario', 'Constantinopla',
  'Tegucigalpa', 'Popocatépetl', 'Teotihuacán', 'Quetzalcóatl', 'electrodoméstico',
  'desproporcionadamente', 'biodegradabilidad', 'paleontólogo', 'hipopótamo', 'inconstitucionalidad',
  'Tenochtitlán', 'Cundinamarca', 'Bucaramanga', 'Aguascalientes', 'Huitzilopochtli', 'Xochimilco',
  'Nezahualcóyotl', 'Superlativamente', 'Electromagnético', 'Arqueológicamente', 'Interdisciplinario',
  'Telecomunicaciones', 'Responsabilidad', 'Imprescindible', 'Inconmensurable', 'Desenfrenadamente',
  'Chimborazo', 'Cochabamba', 'Guanajuato', 'Pingüinoemperador', 'Otorrinolaringología',
];

// Una sola palabra siempre (sin espacios): larguísimas o con mayúsculas, tildes, números y signos mezclados.
const IMPOSSIBLE = [
  'Hipopotomonstrosesquipedaliofobia',
  'Paraclorobenzilpirrolidinoetilbenzimidazol',
  'Electroencefalografistas',
  'Esternocleidooccipitomastoideo',
  'Desoxirribonucleoproteínas',
  'Neumoultramicroscopicosilicovolcanoconiosis',
  'Contrarrevolucionariamente',
  'Otorrinolaringológicamente',
  'Desparangaricutirimicuarizar',
  'Parangaricutirimícuaro',
  'Ñoño_Gómez-92&Cía.(S.A.)',
  'Qüe#Pingüino$Feliz%2026!',
  'Jirafa-Ñandú_Ü=2+2;¿no?',
  'Mi_Contraseña-Súper_Secreta:"Ñu#2026"',
  'Camión3+Avión4=¿Siete?',
  '¡Cuidado,Ñoquis,Ahí!(Sí)',
  'Ñandú.Ñu.Ñoño.Ñaña',
  'Árbol,Canción&Niño#7',
  'Ayer,7:45p.m.,vi3águilas.',
  'PingüinoAzúcarÑandú',
  'ÁrbolÉlÍndigoÓvaloÚnico',
  'Güero.Güera.Pingüe.Argüir',
  'Cigüeña_Ñoña-Güira',
  'aEiOu-ÁéÍóÚ-üÜ-ñÑ',
  'Zapatería"LaÑapa"-No.45(Sur)',
  'Murciélago_Hindú+Kiwi=¡Qué!',
  'Tren#5,Vagón-9;Ñu&Búho',
];

const DIFFICULTIES = {
  facil: { label: 'Fácil', emoji: '🟢', limitSeconds: 60, color: '#3ba55d', words: EASY },
  medio: { label: 'Medio', emoji: '🟡', limitSeconds: 90, color: '#f1c40f', words: MEDIUM },
  dificil: { label: 'Difícil', emoji: '🟠', limitSeconds: 150, color: '#fa8231', words: HARD },
  imposible: { label: 'Imposible', emoji: '🔴', limitSeconds: 240, color: '#ed4245', words: IMPOSSIBLE },
  troll: { label: 'Troll', emoji: '🤪', limitSeconds: 120, color: '#eb459e', words: null },
};

// Sin I, l, O ni 0: en la imagen se confunden y sería injusto.
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '123456789';

const randomInt = (max) => crypto.randomInt(max);
const choice = (chars) => chars[randomInt(chars.length)];

/** Palabra troll tipo `A8m1n2JcnD9`: mayúsculas, minúsculas y números mezclados. */
function trollWord() {
  const length = 10 + randomInt(4); // 10 a 13
  const chars = [choice(UPPER), choice(UPPER), choice(LOWER), choice(LOWER), choice(DIGITS), choice(DIGITS)];
  const all = UPPER + LOWER + DIGITS;
  while (chars.length < length) chars.push(choice(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const recent = [];

/** Elige una palabra de la dificultad, evitando repetir las últimas que salieron. */
function pickWord(difficulty) {
  if (difficulty === 'troll') return trollWord();
  const bank = DIFFICULTIES[difficulty]?.words || EASY;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const word = bank[randomInt(bank.length)];
    if (!recent.includes(word)) {
      recent.push(word);
      if (recent.length > 25) recent.shift();
      return word;
    }
  }
  return bank[randomInt(bank.length)];
}

module.exports = { DIFFICULTIES, EASY, MEDIUM, HARD, IMPOSSIBLE, trollWord, pickWord };

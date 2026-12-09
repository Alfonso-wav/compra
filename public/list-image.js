import { normalizeName } from './units.js';

const WIDTH = 1080;
const LINE = 78; // Separación entre los renglones del cuaderno.
const TOP = 340; // Primer renglón.
const LEFT = 150; // Margen rosa del cuaderno.
const RIGHT = 60;
const HAND = '"Segoe Print", "Bradley Hand", "Chalkboard SE", "Comic Sans MS", cursive';
const EMOJI = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
const NAME_FONT = `700 36px ${HAND}`;
const AMOUNT_FONT = `32px ${HAND}`;
const INK = '#4b4a78';
const PINK = '#ee7fa5';

// Gana la primera coincidencia: lo más concreto va antes. Se compara con el nombre normalizado.
const EMOJIS = [
  [/\b(?:pan|tostada)\b/, '🍞'], [/\btortilla/, '🫓'], [/\b(?:pasta|fideo|macarron|espagueti)/, '🍝'],
  [/\b(?:arroz|cuscu|quinoa)/, '🍚'], [/\bleche de coco/, '🥥'], [/\b(?:leche|yogur)/, '🥛'],
  [/\b(?:queso|mozzarella)/, '🧀'], [/\bmantequilla/, '🧈'], [/\bhuevo/, '🥚'],
  [/\b(?:gamba|langostino)/, '🦐'], [/\b(?:atun|merluza|salmon|bacalao|pescado|sardina)/, '🐟'],
  [/\b(?:pollo|pavo)/, '🍗'], [/\b(?:jamon|bacon)/, '🥓'], [/\b(?:ternera|cerdo|carne|solomillo|filete)/, '🥩'],
  [/\b(?:garbanzo|lenteja|alubia|judia|guisante|tofu|soja)/, '🫘'], [/\baceite/, '🫒'], [/\b(?:sal|pimienta|pimenton)\b/, '🧂'],
  [/\b(?:oregano|curry|comino|laurel|perejil|cilantro|albahaca)/, '🌿'],
  [/\btomate/, '🍅'], [/\bceboll/, '🧅'], [/\bajo\b/, '🧄'], [/\bpatata/, '🥔'], [/\b(?:boniato|batata)/, '🍠'],
  [/\bzanahoria/, '🥕'], [/\bpimiento/, '🫑'], [/\b(?:calabacin|pepino)/, '🥒'], [/\bcalabaza/, '🎃'],
  [/\bberenjena/, '🍆'], [/\b(?:brocoli|coliflor)/, '🥦'], [/\b(?:champinon|seta)/, '🍄'],
  [/\b(?:lechuga|espinaca|acelga|rucula|puerro|col|repollo|apio|kale)/, '🥬'], [/\bmaiz/, '🌽'],
  [/\baguacate/, '🥑'], [/\b(?:limon|lima)/, '🍋'], [/\b(?:naranja|mandarina)/, '🍊'], [/\bmanzana/, '🍎'],
  [/\bplatano/, '🍌'], [/\bpera/, '🍐'], [/\buva/, '🍇'], [/\bfresa/, '🍓'], [/\barandano/, '🫐'], [/\bkiwi/, '🥝'],
  [/\bmango/, '🥭'], [/\bpina/, '🍍'], [/\bmelon/, '🍈'], [/\bsandia/, '🍉'], [/\bmelocoton/, '🍑'],
];

export function emojiFor(name) {
  const norm = normalizeName(name);
  return EMOJIS.find(([match]) => match.test(norm))?.[1] ?? '🧺';
}

/** Reparte el texto en líneas que caben en `max`. Parte también las palabras demasiado largas. */
function wrap(ctx, text, max) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const joined = line ? `${line} ${word}` : word;
    if (ctx.measureText(joined).width <= max) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (line && ctx.measureText(line + char).width > max) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  return line ? [...lines, line] : lines;
}

/** Irregularidad de trazo a mano. Es siempre la misma para cada `seed`. */
const wobble = (seed, size) => Math.sin(seed * 12.9898) * size;

/** Línea que pasa por los puntos con curvas suaves. */
function stroke(ctx, points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    ctx.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  ctx.lineTo(...points.at(-1));
  ctx.stroke();
}

/** Casilla dibujada a mano: el trazo no cierra del todo bien. */
function drawCheckbox(ctx, x, y, seed) {
  const w = n => wobble(seed + n, 3);
  ctx.strokeStyle = PINK;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + w(1), y + w(2));
  ctx.quadraticCurveTo(x + 18, y - 3 + w(3), x + 37 + w(4), y + 1 + w(5));
  ctx.quadraticCurveTo(x + 40 + w(6), y + 18, x + 36 + w(7), y + 37 + w(8));
  ctx.quadraticCurveTo(x + 18, y + 40 + w(9), x + 1 + w(10), y + 36 + w(11));
  ctx.quadraticCurveTo(x - 3 + w(12), y + 18, x + 2 + w(13), y - 5 + w(14));
  ctx.stroke();
}

/** Corazón hecho a boli. */
function drawHeart(ctx, x, y, size, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = PINK;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, size * 0.9);
  ctx.bezierCurveTo(-size * 1.5, -size * 0.1, -size * 0.7, -size * 1.1, 0, -size * 0.3);
  ctx.bezierCurveTo(size * 0.8, -size * 1.2, size * 1.4, 0, size * 0.06, size * 0.96);
  ctx.stroke();
  ctx.restore();
}

/** Trozo de cinta adhesiva decorada. */
function drawTape(ctx, x, y, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(255, 190, 211, .85)';
  ctx.fillRect(-120, -26, 240, 52);
  ctx.fillStyle = 'rgba(255, 255, 255, .75)';
  for (let dot = -100; dot <= 100; dot += 25) {
    ctx.beginPath();
    ctx.arc(dot, (dot / 25) % 2 ? -9 : 9, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function write(ctx, text, x, y, font, color = INK, align = 'left') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
}

/**
 * Dibuja la lista de la frutería como una hoja escrita a mano y devuelve el canvas.
 * `items` es [{ name, amount }], con `amount` ya escrito: "490 g (≈ 4 cebollas)".
 */
export function drawList(items, date = new Date()) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const textX = LEFT + 140;
  const textWidth = WIDTH - RIGHT - textX;

  // Primero se mide: al cambiar el alto, el canvas se borra.
  const rows = items.map(({ name, amount }) => {
    ctx.font = AMOUNT_FONT;
    const amountWidth = ctx.measureText(amount).width;
    ctx.font = NAME_FONT;
    // El peso y las unidades van siempre juntos: al lado del nombre o, si no caben, en el renglón siguiente.
    const beside = ctx.measureText(name).width + 30 + amountWidth <= textWidth;
    const names = wrap(ctx, name, textWidth);
    return { names, amount, beside, emoji: emojiFor(name), lines: names.length + (beside ? 0 : 1) };
  });
  const lineCount = rows.reduce((sum, row) => sum + row.lines, 0);
  canvas.width = WIDTH;
  canvas.height = TOP + (lineCount + 2) * LINE + 20;

  ctx.fillStyle = '#fffdf6';
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  for (let y = TOP; y < canvas.height - 20; y += LINE) stroke(ctx, [[0, y], [WIDTH, y]], '#cfe3f3', 3);
  stroke(ctx, [[LEFT - 24, 0], [LEFT - 24, canvas.height]], '#f9bfd0', 3);
  for (let y = 120; y < canvas.height; y += 390) {
    ctx.fillStyle = '#e9e1e4';
    ctx.beginPath();
    ctx.arc(60, y, 21, 0, Math.PI * 2);
    ctx.fill();
  }
  drawTape(ctx, WIDTH / 2, 34, -0.04);

  const center = (LEFT + WIDTH) / 2;
  write(ctx, 'Lista de la frutería', center, 170, `700 60px ${HAND}`, INK, 'center');
  const wave = Array.from({ length: 25 }, (_, i) => [center - 300 + i * 25, 204 + (i % 2 ? 9 : -5) + wobble(i, 2)]);
  stroke(ctx, wave, PINK, 5);
  drawHeart(ctx, LEFT + 55, 152, 24, -0.25);
  drawHeart(ctx, WIDTH - 85, 152, 24, 0.25);
  const day = date.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  write(ctx, day, center, 266, `30px ${HAND}`, PINK, 'center');

  let line = TOP + LINE;
  rows.forEach((row, index) => {
    const tilt = wobble(index + 1, 0.006);
    drawCheckbox(ctx, LEFT + 8, line - 50, index);
    write(ctx, row.emoji, LEFT + 95, line - 16, `38px ${EMOJI}`, INK, 'center');
    row.names.forEach((name, i) => {
      ctx.save();
      ctx.translate(textX, line + i * LINE - 18);
      ctx.rotate(row.beside ? tilt : 0);
      write(ctx, name, 0, 0, NAME_FONT);
      // Sigue en la misma línea de escritura, justo después del nombre.
      if (row.beside) write(ctx, row.amount, ctx.measureText(name).width + 30, 0, AMOUNT_FONT, '#8a6fae');
      ctx.restore();
    });
    if (!row.beside) {
      write(ctx, row.amount, textX, line + row.names.length * LINE - 18, AMOUNT_FONT, '#8a6fae');
    }
    line += row.lines * LINE;
  });
  write(ctx, '¡Gracias!', center, line - 18, `700 36px ${HAND}`, PINK, 'center');
  drawHeart(ctx, center + 130, line - 32, 15, 0.2);
  return canvas;
}

/** Descarga la lista como imagen PNG. */
export async function downloadList(items) {
  const date = new Date();
  const blob = await new Promise(resolve => drawList(items, date).toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('No se ha podido crear la imagen. Puede que la lista sea demasiado larga.');
  const two = n => String(n).padStart(2, '0');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `lista-fruteria-${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// Lo usan el servidor y el navegador: no debe depender de ninguno de los dos.

/** Clave para comparar nombres: sin tildes, mayúsculas ni plurales en -s. */
export function normalizeName(name) {
  return String(name).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)).join(' ');
}

export const PROCESSED = /\b(?:(?:ultra)?congelad[oa]|conserva|lata|bote|tarro|brick|frit[oa]|triturad[oa]|concentrad[oa]|polvo|sec[oa]|deshidratad[oa]|molid[oa]|granulad[oa]|zumo|salsa|pure|crema|cocid[oa]|piquillo|vinagre|encurtid[oa]|mermelada|chip|snack|almibar)\b/;
// Cambian el tamaño de la pieza o hacen que ya no se compre por piezas.
const NOT_WHOLE = /\b(?:rallad[oa]|caramelizad[oa]|pelad[oa]|baby|mini|codorniz|tierno|negro)\b/;

// El ajo y las hierbas se cocinan por dientes o ramitas, pero se compran por cabezas o manojos.
const HEAD = { size: 50, one: 'cabeza', many: 'cabezas' };
const BUNCH = { size: 50, one: 'manojo', many: 'manojos' };

// Peso medio de una pieza: [nombre normalizado, gramos, singular, plural, extras]. Lo más concreto va antes.
// Extras: `shop` es cómo se compra; `cut`, que se vende también por trozos; `loose`, que no va por piezas.
const FRESH = [
  ['tomate cherry', 15, 'tomate cherry', 'tomates cherry'],
  ['tomate', 130, 'tomate', 'tomates'],
  ['cebolla', 150, 'cebolla', 'cebollas'],
  ['cebolleta', 50, 'cebolleta', 'cebolletas'],
  ['(?:diente de )?ajo', 5, 'diente', 'dientes', { shop: HEAD }],
  ['cabeza de ajo', 50, 'cabeza', 'cabezas'],
  ['patata', 180, 'patata', 'patatas'],
  ['(?:boniato|batata)', 300, 'boniato', 'boniatos'],
  ['zanahoria', 90, 'zanahoria', 'zanahorias'],
  ['pimiento de padron', 7, 'pimiento', 'pimientos'],
  ['pimiento (?:verde|italiano)', 100, 'pimiento', 'pimientos'],
  ['pimiento(?: (?:rojo|amarillo))?$', 200, 'pimiento', 'pimientos'],
  ['calabacin', 250, 'calabacín', 'calabacines'],
  ['berenjena', 300, 'berenjena', 'berenjenas'],
  ['pepino', 250, 'pepino', 'pepinos'],
  ['lechuga', 400, 'lechuga', 'lechugas'],
  ['brocoli', 350, 'brócoli', 'brócolis'],
  ['coliflor', 800, 'coliflor', 'coliflores'],
  ['puerro', 150, 'puerro', 'puerros'],
  ['champinon', 20, 'champiñón', 'champiñones'],
  ['alcachofa', 120, 'alcachofa', 'alcachofas'],
  ['aguacate', 200, 'aguacate', 'aguacates'],
  ['limon', 120, 'limón', 'limones'],
  ['lima', 70, 'lima', 'limas'],
  ['naranja', 200, 'naranja', 'naranjas'],
  ['mandarina', 80, 'mandarina', 'mandarinas'],
  ['manzana', 180, 'manzana', 'manzanas'],
  ['platano', 150, 'plátano', 'plátanos'],
  ['pera', 170, 'pera', 'peras'],
  ['kiwi', 90, 'kiwi', 'kiwis'],
  ['mango', 350, 'mango', 'mangos'],
  ['melocoton', 170, 'melocotón', 'melocotones'],
  ['calabaza', 1200, 'calabaza', 'calabazas', { cut: true }],
  ['(?:repollo|col lombarda|lombarda)', 1000, 'pieza', 'piezas', { cut: true }],
  ['pina', 1500, 'piña', 'piñas', { cut: true }],
  ['melon', 2000, 'melón', 'melones', { cut: true }],
  ['sandia', 4000, 'sandía', 'sandías', { cut: true }],
  ['granada', 250, 'granada', 'granadas'],
  ['remolacha', 150, 'remolacha', 'remolachas'],
  ['nabo', 150, 'nabo', 'nabos'],
  ['rabano', 15, 'rábano', 'rábanos'],
  ['esparrago', 20, 'espárrago', 'espárragos'],
  ['apio', 50, 'rama', 'ramas'],
  ['fresa', 15, 'fresa', 'fresas'],
  ['jengibre', 30, 'trozo pequeño', 'trozos pequeños'],
  ['(?:perejil|cilantro)', 2, 'ramita', 'ramitas', { shop: BUNCH }],
  ['acelga', 500, 'manojo', 'manojos'],
  ['(?:espinaca|rucula|canonigo|kale|brote)', 30, 'puñado', 'puñados', { loose: true }],
  ['(?:judia verde|seta|arandano|frambuesa)', 60, 'puñado', 'puñados', { loose: true }],
  ['uva', 100, 'puñado', 'puñados', { loose: true }],
  ['huevo', 60, 'huevo', 'huevos'],
].map(([name, size, one, many, extras]) => ({ match: new RegExp(`^${name}(?:e?\\b|$)`), size, unit: 'g', one, many, ...extras }));

// Formatos habituales (peso escurrido), por si aún no se conoce el producto concreto.
const PACKED = [
  { match: /^atun (?:claro|al natural|en (?:conserva|aceite|lata|escabeche))/, size: 60, unit: 'g', one: 'lata', many: 'latas' },
  { match: /^maiz (?:dulce|cocido|en (?:conserva|lata))/, size: 140, unit: 'g', one: 'lata', many: 'latas' },
  { match: /^(?:garbanzo|lenteja|alubia|judia (?:blanca|roja|pinta))\b.*\b(?:cocid[oa]|bote|conserva)\b/, size: 400, unit: 'g', one: 'bote', many: 'botes' },
  { match: /^tomate triturado/, size: 400, unit: 'g', one: 'bote', many: 'botes' },
  { match: /^leche de coco/, size: 400, unit: 'ml', one: 'lata', many: 'latas' },
  { match: /^yogur(?:e)?(?: (?:natural|griego|desnatado))*$/, size: 125, unit: 'g', one: 'yogur', many: 'yogures' },
];

const CONTAINERS = {
  lata: 'latas', bote: 'botes', tarro: 'tarros', brick: 'bricks', brik: 'briks', botella: 'botellas', unidad: 'ud',
};
const MEASURES = { kilo: ['g', 1000], gramo: ['g', 1], litro: ['ml', 1000], mililitro: ['ml', 1] };
const AMOUNT = '(\\d+(?:[.,]\\d+)?) (kilo|gramo|litro|mililitro)s?';
const MULTIPACK = new RegExp(`(\\d+) (lata|bote|tarro|brick|brik|botella|unidad)(?:e?s)? x ${AMOUNT}`, 'i');
const SINGLE = new RegExp(`, ()(lata|bote|tarro|brick|brik|botella), ${AMOUNT}`, 'i');
const DRAINED = new RegExp(`${AMOUNT} escurrido`, 'i');

const measure = (number, name) => {
  const [unit, factor] = MEASURES[name.toLowerCase()];
  return { unit, size: Number(number.replace(',', '.')) * factor };
};

/**
 * Lata, bote, etc. de un producto de Mercadona, o null si no se vende así.
 * `amount` es el contenido total en `unit`, si ya se conoce.
 */
export function pieceFromLabel(label, amount, unit) {
  const text = String(label ?? '');
  const found = text.match(MULTIPACK) ?? text.match(SINGLE);
  if (!found) return null;
  const count = Number(found[1] || 1);
  if (!count) return null;
  const container = found[2].toLowerCase();
  const names = { one: container === 'unidad' ? 'ud' : container, many: CONTAINERS[container] };
  if (amount > 0) return { ...names, unit, size: amount / count };
  const piece = measure(found[3], found[4]);
  const drained = text.match(DRAINED);
  if (drained) {
    const net = measure(drained[1], drained[2]);
    // El peso escurrido puede ser el de cada pieza o el de todo el pack.
    piece.size = net.size > piece.size ? net.size / count : net.size;
  }
  return piece.size > 0 ? { ...names, ...piece } : null;
}

const FRACTIONS = [[1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '1']];

/**
 * Unidades aproximadas, como "≈ 2 cebollas". Cadena vacía si no tiene sentido.
 * Con `buying` se redondea hacia arriba a piezas enteras, con un margen del 15 % de una pieza.
 * Lo que se vende por trozos, como la calabaza, admite fracciones.
 * `option` es el producto elegido ({ label, amount }) y `favorite`, la ficha del último enviado al carro.
 */
export function approxUnits({ name, quantity, unit }, { buying = false, option = null, favorite = null } = {}) {
  if (unit === 'ud' || !(quantity > 0)) return '';
  const norm = normalizeName(name);
  const fresh = !PROCESSED.test(norm);
  const whole = !NOT_WHOLE.test(norm);
  let piece = option ? pieceFromLabel(option.label, option.amount, unit) : pieceFromLabel(favorite);
  if (piece?.unit !== unit) piece = null;
  // Si ya hay un producto elegido y no va en latas o botes, no se supone el formato habitual.
  if (!piece && !option) piece = PACKED.find(p => p.unit === unit && p.match.test(norm));
  if (!piece && fresh) piece = FRESH.find(p => p.unit === unit && (whole || p.loose) && p.match.test(norm));
  if (!piece) return '';
  if (buying && piece.shop) piece = piece.shop;

  const ratio = quantity / piece.size;
  if (buying && !piece.cut) {
    const count = Math.max(1, Math.ceil(ratio - 0.15));
    return `≈ ${count} ${count === 1 ? piece.one : piece.many}`;
  }
  if (ratio < 0.2) return buying ? '≈ 1 trozo' : '';
  if (ratio < 1.25) {
    const [, text] = FRACTIONS.reduce((best, f) => (Math.abs(f[0] - ratio) < Math.abs(best[0] - ratio) ? f : best));
    return `≈ ${text} ${piece.one}`;
  }
  const count = ratio < 5 ? Math.round(ratio * 2) / 2 : Math.round(ratio);
  return `≈ ${Math.floor(count)}${count % 1 ? '½' : ''} ${piece.many}`;
}

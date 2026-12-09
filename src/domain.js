import { PROCESSED, normalizeName } from '../public/units.js';

export { normalizeName };

export const DAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
export const MEALS = ['comida', 'cena'];
export const MAX_PEOPLE = 10;
export const PLACES = ['casa', 'tupper', 'fuera'];
export const UNITS = ['g', 'ml', 'ud'];
export const SOURCES = ['super', 'fruteria'];
export const MAX_PACKS = 50;
export const GOALS = ['mantenimiento', 'deficit', 'volumen'];
export const ACTIVITY = { sedentaria: 1.2, ligera: 1.375, moderada: 1.55, alta: 1.725 };
export const SLOT_IDS = DAYS.flatMap(d => MEALS.map(m => `${d}-${m}`));

/** Error cuyo mensaje se puede enseñar en la interfaz. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Identificadores de las personas de un hueco del calendario. */
export const peopleIn = slot => Object.keys(slot).filter(key => key !== 'id');

/** Nombre de cada persona: { p1: 'Nombre', ... }. */
export const namesOf = profiles => Object.fromEntries(Object.entries(profiles).map(([id, p]) => [id, p.name]));

/** Personas para las que hay que cocinar en un hueco (en casa o de tupper). */
export const eatersOf = slot => peopleIn(slot).filter(p => slot[p] !== 'fuera');

export function validateSlots(slots, people) {
  if (!Array.isArray(slots)) throw new UserError('Falta el calendario.');
  const byId = new Map(slots.map(s => [s?.id, s]));
  if (slots.length !== SLOT_IDS.length || SLOT_IDS.some(id => !byId.has(id))) {
    throw new UserError('El calendario debe tener una comida y una cena para cada día.');
  }
  return SLOT_IDS.map(id => {
    const s = byId.get(id);
    if (peopleIn(s).sort().join() !== [...people].sort().join()) {
      throw new UserError('Las personas han cambiado. Vuelve a preparar el calendario.');
    }
    if (people.some(p => !PLACES.includes(s[p]))) throw new UserError(`Hueco no válido: ${id}.`);
    return { id, ...Object.fromEntries(people.map(p => [p, s[p]])) };
  });
}

const PROFILE_LIMITS = { age: [1, 110, 'edad'], height: [80, 250, 'altura'], weight: [20, 350, 'peso'] };

/**
 * Recibe la lista completa de personas. Cada una conserva su id aunque cambie de nombre; las nuevas llegan sin id.
 * `reserved` son ids de antiguas personas que aún salen en un menú y no se pueden reutilizar.
 */
export function validateProfiles(list, current = {}, reserved = []) {
  if (!Array.isArray(list) || !list.length) throw new UserError('Tiene que haber al menos una persona.');
  if (list.length > MAX_PEOPLE) throw new UserError(`Puede haber ${MAX_PEOPLE} personas como máximo.`);
  const used = [...Object.keys(current), ...reserved].map(id => Number(id.slice(1)));
  let last = Math.max(0, ...used);
  const names = new Set();
  const out = {};
  for (const p of list) {
    const name = String(p?.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 40) throw new UserError('Escribe el nombre de cada persona (40 caracteres como máximo).');
    const key = name.toLocaleLowerCase('es');
    if (names.has(key)) throw new UserError(`Hay dos personas con el mismo nombre: ${name}.`);
    names.add(key);
    if (p.id && (!Object.hasOwn(current, p.id) || Object.hasOwn(out, p.id))) {
      throw new UserError('Las personas han cambiado. Recarga la página.', 409);
    }
    const id = p.id || `p${++last}`;
    const clean = {};
    for (const [key, [min, max, label]] of Object.entries(PROFILE_LIMITS)) {
      const n = Number(p[key]);
      if (!Number.isFinite(n) || n < min || n > max) {
        throw new UserError(`Revisa este dato de ${name}: ${label} (entre ${min} y ${max}).`);
      }
      clean[key] = n;
    }
    if (!['hombre', 'mujer'].includes(p.sex)) throw new UserError('Indica el sexo de cada persona.');
    if (!Object.hasOwn(ACTIVITY, p.activity)) throw new UserError('Indica el nivel de actividad.');
    if (!GOALS.includes(p.goal)) throw new UserError('Indica el objetivo de cada persona.');
    out[id] = {
      name,
      ...clean,
      sex: p.sex,
      activity: p.activity,
      goal: p.goal,
      medical: p.medical === true,
      allergies: String(p.allergies ?? '').trim().slice(0, 500),
      dislikes: String(p.dislikes ?? '').trim().slice(0, 500),
    };
  }
  return out;
}

/** Reparto orientativo; el 35 % restante queda para desayuno y snacks. */
const MEAL_SHARE = { comida: 0.35, cena: 0.3 };

export function targetsFor(p) {
  if (p.age < 18 || p.medical) {
    return {
      kcal: null,
      meals: null,
      warning: 'Sin objetivo de calorías automático: conviene que lo fije un profesional sanitario.',
    };
  }
  const bmr = 10 * p.weight + 6.25 * p.height - 5 * p.age + (p.sex === 'hombre' ? 5 : -161);
  const m2 = (p.height / 100) ** 2;
  let goal = p.goal;
  let warning = null;
  if (goal === 'deficit' && p.weight / m2 < 18.5) {
    goal = 'mantenimiento';
    warning = 'Con este peso y altura no se aplica déficit; se usa mantenimiento. Consúltalo con un profesional.';
  }
  const factor = { mantenimiento: 1, deficit: 0.85, volumen: 1.1 }[goal];
  const kcal = Math.round(Math.max(bmr, bmr * ACTIVITY[p.activity] * factor) / 10) * 10;
  // Con sobrepeso, la proteína se calcula sobre el peso correspondiente a un IMC de 25.
  const protein = Math.round(1.6 * Math.min(p.weight, 25 * m2));
  const meals = Object.fromEntries(MEALS.map(m => [m, {
    kcal: Math.round(kcal * MEAL_SHARE[m]),
    protein: Math.round(protein * MEAL_SHARE[m]),
  }]));
  return { kcal, protein, meals, warning };
}

// Red de seguridad: lo fresco más habitual va a la frutería aunque Claude se equivoque.
const PRODUCE = /^(?:tomate|cebolla|cebolleta|ajo|diente de ajo|cabeza de ajo|patata|boniato|batata|zanahoria|pimiento|calabacin|calabaza|berenjena|pepino|lechuga|espinaca|rucula|canonigo|brocoli|coliflor|col|repollo|puerro|apio|champinon|seta|judia verde|esparrago|alcachofa|acelga|kale|remolacha|rabano|nabo|aguacate|limon|lima|naranja|mandarina|manzana|platano|pera|uva|fresa|arandano|frambuesa|kiwi|mango|pina|melon|sandia|melocoton|granada|perejil|cilantro|jengibre)e?\b/;

export function sourceFor(name, suggested) {
  const n = normalizeName(name);
  return PRODUCE.test(n) && !PROCESSED.test(n) ? 'fruteria' : suggested;
}

const round = n => Math.round(n * 100) / 100;

/** Suma los ingredientes del menú y descuenta el stock. */
export function buildBasket(meals, stock, newId) {
  const needed = new Map();
  for (const ing of meals.flatMap(m => m.ingredients)) {
    const source = sourceFor(ing.name, ing.source);
    const norm = normalizeName(ing.name);
    if (/^agua( del grifo)?$/.test(norm)) continue; // La de cocinar no se compra.
    const key = `${norm}|${ing.unit}|${source}`;
    const item = needed.get(key) ?? { norm, name: ing.name.trim(), unit: ing.unit, source, needed: 0 };
    item.needed += ing.quantity;
    needed.set(key, item);
  }

  // Se va gastando para no descontar dos veces el mismo stock.
  const available = new Map();
  for (const s of stock) {
    const key = `${normalizeName(s.name)}|${s.unit}`;
    available.set(key, (available.get(key) ?? 0) + s.quantity);
  }

  const items = [];
  for (const { norm, ...item } of needed.values()) {
    const key = `${norm}|${item.unit}`;
    const have = available.get(key) ?? 0;
    const fromStock = Math.min(have, item.needed);
    available.set(key, have - fromStock);
    const toBuy = round(item.needed - fromStock);
    const other = stock.find(s => s.quantity > 0 && s.unit !== item.unit && normalizeName(s.name) === norm);
    items.push({
      id: newId(),
      ...item,
      needed: round(item.needed),
      fromStock: round(fromStock),
      toBuy,
      bought: toBuy,
      done: false,
      note: other && toBuy > 0 ? `En stock tienes ${other.quantity} ${other.unit}: revisa si hace falta` : '',
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export function validatePostcode(value) {
  const postcode = String(value ?? '').trim();
  if (!/^\d{5}$/.test(postcode)) throw new UserError('El código postal debe tener 5 cifras.');
  return postcode;
}

function cleanAmount(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new UserError(`Cantidad no válida: ${label}.`);
  return round(n);
}

function cleanName(value) {
  const name = String(value ?? '').trim().slice(0, 120);
  if (!name) throw new UserError('Falta el nombre de un producto.');
  return name;
}

export function validateStock(stock, newId) {
  if (!Array.isArray(stock) || stock.length > 1000) throw new UserError('Stock no válido.');
  return stock.map(s => {
    const name = cleanName(s?.name);
    if (!UNITS.includes(s.unit)) throw new UserError(`Unidad no válida: ${name}.`);
    return { id: String(s.id || newId()), name, quantity: cleanAmount(s.quantity, name), unit: s.unit };
  });
}

export function validateItems(items, newId) {
  if (!Array.isArray(items) || items.length > 1000) throw new UserError('Cesta no válida.');
  return items.map(i => {
    const name = cleanName(i?.name);
    if (!UNITS.includes(i.unit) || !SOURCES.includes(i.source)) throw new UserError(`Producto no válido: ${name}.`);
    const amount = key => cleanAmount(i[key] ?? 0, name);
    return {
      id: String(i.id || newId()),
      name,
      unit: i.unit,
      source: i.source,
      needed: amount('needed'),
      fromStock: amount('fromStock'),
      toBuy: amount('toBuy'),
      bought: amount('bought'),
      done: i.done === true,
      note: String(i.note ?? '').slice(0, 200),
      choice: Number.isInteger(i.choice) ? i.choice : -1,
      packs: Number.isInteger(i.packs) && i.packs >= 0 && i.packs <= MAX_PACKS ? i.packs : 0,
    };
  });
}

/** Conserva los datos de Mercadona, que solo cambia el servidor, al guardar lo que edita la persona. */
export function mergeShopping(existing, item) {
  const options = existing?.options ?? null;
  const choice = options?.[item.choice] ? item.choice : -1;
  const changed = choice !== (existing?.choice ?? -1) || item.packs !== (existing?.packs ?? 0);
  return { ...item, options, choice, query: existing?.query ?? null, cart: changed ? null : existing?.cart ?? null };
}

/** Guarda las opciones encontradas y elige la primera, con los paquetes necesarios. */
export function applyOptions(item, query, options) {
  const best = options[0];
  Object.assign(item, { query, options, choice: best ? 0 : -1, packs: 0, cart: null });
  if (best) {
    item.packs = Math.min(MAX_PACKS, Math.ceil(round(item.toBuy / best.amount)));
    item.packs = Math.max(1, item.packs);
    item.bought = round(item.packs * best.amount);
  }
}

/** Productos por añadir, agrupados si varios ingredientes usan el mismo. */
export function cartGroups(items) {
  const chosen = items.filter(i => i.source === 'super' && i.options?.[i.choice] && i.packs > 0);
  const isNew = i => !i.done && !i.cart?.ok;
  const groups = new Map();
  for (const item of chosen.filter(isNew)) {
    const { label } = item.options[item.choice];
    const group = groups.get(label) ?? { label, query: item.query, ids: [], target: 0 };
    group.ids.push(item.id);
    group.target += item.packs;
    groups.set(label, group);
  }
  // Lo que ya se añadió antes también cuenta para el total de ese producto.
  for (const item of chosen.filter(i => i.done && i.cart?.ok)) {
    const group = groups.get(item.options[item.choice].label);
    if (group) group.target += item.packs;
  }
  return [...groups.values()];
}

/** Suma al stock solo lo marcado como comprado. */
export function addPurchase(stock, items, newId) {
  const out = stock.map(s => ({ ...s }));
  for (const item of items.filter(i => i.done && i.bought > 0)) {
    const found = out.find(s => s.unit === item.unit && normalizeName(s.name) === normalizeName(item.name));
    if (found) found.quantity = round(found.quantity + item.bought);
    else out.push({ id: newId(), name: item.name, quantity: item.bought, unit: item.unit });
  }
  return out;
}

/** Lista de problemas de las comidas generadas; vacía si todo cuadra. */
export function mealProblems(meals, slots, { partial = false } = {}) {
  const problems = [];
  const wanted = new Map(slots.map(s => [s.id, eatersOf(s)]).filter(([, eaters]) => eaters.length));
  const seen = new Set();
  for (const meal of meals) {
    const eaters = wanted.get(meal.slot);
    if (!eaters) {
      problems.push(`Sobra ${meal.slot}: nadie necesita esa comida.`);
      continue;
    }
    if (seen.has(meal.slot)) problems.push(`${meal.slot} está repetida.`);
    seen.add(meal.slot);
    if (meal.portions.map(p => p.person).sort().join() !== [...eaters].sort().join()) {
      problems.push(`${meal.slot}: las raciones deben ser exactamente para ${eaters.join(' y ')}.`);
    }
    if (!meal.ingredients.length) problems.push(`${meal.slot}: faltan los ingredientes.`);
    if (meal.ingredients.some(i => !i.name.trim() || !(i.quantity > 0))) {
      problems.push(`${meal.slot}: cada ingrediente necesita nombre y una cantidad mayor que 0.`);
    }
  }
  if (partial && !meals.length) problems.push('No has devuelto ninguna comida cambiada.');
  if (!partial) for (const id of wanted.keys()) if (!seen.has(id)) problems.push(`Falta ${id}.`);
  return problems;
}

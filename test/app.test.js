import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { emojiFor } from '../public/list-image.js';
import { recipesHtml } from '../public/recipes-print.js';
import { createApp, defaultDataDir } from '../server.js';
import { checkClaude } from '../src/checks.js';
import {
  SLOT_IDS, UserError, addPurchase, buildBasket, cartGroups, mealProblems, sourceFor, targetsFor,
  validateProfiles, validateSlots,
} from '../src/domain.js';
import { createMenus, interpret, matchProducts, refineMenu } from '../src/planner.js';
import { createShop } from '../src/mercadona.js';
import { createStore, migrateLegacyData } from '../src/store.js';
import { approxUnits, pieceFromLabel } from '../public/units.js';

let n = 0;
const newId = () => `id${++n}`;
const person = { age: 30, height: 180, weight: 80, sex: 'hombre', activity: 'ligera', goal: 'mantenimiento', medical: false, allergies: '', dislikes: '' };
const profiles = { p1: { ...person, name: 'Álex' }, p2: { ...person, name: 'Sam', sex: 'mujer', height: 165, weight: 60, goal: 'deficit', allergies: 'nueces' } };
const profileList = Object.entries(profiles).map(([id, p]) => ({ ...p, id }));
// Solo lunes: a mediodía come p2 sola; por la noche, los dos.
const slots = SLOT_IDS.map(id => ({
  id,
  p1: id === 'lunes-cena' ? 'casa' : 'fuera',
  p2: id.startsWith('lunes') ? 'casa' : 'fuera',
}));
const ing = (name, quantity, unit = 'g', source = 'super') => ({ name, quantity, unit, source });
const meal = (slot, people, ingredients = [ing('Arroz', 100)]) => ({
  slot, dish: `Plato ${slot}`, minutes: 20, steps: ['Cocinar'],
  portions: people.map(p => ({ person: p, description: '1 plato', kcal: 600, protein: 35 })),
  ingredients,
});
const goodMeals = () => [meal('lunes-cena', ['p1', 'p2']), meal('lunes-comida', ['p2'])];

test('calorías: fórmula, objetivo y reparto por comida', () => {
  const t = targetsFor(person); // TMB 1780 × 1,375 = 2447,5
  assert.equal(t.kcal, 2450);
  assert.equal(t.protein, 128);
  assert.deepEqual(t.meals.comida, { kcal: 858, protein: 45 });
  assert.ok(targetsFor({ ...person, goal: 'deficit' }).kcal < t.kcal);
  assert.ok(targetsFor({ ...person, goal: 'volumen' }).kcal > t.kcal);
});

test('calorías: límites de seguridad', () => {
  assert.equal(targetsFor({ ...person, age: 16 }).kcal, null);
  assert.equal(targetsFor({ ...person, medical: true }).meals, null);
  const thin = { ...person, weight: 55 };
  assert.equal(targetsFor({ ...thin, goal: 'deficit' }).kcal, targetsFor(thin).kcal);
  assert.ok(targetsFor({ ...thin, goal: 'deficit' }).warning);
  // TMB 1780 × 1,2 × 0,85 = 1815,6: el déficit nunca baja de la TMB.
  assert.equal(targetsFor({ ...person, activity: 'sedentaria', goal: 'deficit' }).kcal, 1820);
});

test('personas: se añaden, renombran y quitan sin reutilizar ids', () => {
  const add = (list, current, reserved) => validateProfiles(list, current, reserved);
  assert.deepEqual(Object.keys(add([{ ...person, name: 'Álex' }, { ...person, name: 'Sam' }])), ['p1', 'p2']);
  const renamed = add([{ ...profileList[0], name: '  Alex   R. ' }, profileList[1], { ...person, name: 'Noa' }], profiles);
  assert.deepEqual(Object.entries(renamed).map(([id, p]) => [id, p.name]), [['p1', 'Alex R.'], ['p2', 'Sam'], ['p3', 'Noa']]);
  // p2 ya no está, pero sigue en un menú.
  const onlyFirst = add([profileList[0]], profiles);
  assert.deepEqual(Object.keys(add([profileList[0], { ...person, name: 'Noa' }], onlyFirst, ['p1', 'p2'])), ['p1', 'p3']);
  assert.throws(() => add([], profiles), /al menos una/);
  assert.throws(() => add([{ ...person, name: ' ' }]), /nombre/);
  assert.throws(() => add([{ ...person, name: 'Sam' }, { ...person, name: 'sam' }]), /mismo nombre/);
  assert.throws(() => add([{ ...person, id: 'p9', name: 'X' }], profiles), { status: 409 });
  assert.throws(() => add([{ ...person, id: '__proto__', name: 'X' }], profiles), { status: 409 });
  assert.throws(() => add([profileList[0], { ...profileList[0], name: 'Otra' }], profiles), { status: 409 });
  assert.throws(() => add(Array.from({ length: 11 }, (_, i) => ({ ...person, name: `N${i}` }))), /10 personas/);
});

test('el calendario y las raciones admiten cualquier número de personas', async () => {
  const ids = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
  const many = SLOT_IDS.map(id => ({ id, ...Object.fromEntries(ids.map(p => [p, id === 'lunes-cena' ? 'casa' : 'fuera'])) }));
  assert.deepEqual(validateSlots(many, ids), many);
  assert.throws(() => validateSlots(many, ids.slice(1)), /han cambiado/);
  assert.throws(() => validateSlots(slots, ['p1', 'p2', 'p3']), /han cambiado/);
  assert.deepEqual(mealProblems([meal('lunes-cena', ids)], many), [], 'p10 no descoloca el orden');

  let call;
  const ask = async c => {
    call = c;
    return { slots, notes: '', questions: [], profileUpdates: [] };
  };
  await interpret({ request: 'Cenas', author: 'p2', profiles }, ask);
  assert.match(call.prompt, /"p2":"Sam"/);
  assert.match(call.prompt, /Escribe: p2/);
  assert.doesNotMatch(call.prompt, /nueces|weight/);
  assert.deepEqual(Object.keys(call.schema.properties.slots.items.properties), ['id', 'p1', 'p2']);
});

test('los datos antiguos conservan los nombres "Yo" y "Ella"', () => {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'compra-old-'));
  try {
    fs.writeFileSync(path.join(old, 'compra.json'), JSON.stringify({ profiles: { p1: person, p2: person }, plan: { slots, proposals: [], approved: null } }));
    const { profiles: migrated, plan } = createStore(old).get();
    assert.deepEqual([migrated.p1.name, migrated.p2.name, migrated.p1.weight], ['Yo', 'Ella', 80]);
    assert.deepEqual([plan.people, plan.author], [{ p1: 'Yo', p2: 'Ella' }, 'p1']);
  } finally {
    fs.rmSync(old, { recursive: true, force: true });
  }
});

test('la interfaz no tiene caracteres de control invisibles', () => {
  // Un \\b mal guardado impedía cambiar p1 y p2 por los nombres.
  assert.doesNotMatch(fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), /[\x00-\x08\x0b-\x1f]/);
});

test('lo fresco va a la frutería y lo procesado al súper', () => {
  for (const name of ['Tomates', 'Limones', 'Cebolla roja', 'Dientes de ajo', 'Champiñones', 'Plátano', 'Judías verdes', 'Piña', 'Espinacas frescas', 'Calabacines']) {
    assert.equal(sourceFor(name, 'super'), 'fruteria', name);
  }
  for (const name of ['Tomate triturado', 'Espinacas congeladas', 'Ajo en polvo', 'Patatas fritas', 'Pimientos del piquillo', 'Pimienta negra', 'Pimentón dulce', 'Colacao', 'Perejil seco', 'Remolacha cocida']) {
    assert.equal(sourceFor(name, 'super'), 'super', name);
  }
});

test('unidades aproximadas en lo que se cuenta por piezas', () => {
  const units = (name, quantity, unit = 'g') => approxUnits({ name, quantity, unit });
  assert.equal(units('cebolla', 75), '≈ ½ cebolla');
  assert.equal(units('Tomates', 260), '≈ 2 tomates');
  assert.equal(units('Limones', 120), '≈ 1 limón');
  assert.equal(units('Calabacines', 375), '≈ 1½ calabacines');
  assert.equal(units('Champiñones', 220), '≈ 11 champiñones');
  assert.equal(units('tomate cherry', 150), '≈ 10 tomates cherry');
  assert.equal(units('huevos', 120), '≈ 2 huevos');
  assert.equal(units('ajo', 10), '≈ 2 dientes');
  assert.equal(units('lentejas cocidas', 200), '≈ ½ bote');
  assert.equal(units('leche de coco', 400, 'ml'), '≈ 1 lata');
  for (const name of ['arroz', 'pechuga de pollo', 'ajo en polvo', 'cebolla caramelizada', 'patatas fritas', 'lentejas pardinas secas', 'pimienta negra', 'atún fresco', 'lechuga baby', 'pimientos del piquillo', 'espinacas congeladas', 'perejil seco']) {
    assert.equal(units(name, 200), '', name);
  }
  assert.equal(units('coliflor', 50), '', 'demasiado poco');
  assert.equal(units('huevos', 6, 'ud'), '', 'ya está en unidades');
  assert.equal(units('tomate', 0), '');
});

test('al comprar, las unidades se redondean a piezas enteras', () => {
  const buy = (name, quantity) => approxUnits({ name, quantity, unit: 'g' }, { buying: true });
  assert.equal(buy('cebolla', 490), '≈ 4 cebollas');
  assert.equal(buy('coliflor', 300), '≈ 1 coliflor');
  assert.equal(buy('brócoli', 360), '≈ 1 brócoli', 'no pide otra pieza por 10 g');
  assert.equal(buy('ajo', 30), '≈ 1 cabeza');
  assert.equal(buy('perejil', 10), '≈ 1 manojo');
  assert.equal(buy('espinacas', 60), '≈ 2 puñados');
  assert.equal(buy('espinacas baby', 60), '≈ 2 puñados');
  assert.equal(buy('calabaza', 600), '≈ ½ calabaza', 'se vende por trozos');
  assert.equal(buy('sandía', 300), '≈ 1 trozo');
});

test('los frescos habituales de la frutería tienen unidades', () => {
  for (const name of [
    'tomates', 'cebollas', 'cebolletas', 'dientes de ajo', 'cabezas de ajo', 'patatas', 'boniatos', 'zanahorias', 'pimientos rojos', 'pimientos verdes',
    'pimientos de padrón', 'calabacines', 'calabaza', 'berenjenas', 'pepinos', 'lechuga', 'espinacas', 'rúcula', 'canónigos', 'brócoli', 'coliflor',
    'repollo', 'puerros', 'apio', 'champiñones', 'setas', 'judías verdes', 'espárragos', 'alcachofas', 'acelgas', 'kale', 'remolacha', 'rábanos', 'nabos',
    'aguacates', 'limones', 'limas', 'naranjas', 'mandarinas', 'manzanas', 'plátanos', 'peras', 'uvas', 'fresas', 'arándanos', 'frambuesas', 'kiwis',
    'mangos', 'piña', 'melones', 'sandía', 'melocotones', 'granada', 'perejil', 'cilantro', 'jengibre',
  ]) {
    assert.match(approxUnits({ name, quantity: 200, unit: 'g' }, { buying: true }), /^≈ /, name);
  }
});

test('latas y botes usan el tamaño del producto de Mercadona', () => {
  const tuna = 'Atún claro al natural Hacendado, 6 latas x 80 Gramos (60 Gramos escurrido), 4,20€ por Pack';
  const jar = 'Garbanzo cocido Hacendado, Tarro, 570 Gramos (400 Gramos escurrido), 0,80€ por Unidad';
  assert.deepEqual(pieceFromLabel(tuna), { one: 'lata', many: 'latas', unit: 'g', size: 60 });
  assert.equal(pieceFromLabel('Atún, 3 latas x 80 Gramos (156 Gramos escurrido)').size, 52, 'escurrido de todo el pack');
  assert.equal(pieceFromLabel(jar).size, 400);
  assert.deepEqual(pieceFromLabel('Leche, 6 bricks x 1 Litro, 5,00€ por Pack'), { one: 'brick', many: 'bricks', unit: 'ml', size: 1000 });
  assert.equal(pieceFromLabel('Yogur natural Hacendado, 6 Unidades x 125 Gramos, 1,00€ por Pack').size, 125);
  assert.equal(pieceFromLabel('Arroz largo Hacendado, Paquete, 1 Kilo, 1,20€ por Unidad'), null);
  assert.equal(pieceFromLabel(null), null);

  const tomato = { name: 'tomate triturado', quantity: 800, unit: 'g' };
  const big = 'Tomate triturado, Bote, 800 Gramos, 1,00€ por Unidad';
  assert.equal(approxUnits(tomato), '≈ 2 botes');
  assert.equal(approxUnits(tomato, { favorite: big }), '≈ 1 bote');
  assert.equal(approxUnits(tomato, { option: { label: big, amount: 800 }, favorite: jar }), '≈ 1 bote', 'manda lo elegido');
  assert.equal(approxUnits({ name: 'atún al natural', quantity: 360, unit: 'g' }, { option: { label: tuna, amount: 360 } }), '≈ 6 latas');
});

test('la cesta suma cantidades y descuenta el stock una sola vez', () => {
  const meals = [
    meal('lunes-comida', ['p2'], [ing('Arroz', 100), ing('Huevos', 2, 'ud'), ing('Tomates', 200), ing('Agua', 240, 'ml')]),
    meal('lunes-cena', ['p1', 'p2'], [ing('arroz', 150), ing('Huevo', 4, 'ud'), ing('Tomate', 100, 'g', 'fruteria')]),
  ];
  const stock = [
    { id: 'a', name: 'ARROZ', quantity: 180, unit: 'g' },
    { id: 'b', name: 'Huevos', quantity: 12, unit: 'ud' },
    { id: 'c', name: 'Tomate', quantity: 2, unit: 'ud' },
  ];
  const items = buildBasket(meals, stock, newId);
  const get = name => items.find(i => i.name === name);
  assert.equal(items.length, 3);
  assert.deepEqual([get('Arroz').needed, get('Arroz').fromStock, get('Arroz').toBuy], [250, 180, 70]);
  assert.equal(get('Huevos').toBuy, 0);
  assert.equal(get('Tomates').source, 'fruteria');
  assert.equal(get('Tomates').toBuy, 300);
  assert.match(get('Tomates').note, /2 ud/);
});

test('el stock solo suma lo marcado y separa las unidades', () => {
  const stock = [{ id: 'a', name: 'Arroz', quantity: 50, unit: 'g' }];
  const result = addPurchase(stock, [
    { name: 'arroz', unit: 'g', bought: 1000, done: true },
    { name: 'Arroz', unit: 'ud', bought: 1, done: true },
    { name: 'Leche', unit: 'ml', bought: 1000, done: false },
  ], newId);
  assert.deepEqual(result.map(s => [s.quantity, s.unit]), [[1050, 'g'], [1, 'ud']]);
  assert.equal(stock[0].quantity, 50);
});

test('detecta menús que no encajan con el calendario', () => {
  assert.deepEqual(mealProblems(goodMeals(), slots), []);
  assert.equal(mealProblems([goodMeals()[0]], slots).length, 1);
  assert.equal(mealProblems([...goodMeals(), meal('martes-cena', ['p1'])], slots).length, 1);
  assert.equal(mealProblems([meal('lunes-comida', ['p1', 'p2']), goodMeals()[0]], slots).length, 1);
  assert.equal(mealProblems([], slots, { partial: true }).length, 1);
});

test('crea dos propuestas, corrige errores y no envía peso, altura ni edad', async () => {
  const calls = [];
  const ask = async call => {
    calls.push(call);
    const isFix = call.prompt.includes('respuesta anterior');
    return { name: 'Menú', summary: '', meals: isFix || calls.length > 1 ? goodMeals() : [] };
  };
  const menus = await createMenus({ request: 'Menú', author: 'p2', notes: '', slots, profiles, stock: [] }, ask);
  assert.equal(menus.length, 2);
  assert.equal(calls.length, 3);
  assert.deepEqual(menus[0].meals.map(m => m.slot), ['lunes-comida', 'lunes-cena']);
  assert.match(calls[0].prompt, /nueces/);
  assert.match(calls[0].prompt, /escrita por p2/);
  assert.doesNotMatch(calls[0].prompt, /"(weight|height|age)"/);
});

test('un cambio solo sustituye las comidas devueltas', async () => {
  const original = { name: 'Menú', summary: 'antes', meals: goodMeals().reverse() };
  const ask = async () => ({ summary: 'después', meals: [{ ...meal('lunes-cena', ['p1', 'p2']), dish: 'Nuevo' }] });
  const changed = await refineMenu({ request: 'x', author: 'p1', notes: '', slots, profiles, stock: [] }, original, 'cambia la cena', 'p2', ask);
  assert.deepEqual(changed.meals.map(m => m.dish), ['Plato lunes-comida', 'Nuevo']);
  assert.equal(changed.summary, 'después');
});

test('solo acepta productos que estaban en los resultados', async () => {
  const entries = [
    { item: { name: 'Arroz', toBuy: 150, unit: 'g' }, labels: ['Arroz A', 'Arroz B'] },
    { item: { name: 'Leche', toBuy: 1, unit: 'ml' }, labels: ['Leche'] },
  ];
  let prompt;
  const ask = async call => {
    prompt = call.prompt;
    return { matches: [{ item: 0, options: [{ candidate: 1, amount: 1000 }, { candidate: 1, amount: 5 }, { candidate: 9, amount: 1 }, { candidate: 0, amount: 0 }] }] };
  };
  assert.deepEqual(await matchProducts({ entries, profiles, notes: '' }, ask), [[{ label: 'Arroz B', amount: 1000 }], []]);
  assert.match(prompt, /nueces/);
});

test('agrupa el mismo producto y no repone lo que la persona ha quitado', () => {
  const item = (id, extra) => ({ id, source: 'super', query: 'arroz', options: [{ label: 'Arroz', amount: 1000 }], choice: 0, packs: 1, done: false, cart: null, ...extra });
  const added = { done: true, cart: { ok: true } };
  assert.deepEqual(cartGroups([item('a'), item('b', { packs: 2 }), item('c', added)]), [{ label: 'Arroz', query: 'arroz', ids: ['a', 'b'], target: 4 }]);
  assert.deepEqual(cartGroups([item('a', added), item('b', { cart: { ok: true } }), item('c', { choice: -1 }), item('d', { packs: 0 }), item('e', { done: true }), item('f', { source: 'fruteria' })]), []);
});

/** Extensión simulada: responde a cada encargo con lo que devuelva `answer`. */
async function fakeExtension(bridge, answer, signal) {
  while (!signal.aborted) {
    const { command } = await bridge.next(signal);
    if (command) bridge.result({ id: command.id, ...answer(command) });
  }
}

test('el puente con la extensión espera el acceso y traduce los errores', async () => {
  const bridge = createShop({ loginCheckMs: 1, commandWaitMs: 500 });
  const stop = new AbortController();
  // Sin sesión, pasando por otra web, un falso positivo y, por fin, dentro.
  const states = [{ data: { loggedIn: false } }, { error: 'elsewhere' }, { data: { loggedIn: true } }, { error: 'web' }, { data: { loggedIn: true } }, { data: { loggedIn: true } }];
  const seen = [];
  const extension = fakeExtension(bridge, ({ op, args }) => {
    seen.push(op);
    if (op === 'status') {
      assert.equal(args.postcode, '28001');
      return states.shift();
    }
    if (op === 'search') return { data: ['Arroz', 5, null] };
    if (op === 'ensure') return args.query === 'mal' ? { error: 'blocked' } : { data: args.target - 1 };
    return { data: true };
  }, stop.signal);
  const messages = [];
  await bridge.open({ postcode: '28001', onStatus: m => messages.push(m) });
  assert.equal(states.length, 0);
  assert.equal(seen[0], 'open');
  assert.ok(messages.some(m => m.includes('Google')));
  assert.deepEqual(await bridge.search('arroz'), ['Arroz']);
  await assert.rejects(bridge.ensureQuantity('mal', 'x', 1), { status: 503 });
  await assert.rejects(bridge.ensureQuantity('bien', 'x', 2), { status: 502 }, 'cantidad insuficiente');
  stop.abort();
  await extension;
});

test('el puente avisa si falta la extensión y no ejecuta encargos caducados', async () => {
  const bridge = createShop({ connectWaitMs: 20, commandWaitMs: 30, pollMs: 20 });
  await assert.rejects(bridge.open(), /extensión/);
  await assert.rejects(bridge.search('arroz'), { status: 503 });
  assert.equal((await bridge.next()).command, null, 'el encargo caducado se ha retirado');
  // Una página cerrada no se queda con el encargo.
  const closed = new AbortController();
  const old = bridge.next(closed.signal);
  closed.abort();
  assert.equal((await old).command, null);
  const search = bridge.search('leche');
  const { command } = await bridge.next();
  bridge.result({ id: command.id, data: ['Leche'] });
  assert.deepEqual(await search, ['Leche']);
});

let dir;
let server;
let base;
const planner = {
  interpret: async () => ({ slots, notes: '', questions: [], profileUpdates: [] }),
  createMenus: async () => ['A', 'B'].map(name => ({
    name, summary: '', meals: [meal('lunes-cena', ['p1', 'p2'], [ing('Arroz', 200), ing('Tomate', 300)])],
  })),
  refineMenu: async (_input, proposal) => ({ ...proposal, summary: 'cambiado' }),
  matchProducts: async ({ entries }) => entries.map(e => e.labels.map(label => ({ label, amount: 100 }))),
};
const opened = [];
// Tienda simulada: las pruebas nunca abren Mercadona.
const shop = {
  calls: [],
  fail: null,
  open: async options => { shop.opened = options; },
  search: async query => [`${query} bueno, 1,00€ por Unidad`, `${query} otro, 2,00€ por Unidad`],
  ensureQuantity: async (_query, label, target) => {
    if (shop.fail) throw shop.fail;
    shop.calls.push([label, target]);
    return target;
  },
  showCart: async () => {},
};

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compra-test-'));
  server = createApp({ store: createStore(dir), planner, shop, openBrowser: url => opened.push(url) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

async function api(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('recorrido completo: datos, menú, cesta y stock', async () => {
  const request = { request: 'Cena del lunes', author: 'p1', slots, stockReviewed: true };
  assert.equal((await api('POST', '/api/menus', request)).status, 400, 'faltan los datos personales');
  assert.equal((await api('POST', '/api/interpret', { request: 'Cena', author: 'p1' })).status, 400, 'faltan los datos personales');
  assert.equal((await api('PUT', '/api/profiles', profileList.map(p => ({ ...p, id: null })))).status, 200);
  assert.equal((await api('POST', '/api/interpret', { request: 'Cena', author: 'p9' })).status, 400, 'no existe quien escribe');
  assert.equal((await api('POST', '/api/menus', { ...request, stockReviewed: false })).status, 400, 'falta revisar el stock');
  await api('PUT', '/api/stock', [{ name: 'Arroz', quantity: 50, unit: 'g' }]);
  assert.equal((await api('POST', '/api/menus', request)).body.plan.proposals.length, 2);
  assert.equal((await api('POST', '/api/refine', { index: 1, instruction: 'otro', author: 'p2' })).body.plan.proposals[1].summary, 'cambiado');

  // Al quitar a alguien, su menú se conserva, pero no se puede cambiar ni crear otro con el calendario antiguo.
  await api('PUT', '/api/profiles', [profileList[0], { ...profileList[1], name: 'Samu' }]);
  let view = (await api('PUT', '/api/profiles', [profileList[0], { ...person, name: 'Noa' }])).body;
  assert.deepEqual([Object.keys(view.profiles), Object.keys(view.targets), view.plan.people], [['p1', 'p3'], ['p1', 'p3'], { p1: 'Álex', p2: 'Samu' }]);
  assert.equal((await api('POST', '/api/refine', { index: 1, instruction: 'otro', author: 'p1' })).status, 409);
  assert.equal((await api('POST', '/api/menus', request)).status, 400, 'calendario de otras personas');
  view = (await api('PUT', '/api/profiles', [{ ...profileList[0], name: 'Alexis' }])).body;
  assert.equal(view.profiles.p1.name, 'Alexis');

  let { basket } = (await api('POST', '/api/approve', { index: 1 })).body;
  assert.equal((await api('POST', '/api/approve', { index: 0 })).status, 409, 'ya está aprobado');
  assert.deepEqual(basket.items.map(i => [i.name, i.source, i.toBuy]), [['Arroz', 'super', 150], ['Tomate', 'fruteria', 300]]);

  const { id } = basket;
  const ids = basket.items.map(i => i.id);
  assert.equal((await api('POST', '/api/confirm', { id, source: 'super' })).status, 400, 'nada marcado');
  assert.equal((await api('POST', '/api/shop/search', { id, ids })).status, 403, 'falta aceptar el aviso');
  assert.equal((await api('POST', '/api/shop/accept', {})).status, 400);
  await api('POST', '/api/shop/accept', { accepted: true });

  assert.equal((await api('PUT', '/api/postcode', { postcode: '2800' })).status, 400);
  assert.equal((await api('PUT', '/api/postcode', { postcode: '28001' })).body.postcode, '28001');

  // En segundo plano, como lo usa la app.
  const { job } = (await api('POST', '/api/shop/search', { id, ids, background: true })).body;
  let status;
  do status = (await api('POST', '/api/job', { id: job })).body; while (!status.done);
  basket = status.data.basket;
  assert.equal(shop.opened.postcode, '28001');
  assert.equal((await api('POST', '/api/job', { id: job })).status, 404, 'el resultado se entrega una vez');
  assert.deepEqual([basket.items[0].packs, basket.items[0].bought], [2, 200], '150 g en paquetes de 100 g');
  assert.equal(basket.items[1].options, undefined, 'la frutería nunca se busca');
  assert.equal(shop.calls.length, 0, 'buscar no añade nada');

  // Se puede cambiar la elección, pero no inventar productos.
  const edited = basket.items.map(i => (i.id === ids[0] ? { ...i, choice: 1, packs: 3, options: [{ label: 'Falso', amount: 1 }] } : i));
  basket = (await api('PUT', '/api/basket', { id, items: edited })).body.basket;
  assert.equal(basket.items[0].options[1].label, 'Arroz otro, 2,00€ por Unidad');

  shop.fail = new UserError('Agotado');
  let filled = (await api('POST', '/api/shop/fill', { id })).body;
  assert.deepEqual(filled.fill, { added: 0, failed: 1, cartOpen: true });
  assert.deepEqual([filled.basket.items[0].done, filled.basket.items[0].cart.message], [false, 'Agotado']);
  shop.fail = new UserError('Captcha', 503);
  assert.equal((await api('POST', '/api/shop/fill', { id })).status, 503, 'un bloqueo lo detiene todo');
  shop.fail = null;
  filled = (await api('POST', '/api/shop/fill', { id })).body;
  assert.deepEqual(shop.calls, [['Arroz otro, 2,00€ por Unidad', 3]], 'solo se envía lo revisado del súper');
  assert.equal(filled.basket.items[0].done, true);
  assert.equal((await api('POST', '/api/shop/fill', { id })).status, 400, 'no se envía dos veces');

  basket = filled.basket;
  basket.items[0].bought = 1000;
  await api('PUT', '/api/basket', { id: basket.id, items: basket.items });
  let state = (await api('POST', '/api/confirm', { id: basket.id, source: 'super' })).body;
  assert.deepEqual(state.stock.map(s => [s.name, s.quantity]), [['Arroz', 1050]], 'la frutería se confirma aparte');
  assert.equal((await api('POST', '/api/confirm', { id: basket.id, source: 'super' })).status, 409, 'no se suma dos veces');

  // Lo confirmado no se puede editar ni borrar.
  state = (await api('PUT', '/api/basket', { id: basket.id, items: [] })).body;
  assert.deepEqual(state.basket.items.map(i => [i.name, i.bought]), [['Arroz', 1000]]);

  assert.equal(createStore(dir).get().stock[0].quantity, 1050, 'se conserva al reiniciar');
});

test('no reemplaza una cesta pendiente sin avisar', async () => {
  const solo = SLOT_IDS.map(id => ({ id, p1: id === 'lunes-cena' ? 'casa' : 'fuera' }));
  const request = { request: 'Otra', author: 'p1', slots: solo, stockReviewed: true };
  await api('POST', '/api/menus', request);
  await api('POST', '/api/approve', { index: 0, replace: true });
  await api('POST', '/api/menus', request);
  assert.equal((await api('POST', '/api/approve', { index: 0 })).status, 409);
  assert.equal((await api('POST', '/api/approve', { index: 0, replace: true })).status, 200);
});

test('empezar otra semana borra solo el menú y la cesta, y guarda una copia', async () => {
  await api('PUT', '/api/postcode', { postcode: '28001' });
  const before = createStore(dir).get();
  assert.ok(before.plan && before.basket);
  assert.equal((await api('POST', '/api/new-week', {})).status, 400, 'falta confirmar');
  assert.ok(createStore(dir).get().plan);

  const { status, body } = await api('POST', '/api/new-week', { confirmed: true });
  assert.equal(status, 200);
  assert.deepEqual([body.plan, body.basket], [null, null]);
  assert.deepEqual(createStore(dir).get(), { ...before, plan: null, basket: null }, 'lo demás no cambia');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'copias', body.backup), 'utf8')), before, 'la copia está completa');
  assert.equal((await api('POST', '/api/new-week', { confirmed: true })).status, 400, 'ya no queda nada');
});

test('si falla la copia, no se borra nada', async () => {
  const state = { plan: { people: {} }, basket: null };
  let updated = false;
  const store = { get: () => state, backup: () => { throw new UserError('Sin espacio', 500); }, update: () => { updated = true; } };
  const broken = createApp({ store, planner, shop });
  await new Promise(resolve => broken.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${broken.address().port}/api/new-week`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"confirmed":true}',
    });
    assert.equal(res.status, 500);
    assert.equal(updated, false);
  } finally {
    await new Promise(resolve => broken.close(resolve));
  }
});

test('la lista exportada elige un emoji para cada producto', () => {
  const expected = {
    'Pimientos rojos': '🫑', 'pimienta negra': '🧂', 'leche de coco': '🥥', 'tortillas de trigo': '🫓', 'pan rallado': '🍞',
    'Champiñones': '🍄', 'tomate triturado': '🍅', 'calabacín': '🥒', 'calabaza': '🎃', 'filetes de ternera': '🥩', 'detergente': '🧺',
    'salsa de soja': '🫘', 'salmón congelado': '🐟', 'ajo': '🧄',
  };
  for (const [name, emoji] of Object.entries(expected)) assert.equal(emojiFor(name), emoji, name);
});

test('en segundo plano también llegan los errores', async () => {
  const { job } = (await api('POST', '/api/interpret', { request: '', background: true })).body;
  let status;
  do status = (await api('POST', '/api/job', { id: job })).body; while (!status.done);
  assert.equal(status.error, 'Escribe qué menú necesitas.');
});

test('usa siempre la dirección que reconoce la extensión', async () => {
  const { port } = server.address();
  const { status, location } = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: `localhost:${port}` } }, res => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    }).on('error', reject);
  });
  assert.deepEqual([status, location], [302, `${base}/`]);
  assert.equal((await api('POST', '/api/open-chrome', {})).status, 200);
  assert.deepEqual(opened, [`${base}/`]);
});

test('rechaza peticiones de otras webs y rutas desconocidas', async () => {
  assert.equal((await api('PUT', '/api/stock', [], { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await api('PUT', '/api/stock', [], { 'Content-Type': 'text/plain' })).status, 415);
  for (const file of ['units.js', 'list-image.js']) assert.equal((await fetch(`${base}/${file}`)).status, 200, file);
  assert.equal((await api('GET', '/../package.json')).status, 404);
  assert.equal((await api('GET', '/constructor')).status, 404);
});

test('recetas: una por página y con el texto escapado', () => {
  const r = { title: 'Pollo <al> horno', meta: 'Lunes · Cena · 30 min', portions: ['Álex: 1 plato'], ingredients: ['Pollo: 300 g'], steps: ['Hornear'] };
  const html = recipesHtml('Menú', [r, { ...r, title: 'Lentejas' }]);
  assert.equal(html.match(/<section class="recipe">/g).length, 2);
  assert.match(html, /break-after: page/);
  assert.match(html, /Pollo &#60;al&#62; horno/);
});

test('el servidor entrega todos los módulos que importa la app', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  for (const file of fs.readdirSync(new URL('../public/', import.meta.url)).filter(f => f !== 'index.html')) {
    assert.ok(server.includes(`'/${file}'`), `Falta /${file} en STATIC`);
  }
});

test('los datos se guardan fuera de la carpeta del código', () => {
  assert.equal(defaultDataDir({ APPDATA: path.join('C:', 'AppData') }), path.join('C:', 'AppData', 'compra'));
  assert.equal(defaultDataDir({ APPDATA: 'x', COMPRA_DATA_DIR: 'otra' }), 'otra');
});

test('copia los datos de la carpeta antigua sin borrarlos ni sobrescribir', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'compra-mig-'));
  try {
    const legacy = path.join(root, 'data');
    const dir = path.join(root, 'nueva');
    assert.equal(migrateLegacyData(legacy, dir), false, 'sin datos antiguos no hace nada');
    fs.mkdirSync(path.join(legacy, 'copias'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'compra.json'), '{"stock":[1]}');
    fs.writeFileSync(path.join(legacy, 'copias', 'a.json'), 'copia');
    assert.equal(migrateLegacyData(legacy, dir), true);
    assert.equal(fs.readFileSync(path.join(dir, 'compra.json'), 'utf8'), '{"stock":[1]}');
    assert.equal(fs.readFileSync(path.join(dir, 'copias', 'a.json'), 'utf8'), 'copia');
    assert.ok(fs.existsSync(path.join(legacy, 'compra.json')), 'la carpeta antigua sigue igual');
    fs.writeFileSync(path.join(dir, 'compra.json'), '{"stock":[2]}');
    assert.equal(migrateLegacyData(legacy, dir), false, 'si ya hay datos nuevos no los toca');
    assert.equal(fs.readFileSync(path.join(dir, 'compra.json'), 'utf8'), '{"stock":[2]}');
    assert.equal(migrateLegacyData(legacy, legacy), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('avisa si Claude Code falta o no tiene sesión, sin mostrar datos de la cuenta', async () => {
  const account = { loggedIn: true, email: 'persona@example.com' };
  assert.equal(await checkClaude(async () => account), null);
  const out = await checkClaude(async () => ({ ...account, loggedIn: false }));
  assert.match(out, /sesión/);
  assert.doesNotMatch(out, /@/);
  assert.match(await checkClaude(async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); }), /No encuentro Claude Code/);
  assert.match(await checkClaude(async () => { throw new Error('x'); }), /No he podido comprobar/);
});

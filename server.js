import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  SOURCES, UserError, addPurchase, applyOptions, buildBasket, cartGroups, mergeShopping, namesOf,
  normalizeName, targetsFor, validateItems, validatePostcode, validateProfiles, validateSlots, validateStock,
} from './src/domain.js';
import { FATAL, createShop } from './src/mercadona.js';
import * as claudePlanner from './src/planner.js';
import { checkClaude } from './src/checks.js';
import { createStore, migrateLegacyData } from './src/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/list-image.js': ['list-image.js', 'text/javascript'],
  '/units.js': ['units.js', 'text/javascript'],
  '/recipes-print.js': ['recipes-print.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

/** Abre la app en Chrome, donde está la extensión, aunque no sea el navegador predeterminado. */
function openInChrome(url) {
  const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(dir => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(file => existsSync(file));
  if (!chrome) return false;
  spawn(chrome, [url], { detached: true, stdio: 'ignore' }).on('error', e => console.error(e)).unref();
  return true;
}

function requiredText(value, message) {
  const s = String(value ?? '').trim();
  if (!s) throw new UserError(message);
  if (s.length > 4000) throw new UserError('El texto es demasiado largo.');
  return s;
}

async function readJson(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new UserError('Se esperaba JSON.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1e6) throw new UserError('Demasiados datos.', 413);
    chunks.push(chunk);
  }
  let body = null;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { /* Se comprueba a continuación. */ }
  if (body === null || typeof body !== 'object') throw new UserError('JSON no válido.');
  return body;
}

export function createApp({ store, shop, planner = claudePlanner, openBrowser = openInChrome }) {
  const newId = () => randomUUID();
  let busy = false;
  let shopping = false;
  let progress = '';
  const jobs = new Map();
  const setProgress = message => { progress = message; };

  // El navegador puede cortar esperas de varios minutos: las tareas largas siguen aquí y la app consulta cómo van.
  const startJob = task => {
    const id = newId();
    const job = { done: false };
    jobs.set(id, job);
    Promise.resolve().then(task).then(
      data => Object.assign(job, { done: true, data }),
      e => {
        if (!(e instanceof UserError)) console.error(e);
        const error = e instanceof UserError ? e.message : 'Error interno. Mira la ventana donde se ejecuta la app.';
        Object.assign(job, { done: true, error });
      },
    );
    return { job: id };
  };

  // Una tarea a la vez: evita gastar límites con dobles clics y pisar cambios del menú.
  const exclusive = async task => {
    if (busy) throw new UserError('Claude ya está trabajando. Espera a que termine.', 409);
    busy = true;
    try {
      return await task();
    } finally {
      busy = false;
      progress = '';
    }
  };

  const view = () => {
    const state = store.get();
    const targets = state.profiles && Object.fromEntries(Object.entries(state.profiles).map(([id, p]) => [id, targetsFor(p)]));
    const { profiles, stock, plan, basket, favorites, postcode, mercadonaAccepted } = state;
    return { profiles, targets, stock, plan, basket, favorites, postcode, mercadonaAccepted: Boolean(mercadonaAccepted), extensionDir: path.join(ROOT, 'extension'), dataDir: store.dir };
  };

  const requireProfiles = () => {
    const { profiles } = store.get();
    if (!profiles) throw new UserError('Primero rellena vuestros datos en "Nosotros".');
    return profiles;
  };

  /** Comprueba quién escribe ("yo"). */
  const requireAuthor = (author, profiles) => {
    if (!Object.hasOwn(profiles, String(author))) throw new UserError('Indica quién escribe.');
    return author;
  };

  const openProposal = index => {
    const { plan } = store.get();
    const proposal = Number.isInteger(index) ? plan?.proposals[index] : null;
    if (!proposal) throw new UserError('No encuentro esa propuesta.', 404);
    if (plan.approved !== null) throw new UserError('Este menú ya está aprobado.', 409);
    return proposal;
  };

  // Mientras se usa la tienda no se puede editar la cesta.
  const withShop = (id, task) => exclusive(async () => {
    const basket = currentBasket(id);
    if (basket.confirmed.super) throw new UserError('Esta compra ya está confirmada.', 409);
    if (!store.get().mercadonaAccepted) throw new UserError('Antes de usar Mercadona, acepta el aviso.', 403);
    shopping = true;
    try {
      await shop.open({ postcode: store.get().postcode, onStatus: setProgress });
      return await task(basket);
    } finally {
      shopping = false;
    }
  });

  const assertNotShopping = () => {
    if (shopping) throw new UserError('Espera a que la app termine con Mercadona.', 409);
  };

  /** Tolera fallos sueltos, pero se detiene ante un bloqueo o 3 fallos seguidos de la web. */
  const failureGuard = () => {
    let failures = 0;
    return {
      ok: () => { failures = 0; },
      failed: e => {
        if (!(e instanceof UserError) || e.status === FATAL) throw e;
        if (e.status === 502 && ++failures >= 3) {
          throw new UserError('Mercadona ha fallado 3 veces seguidas, así que la app se ha detenido. Puede que la web haya cambiado.', FATAL);
        }
      },
    };
  };

  const updateItems = (ids, change) => store.update(s => {
    for (const item of s.basket.items) if (ids.includes(item.id)) change(item, s);
  });

  const currentBasket = id => {
    const { basket } = store.get();
    if (!basket || basket.id !== id) throw new UserError('La cesta ha cambiado. Recarga la página.', 409);
    return basket;
  };

  const routes = {
    'GET /api/state': view,

    'PUT /api/profiles': body => {
      const { profiles: current, plan } = store.get();
      const profiles = validateProfiles(body, current ?? {}, Object.keys(plan?.people ?? {}));
      store.update(s => {
        s.profiles = profiles;
        // El menú guarda el último nombre de cada persona, por si luego se quita.
        for (const id of Object.keys(s.plan?.people ?? {})) {
          const person = profiles[id] ?? current?.[id];
          if (person) s.plan.people[id] = person.name;
        }
      });
      return view();
    },

    'PUT /api/stock': body => {
      const stock = validateStock(body, newId);
      store.update(s => { s.stock = stock; });
      return view();
    },

    'POST /api/interpret': body => exclusive(() => {
      const request = requiredText(body.request, 'Escribe qué menú necesitas.');
      const profiles = requireProfiles();
      return planner.interpret({ request, author: requireAuthor(body.author, profiles), profiles });
    }),

    'POST /api/menus': body => exclusive(async () => {
      const profiles = requireProfiles();
      const { stock } = store.get();
      if (body.stockReviewed !== true) throw new UserError('Revisa el stock antes de crear los menús.');
      const input = {
        request: requiredText(body.request, 'Escribe qué menú necesitas.'),
        author: requireAuthor(body.author, profiles),
        notes: String(body.notes ?? '').slice(0, 4000),
        slots: validateSlots(body.slots, Object.keys(profiles)),
      };
      const proposals = await planner.createMenus({ ...input, profiles, stock });
      store.update(s => { s.plan = { ...input, people: namesOf(profiles), proposals, approved: null }; });
      return view();
    }),

    'POST /api/refine': body => exclusive(async () => {
      const proposal = openProposal(body.index);
      const instruction = requiredText(body.instruction, 'Escribe qué quieres cambiar.');
      const profiles = requireProfiles();
      const author = requireAuthor(body.author, profiles);
      const { plan, stock } = store.get();
      if (Object.keys(plan.people).some(id => !Object.hasOwn(profiles, id))) {
        throw new UserError('Este menú incluye a alguien que ya no está en "Nosotros". Crea un menú nuevo.', 409);
      }
      const changed = await planner.refineMenu({ ...plan, profiles, stock }, proposal, instruction, author);
      store.update(s => { s.plan.proposals[body.index] = changed; });
      return view();
    }),

    'POST /api/approve': body => exclusive(() => {
      const proposal = openProposal(body.index);
      const { basket, stock } = store.get();
      const pending = basket?.items.some(i => !basket.confirmed[i.source] && (i.toBuy > 0 || i.done));
      if (pending && body.replace !== true) throw new UserError('Hay una cesta sin confirmar.', 409);
      const items = buildBasket(proposal.meals, stock, newId);
      store.update(s => {
        s.plan.approved = body.index;
        s.basket = { id: newId(), items, confirmed: { super: false, fruteria: false } };
      });
      return view();
    }),

    // Borra solo el menú y la cesta. Si no se puede guardar la copia, no borra nada.
    'POST /api/new-week': body => exclusive(() => {
      const { plan, basket } = store.get();
      if (!plan && !basket) throw new UserError('No hay ningún menú ni cesta que borrar.');
      if (body.confirmed !== true) throw new UserError('Confirma que quieres empezar otra semana.');
      const backup = store.backup();
      store.update(s => {
        s.plan = null;
        s.basket = null;
      });
      return { ...view(), backup };
    }),

    'PUT /api/basket': body => {
      assertNotShopping();
      const basket = currentBasket(body.id);
      const items = validateItems(body.items, newId);
      // Lo confirmado ya está sumado al stock, así que no se puede modificar.
      const locked = basket.items.filter(i => basket.confirmed[i.source]);
      const lockedIds = new Set(locked.map(i => i.id));
      const editable = items.filter(i => !basket.confirmed[i.source] && !lockedIds.has(i.id))
        .map(i => mergeShopping(basket.items.find(old => old.id === i.id), i));
      store.update(s => {
        s.basket.items = [...locked, ...editable].sort((a, b) => a.name.localeCompare(b.name, 'es'));
      });
      return view();
    },

    'POST /api/confirm': body => {
      assertNotShopping();
      if (!SOURCES.includes(body.source)) throw new UserError('Lista no válida.');
      const basket = currentBasket(body.id);
      if (basket.confirmed[body.source]) throw new UserError('Esta compra ya está en el stock.', 409);
      const items = basket.items.filter(i => i.source === body.source);
      if (!items.some(i => i.done && i.bought > 0)) throw new UserError('Marca primero lo que has comprado.');
      store.update(s => {
        s.stock = addPurchase(s.stock, items, newId);
        s.basket.confirmed[body.source] = true;
      });
      return view();
    },

    // Canal con la extensión de Chrome: recoge encargos y devuelve resultados.
    'POST /api/ext/next': (_body, signal) => shop.next(signal),
    'POST /api/ext/result': body => {
      shop.result(body);
      return {};
    },

    'POST /api/open-chrome': (_body, _signal, port) => {
      if (!openBrowser(`http://127.0.0.1:${port}/`)) throw new UserError('No encuentro Chrome en este PC.', 404);
      return {};
    },

    'POST /api/job': body => {
      const job = jobs.get(body.id);
      if (!job) throw new UserError('La app se ha reiniciado. Recarga la página.', 404);
      if (!job.done) return { done: false, progress };
      jobs.delete(body.id);
      return job;
    },

    'PUT /api/postcode': body => {
      const postcode = validatePostcode(body.postcode);
      store.update(s => { s.postcode = postcode; });
      return view();
    },

    'POST /api/shop/accept': body => {
      if (body.accepted !== true) throw new UserError('Marca la casilla para aceptar.');
      store.update(s => { s.mercadonaAccepted = new Date().toISOString(); });
      return view();
    },

    // Busca los productos indicados y propone formatos. No añade nada al carro.
    'POST /api/shop/search': body => withShop(body.id, async basket => {
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const items = basket.items.filter(i => ids.includes(i.id) && i.source === 'super' && i.toBuy > 0 && !i.done);
      if (!items.length) throw new UserError('No hay productos pendientes de buscar.');
      const custom = items.length === 1 && body.query ? requiredText(body.query, '').slice(0, 120) : null;
      const { profiles, plan, favorites } = store.get();
      const guard = failureGuard();
      const entries = [];
      for (const [index, item] of items.entries()) {
        setProgress(`Buscando ${index + 1} de ${items.length}: ${item.name}…`);
        const name = custom ?? item.name;
        // Si el nombre completo no da resultados, prueba con sus dos primeras palabras.
        const short = name.split(/\s+/).slice(0, 2).join(' ');
        const entry = { item, query: name, labels: [], favorite: new Map(Object.entries(favorites)).get(normalizeName(item.name)) };
        try {
          for (const query of new Set([name, short])) {
            entry.query = query;
            entry.labels = await shop.search(query);
            if (entry.labels.length) break;
          }
          guard.ok();
        } catch (e) {
          guard.failed(e);
        }
        entries.push(entry);
      }
      const found = entries.filter(e => e.labels.length);
      if (!found.length && entries.length > 1) throw new UserError('Mercadona no ha devuelto ningún resultado. Puede que la web haya cambiado.', 502);
      setProgress('Claude está eligiendo los productos…');
      const options = found.length ? await planner.matchProducts({ entries: found, profiles, notes: plan?.notes }) : [];
      const byId = new Map(found.map((e, i) => [e.item.id, options[i]]));
      for (const { item, query } of entries) {
        updateItems([item.id], i => applyOptions(i, query, byId.get(item.id) ?? []));
      }
      return view();
    }),

    // Añade lo revisado y deja el carro abierto. Nunca tramita el pedido.
    'POST /api/shop/fill': body => withShop(body.id, async basket => {
      const groups = cartGroups(basket.items);
      if (!groups.length) throw new UserError('No hay productos pendientes de añadir.');
      const guard = failureGuard();
      let added = 0;
      for (const [index, { label, query, ids, target }] of groups.entries()) {
        setProgress(`Añadiendo al carro ${index + 1} de ${groups.length}…`);
        try {
          const quantity = await shop.ensureQuantity(query, label, target);
          const message = quantity > target ? `En el carro ya había ${quantity}. Revísalo.` : 'En el carro';
          updateItems(ids, (item, s) => {
            item.cart = { ok: true, message };
            item.done = true;
            s.favorites = Object.fromEntries([...Object.entries(s.favorites), [normalizeName(item.name), label]]);
          });
          added += ids.length;
          guard.ok();
        } catch (e) {
          if (e instanceof UserError) updateItems(ids, item => { item.cart = { ok: false, message: e.message }; });
          guard.failed(e);
        }
      }
      let cartOpen = true;
      try {
        await shop.showCart();
      } catch (e) {
        cartOpen = false; // Los productos ya están añadidos: no se trata como un fallo de todo el proceso.
        console.error(e);
      }
      return { ...view(), fill: { added, failed: groups.reduce((n, g) => n + g.ids.length, 0) - added, cartOpen } };
    }),
  };

  return http.createServer(async (req, res) => {
    const send = (status, type, data) => {
      res.writeHead(status, {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      });
      res.end(data);
    };
    try {
      // Impide que otra web abierta en el navegador lea o cambie los datos (DNS rebinding y CSRF).
      const { host, origin } = req.headers;
      if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host ?? '') || (origin && origin !== `http://${host}`)) {
        throw new UserError('Acceso no permitido.', 403);
      }
      const pathname = req.url.split('?')[0];
      // La extensión solo reconoce 127.0.0.1.
      if (req.method === 'GET' && pathname === '/' && host.startsWith('localhost:')) {
        res.writeHead(302, { Location: `http://127.0.0.1:${req.socket.localPort}/`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (req.method === 'GET' && Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        return send(200, type, await fs.readFile(path.join(ROOT, 'public', file)));
      }
      const route = `${req.method} ${pathname}`;
      if (!Object.hasOwn(routes, route)) throw new UserError('No encontrado.', 404);
      const body = req.method === 'GET' ? undefined : await readJson(req);
      const closed = new AbortController();
      res.on('close', () => closed.abort());
      const result = body?.background === true
        ? startJob(() => routes[route](body))
        : await routes[route](body, closed.signal, req.socket.localPort);
      send(200, 'application/json', JSON.stringify(result));
    } catch (e) {
      const known = e instanceof UserError;
      if (!known) console.error(e);
      const error = known ? e.message : 'Error interno. Mira la ventana donde se ejecuta la app.';
      send(known ? e.status : 500, 'application/json', JSON.stringify({ error }));
    }
  });
}

/** Los datos van fuera de la carpeta del código: así no se comparten ni se pierden al actualizar. */
export function defaultDataDir(env = process.env) {
  return env.COMPRA_DATA_DIR || path.join(env.APPDATA || path.join(os.homedir(), '.config'), 'compra');
}

function start() {
  const port = Number(process.env.PORT) || 3210;
  const url = `http://127.0.0.1:${port}`; // Con "localhost", Windows puede tardar unos segundos en conectar.
  const dataDir = defaultDataDir();
  // Las versiones anteriores guardaban los datos en la carpeta "data" del código.
  const legacyDir = path.join(ROOT, 'data');
  if (migrateLegacyData(legacyDir, dataDir)) {
    console.log(`Tus datos se han copiado de ${legacyDir} a ${dataDir}.\nCuando compruebes que todo está bien, borra la carpeta antigua: tiene datos personales.\n`);
  } else if (existsSync(path.join(legacyDir, 'compra.json')) && path.resolve(legacyDir) !== path.resolve(dataDir)) {
    console.log(`La carpeta ${legacyDir} ya no se usa. Si no la necesitas, bórrala: tiene datos personales.\n`);
  }
  const server = createApp({ store: createStore(dataDir), shop: createShop() });
  server.on('error', e => {
    if (e.code !== 'EADDRINUSE') throw e;
    console.error(`El puerto ${port} está ocupado. Puede que la app ya esté abierta en ${url}`);
    process.exitCode = 1;
  });
  // Solo se puede acceder desde este PC.
  server.listen(port, '127.0.0.1', () => {
    console.log(`Compra está lista en ${url}\nTus datos están en ${dataDir}\nPara cerrarla, cierra esta ventana.`);
    if (process.env.COMPRA_OPEN && !openInChrome(url)) console.log('No encuentro Chrome. Abre esa dirección en Chrome.');
    checkClaude().then(problem => { if (problem) console.log(`\nAVISO: ${problem}`); });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();

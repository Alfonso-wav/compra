import fs from 'node:fs';
import path from 'node:path';

const EMPTY = { profiles: null, stock: [], plan: null, basket: null, favorites: {}, mercadonaAccepted: null, postcode: null };

/** Adapta los datos de cuando solo había dos personas sin nombre editable ("Yo" y "Ella"). */
function migrate(state) {
  const oldNames = { p1: 'Yo', p2: 'Ella' };
  for (const [id, profile] of Object.entries(state.profiles ?? {})) profile.name ??= oldNames[id] ?? id;
  if (state.plan) {
    state.plan.people ??= oldNames;
    state.plan.author ??= 'p1';
  }
  return state;
}

/** Estado en un JSON local. Se escribe en un temporal y se renombra para no dejarlo a medias. */
export function createStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'compra.json');
  // Si el JSON está dañado, falla al arrancar en vez de sobrescribir los datos.
  let state = fs.existsSync(file)
    ? migrate({ ...EMPTY, ...JSON.parse(fs.readFileSync(file, 'utf8')) })
    : structuredClone(EMPTY);
  return {
    dir,
    get: () => state,
    /** Guarda una copia de todo en la carpeta "copias" y devuelve el nombre del archivo. */
    backup() {
      const copies = path.join(dir, 'copias');
      fs.mkdirSync(copies, { recursive: true });
      const name = `compra-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      // "wx" impide sobrescribir otra copia.
      fs.writeFileSync(path.join(copies, name), JSON.stringify(state, null, 2), { flag: 'wx' });
      return name;
    },
    update(change) {
      const next = structuredClone(state);
      change(next);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
      fs.renameSync(`${file}.tmp`, file);
      state = next;
    },
  };
}

/**
 * Copia los datos de la carpeta antigua si la nueva aún no tiene. No borra nada: eso lo decide la persona.
 * compra.json va el último y se renombra desde un temporal, así que si algo falla se reintenta al arrancar.
 */
export function migrateLegacyData(legacyDir, dir) {
  const legacy = path.join(legacyDir, 'compra.json');
  const file = path.join(dir, 'compra.json');
  if (path.resolve(legacyDir) === path.resolve(dir) || !fs.existsSync(legacy) || fs.existsSync(file)) return false;
  fs.mkdirSync(dir, { recursive: true });
  const copies = path.join(legacyDir, 'copias');
  // Sin "force" no sobrescribe copias que ya estén en la carpeta nueva.
  if (fs.existsSync(copies)) fs.cpSync(copies, path.join(dir, 'copias'), { recursive: true, force: false });
  fs.copyFileSync(legacy, `${file}.tmp`);
  fs.renameSync(`${file}.tmp`, file);
  return true;
}

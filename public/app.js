import { downloadList } from './list-image.js';
import { printRecipes } from './recipes-print.js';
import { approxUnits, normalizeName } from './units.js';

const DAYS = { lunes: 'Lunes', martes: 'Martes', miercoles: 'Miércoles', jueves: 'Jueves', viernes: 'Viernes', sabado: 'Sábado', domingo: 'Domingo' };
const MEALS = { comida: 'Comida', cena: 'Cena' };
const MAX_PEOPLE = 10;
const PLACES = { casa: 'En casa', tupper: 'Tupper', fuera: 'No incluir' };
const GOALS = { mantenimiento: 'Mantenimiento', deficit: 'Déficit', volumen: 'Volumen' };
const ACTIVITY = { sedentaria: 'Sedentaria', ligera: 'Ligera (1-3 días/semana)', moderada: 'Moderada (3-5 días/semana)', alta: 'Alta (6-7 días/semana)' };
const SEXES = { hombre: 'Hombre', mujer: 'Mujer' };
const UNITS = { g: 'g', ml: 'ml', ud: 'ud' };
const FIELD_NAMES = { weight: 'peso', height: 'altura', age: 'edad', sex: 'sexo', goal: 'objetivo', activity: 'actividad' };

const main = document.querySelector('#main');
const message = document.querySelector('#message');
let state = null;
let tab = 'menu';
let working = false;
// Datos de la pantalla que aún no se han guardado.
let draft = { request: '', author: null, stockReviewed: false, plan: null };

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const people = () => Object.keys(state.profiles ?? {});
/** Nombre actual o, si ya no está, el que tenía cuando se creó el menú. */
const nameOf = id => state.profiles?.[id]?.name ?? new Map(Object.entries(state.plan?.people ?? {})).get(id) ?? id;
// Claude usa p1, p2, etc.; en pantalla se muestran los nombres.
const named = value => String(value).replace(/\bp\d+\b/gi, id => nameOf(id.toLowerCase()));
/** Quién escribe la petición ("yo"): por defecto, la primera persona. */
const authorId = () => (people().includes(draft.author) ? draft.author : people()[0]);
const fmt = value => Number(value).toLocaleString('es-ES', { maximumFractionDigits: 2 });
const options = (values, selected) => Object.entries(values)
  .map(([v, label]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${label}</option>`).join('');
const favoriteOf = name => new Map(Object.entries(state.favorites)).get(normalizeName(name));
/** Unidades aproximadas de algo del menú o del stock. */
const unitsOf = entry => approxUnits(entry, { favorite: favoriteOf(entry.name) });
/** Cantidad con sus unidades aproximadas, si tienen sentido. */
const withUnits = (quantity, unit, approx) => `${fmt(quantity)} ${unit}${approx ? ` (${approx})` : ''}`;
const slotLabel = id => {
  const [day, meal] = id.split('-');
  return `${DAYS[day]} · ${MEALS[meal]}`;
};

function say(textValue = '', isError = false) {
  message.textContent = textValue;
  message.hidden = !textValue;
  message.classList.toggle('error', isError);
}

async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('No hay conexión con la app. Comprueba que siga abierta la ventana de inicio.');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

/** Para tareas de minutos: se ejecutan en segundo plano y se muestra cómo van. */
async function apiLong(url, body) {
  const { job: id } = await api('POST', url, { ...body, background: true });
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const job = await api('POST', '/api/job', { id });
    if (job.error) throw new Error(job.error);
    if (job.done) return job.data;
    if (job.progress && job.progress !== message.textContent) say(job.progress);
  }
}

// Los cambios de las casillas se guardan en orden y sin redibujar la pantalla.
let saves = Promise.resolve();

function saveInOrder(url, body) {
  const snapshot = structuredClone(body);
  saves = saves.then(() => api('PUT', url, snapshot));
  saves.catch(() => { if (!working) run(async () => {}); });
}

/** Espera a que se guarde todo. Si algo falla, recupera los datos del servidor y avisa. */
async function flushSaves() {
  try {
    await saves;
  } catch (e) {
    saves = Promise.resolve();
    state = await api('GET', '/api/state');
    render();
    throw new Error(`No se ha guardado el último cambio: ${e.message}`);
  }
}

/** Ejecuta una acción, bloquea los controles mientras tanto y muestra los errores. */
async function run(task, waiting = '') {
  if (working) return false;
  working = true;
  main.inert = true;
  say(waiting);
  let error = null;
  try {
    await flushSaves();
    await task();
  } catch (e) {
    error = e;
  }
  working = false;
  main.inert = false;
  if (error) say(error.message, true);
  else if (waiting) say();
  return !error;
}

// ---------- Menú ----------

function renderMenu() {
  const d = draft.plan;
  main.innerHTML = `
    <section class="card">
      <h2>¿Qué menú necesitáis?</h2>
      ${state.profiles ? '' : '<p class="warn">Antes de preparar el calendario, rellena vuestros datos en <strong>Nosotros</strong>.</p>'}
      <textarea id="request" rows="4" maxlength="4000" aria-label="Petición de menú" placeholder="Ej.: 5 comidas y 5 cenas para todos. Martes y jueves no como en casa. Cenas de menos de 30 minutos.">${esc(draft.request)}</textarea>
      ${people().length > 1 ? `<label class="author">¿Quién escribe? («yo» en la petición y en los cambios)
        <select id="author">${options(Object.fromEntries(people().map(id => [id, esc(nameOf(id))])), authorId())}</select></label>` : ''}
      <div class="row"><button class="primary" data-action="interpret" ${state.profiles ? '' : 'disabled'}>Preparar calendario</button>
        <span class="muted">Podrás revisarlo antes de crear los menús.</span></div>
    </section>
    ${d ? renderDraft(d) : ''}
    ${state.plan ? renderProposals(state.plan) : ''}
    ${renderNewWeek()}`;
}

const renderNewWeek = () => (state.plan || state.basket ? `
    <section class="card no-print">
      <h2>¿Semana terminada?</h2>
      <p class="muted">Borra el menú y la cesta y guarda antes una copia. No cambia las personas, el stock, los productos preferidos ni los ajustes de Mercadona, y no toca el carro.</p>
      <div class="row"><button data-action="new-week">Empezar otra semana</button></div>
    </section>` : '');

function renderDraft(d) {
  const cell = (id, p) => {
    const slot = d.slots.find(s => s.id === id);
    return `<select data-slot="${id}" data-person="${p}" aria-label="${slotLabel(id)}, ${esc(nameOf(p))}">${options(PLACES, slot[p])}</select>`;
  };
  const updates = d.profileUpdates.flatMap(u => Object.keys(FIELD_NAMES).filter(k => u[k] !== null)
    .map(k => `${esc(nameOf(u.person))}: ${FIELD_NAMES[k]} → ${esc({ ...GOALS, ...ACTIVITY, ...SEXES }[u[k]] ?? u[k])}`));
  return `
    <section class="card">
      <h2>Revisa el calendario</h2>
      ${d.questions.length ? `<div class="warn"><strong>Comprueba esto en el calendario:</strong><ul>${d.questions.map(q => `<li>${esc(named(q))}</li>`).join('')}</ul></div>` : ''}
      <div class="scroll"><table>
        <thead><tr><th>Día</th>${Object.values(MEALS).flatMap(m => people().map(p => `<th>${m} · ${esc(nameOf(p))}</th>`)).join('')}</tr></thead>
        <tbody>${Object.entries(DAYS).map(([day, label]) => `<tr><th scope="row">${label}</th>${
          Object.keys(MEALS).flatMap(m => people().map(p => `<td>${cell(`${day}-${m}`, p)}</td>`)).join('')}</tr>`).join('')}
        </tbody>
      </table></div>
      <p class="muted">Quienes coman en casa o de tupper tendrán el mismo plato, con una ración para cada persona.</p>
      <h3>Preferencias</h3>
      <textarea id="notes" rows="2" maxlength="4000" aria-label="Preferencias">${esc(d.notes)}</textarea>
      ${updates.length && state.profiles ? `<label class="check"><input type="checkbox" id="applyUpdates" ${d.applyUpdates ? 'checked' : ''}> <span>Actualizar vuestros datos: ${updates.join(' · ')}</span></label>` : ''}
      <label class="check"><input type="checkbox" id="stockReviewed" ${draft.stockReviewed ? 'checked' : ''}> He revisado y actualizado el stock</label>
      <div class="row"><button class="primary" data-action="menus">Crear 2 propuestas</button>
        <button data-tab="stock">Ir al stock</button></div>
    </section>`;
}

function renderProposals(plan) {
  const approved = plan.approved !== null;
  const shown = plan.proposals.map((p, i) => [p, i]).filter(([, i]) => !approved || i === plan.approved);
  return `
    <h2>${approved ? 'Menú aprobado' : 'Propuestas'}</h2>
    <p class="muted">Las calorías y proteínas son estimaciones. Si hay alergias, comprueba siempre los ingredientes y las etiquetas.</p>
    <div class="columns">${shown.map(([p, i]) => `
      <article class="card">
        <h2>${esc(p.name)}</h2>
        <p>${esc(named(p.summary))}</p>
        ${p.meals.map(renderMeal).join('')}
        ${approved ? `<div class="row"><button class="primary" data-tab="cesta">Ver cesta</button>
            <button data-action="export-recipes" data-index="${i}">Exportar recetas</button></div>` : `
          <h3>¿Quieres cambiar algo?</h3>
          <textarea id="refine-${i}" rows="2" maxlength="4000" aria-label="Cambios para ${esc(p.name)}" placeholder="Ej.: cambia la cena del martes por algo con pescado"></textarea>
          <div class="row"><button data-action="refine" data-index="${i}">Pedir cambios</button>
            <button class="primary" data-action="approve" data-index="${i}">Aprobar y crear cesta</button>
            <button data-action="export-recipes" data-index="${i}">Exportar recetas</button></div>`}
      </article>`).join('')}</div>`;
}

const renderMeal = m => `
  <details>
    <summary><span class="muted">${slotLabel(m.slot)} · ${fmt(m.minutes)} min</span><br><strong>${esc(m.dish)}</strong></summary>
    <ul>${m.portions.map(p => `<li><strong>${esc(nameOf(p.person))}:</strong> ${esc(named(p.description))} <span class="muted">(~${fmt(p.kcal)} kcal, ${fmt(p.protein)} g de proteína)</span></li>`).join('')}</ul>
    <p><strong>Ingredientes:</strong> ${m.ingredients.map(i => `${esc(i.name)}: ${esc(withUnits(i.quantity, i.unit, unitsOf(i)))}`).join('; ')}</p>
    <ol>${m.steps.map(s => `<li>${esc(named(s))}</li>`).join('')}</ol>
  </details>`;

// ---------- Cesta ----------

const itemsOf = source => state.basket.items.filter(i => i.source === source && (i.toBuy > 0 || i.done));
const optionOf = item => item.options?.[item.choice];
const boughtUnits = item => approxUnits({ ...item, quantity: item.bought }, { option: optionOf(item), favorite: favoriteOf(item.name) });
/** Lo que hay que comprar, en piezas enteras. */
const neededUnits = item => approxUnits({ ...item, quantity: item.toBuy }, { buying: true, option: optionOf(item), favorite: favoriteOf(item.name) });
const toSearch = () => itemsOf('super').filter(i => !i.done && !i.options);
const toAdd = () => itemsOf('super').filter(i => !i.done && !i.cart?.ok && optionOf(i) && i.packs > 0);

/** Precio aproximado según la ficha: usa el último importe, que es el actual. */
function total() {
  const sum = itemsOf('super').filter(i => optionOf(i) && (!i.done || i.cart?.ok)).reduce((acc, i) => {
    const price = optionOf(i).label.match(/\d+,\d{2}(?=\s*€)/g)?.at(-1) ?? '0';
    return acc + Number(price.replace(',', '.')) * i.packs;
  }, 0);
  return `Total aproximado: ${sum.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}`;
}

function renderBasket() {
  if (!state.basket) {
    main.innerHTML = '<section class="card"><h2>Aún no hay cesta</h2><p>Aprueba un menú y aparecerá aquí.</p></section>';
    return;
  }
  const covered = state.basket.items.filter(i => i.toBuy === 0 && !i.done);
  main.innerHTML = `
    ${renderList('super', 'Mercadona', 'Busca los productos, revísalos y envíalos todos al carro. Empieza con el carro de Mercadona vacío. La app no tramita ni paga el pedido: eso lo haces tú.')}
    ${renderList('fruteria', 'Frutería', 'Esta lista no pasa por Mercadona. Marca lo que compres y corrige las cantidades.')}
    ${covered.length ? `<section class="card no-print"><h2>Ya lo tienes en stock</h2><p>${covered.map(i => `${esc(i.name)}: ${esc(withUnits(i.needed, i.unit, unitsOf({ ...i, quantity: i.needed })))}`).join('; ')}</p></section>` : ''}
    ${renderNewWeek()}`;
}

const renderConsent = () => `
  <div class="warn no-print">
    <p><strong>Antes de empezar:</strong> la app usa una extensión de Chrome que lee los resultados de Mercadona y añade productos con tu cuenta. Sus <a href="https://tienda.mercadona.es/legal/terms/es/" target="_blank" rel="noreferrer">términos</a> no permiten «extraer ningún tipo de información de la Plataforma mediante alguna técnica de programación», así que <strong>podrían bloquear la cuenta que uses</strong>.</p>
    <p>Entras en Mercadona como siempre. La app no ve ni guarda tu contraseña.</p>
    <label class="check"><input type="checkbox" id="accept"> Lo entiendo y acepto el riesgo</label>
    <div class="row"><button class="primary" data-action="accept">Continuar</button></div>
  </div>`;

// Edge y Opera también incluyen "Chrome" en su identificación.
const inChrome = /Chrome\//.test(navigator.userAgent) && !/Edg\/|OPR\//.test(navigator.userAgent);

const renderOtherBrowser = () => `
  <div class="warn no-print">
    <p><strong>Para llenar el carro, abre la app en Chrome.</strong> Ahora estás en otro navegador, y la extensión de Chrome no funciona aquí.</p>
    <p>Tus menús, tu cesta y tu stock también están allí.</p>
    <div class="row"><button class="primary" data-action="open-chrome">Abrir en Chrome</button></div>
  </div>`;

const renderInstall = () => `
  <div class="warn no-print">
    <p><strong>Instala la extensión (solo una vez):</strong></p>
    <ol>
      <li>Abre esta página en tu Chrome de siempre, donde usas Mercadona.</li>
      <li>En otra pestaña, escribe <code>chrome://extensions</code> en la barra de direcciones y pulsa Intro.</li>
      <li>Activa <strong>Modo de desarrollador</strong>, arriba a la derecha.</li>
      <li>Pulsa <strong>Cargar descomprimida</strong> (o «Cargar extensión sin empaquetar») y elige esta carpeta:<br>
        <code>${esc(state.extensionDir)}</code> <button data-action="copy-dir">Copiar ruta</button></li>
      <li>Vuelve aquí y recarga la página.</li>
    </ol>
    <p>Solo tiene acceso a la tienda de Mercadona y a esta app. No accede a Google.</p>
  </div>`;

function renderShopBar() {
  if (!state.mercadonaAccepted) return renderConsent();
  // La propia extensión deja esta marca en la página.
  if (!document.documentElement.dataset.compraExtension) return inChrome ? renderInstall() : renderOtherBrowser();
  const search = toSearch().length;
  const add = toAdd().length;
  const searched = itemsOf('super').some(i => i.options);
  return `
    <p id="pending" class="warn no-print" ${add ? '' : 'hidden'}><strong>Quedan productos por enviar al carro.</strong> Buscar no añade nada: revisa la lista y pulsa <strong>Enviar al carro</strong>. Se añadirán todos seguidos.</p>
    <label class="postcode no-print">Código postal de entrega
      <input id="postcode" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required value="${esc(state.postcode)}"></label>
    <div class="row no-print">
      ${search ? `<button class="${searched ? '' : 'primary'}" data-action="search-all">1. Buscar ${search} producto${search === 1 ? '' : 's'} en Mercadona</button>` : ''}
      ${searched ? `<button class="primary" data-action="fill" ${add ? '' : 'disabled'}>${add ? `2. Enviar al carro (${add})` : 'Nada pendiente de enviar'}</button> <strong id="total">${total()}</strong>` : ''}
    </div>`;
}

function renderChoice(item, off) {
  const status = item.cart ? `<br><span class="${item.cart.ok ? 'muted' : 'warn'}">${esc(item.cart.message)}</span>` : '';
  if (!item.options) return `<span class="muted">Sin buscar</span>${status}`;
  if (!item.options.length) return '<span class="warn">No hay ninguno adecuado</span>';
  return `<select class="choice" data-field="choice" aria-label="Producto de Mercadona para ${esc(item.name)}" ${off}>
    ${item.options.map((o, i) => `<option value="${i}" ${i === item.choice ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
    <option value="-1" ${optionOf(item) ? '' : 'selected'}>No añadir</option></select>
    <div class="picked">${esc(optionOf(item)?.label)}</div>${status}`;
}

function renderList(source, title, help) {
  const items = itemsOf(source);
  const locked = state.basket.confirmed[source];
  const isSuper = source === 'super';
  const off = locked ? 'disabled' : '';
  const toolbar = isSuper
    ? (locked ? '' : renderShopBar())
    : '<div class="row no-print"><button data-action="copy">Copiar lista</button> <button data-action="export-list">Exportar lista</button></div>';
  return `
    <section class="card ${isSuper ? 'no-print' : ''}">
      <h2>${title}</h2>
      <p class="muted no-print">${help}</p>
      ${toolbar}
      ${items.length ? `<div class="scroll"><table>
        <thead><tr><th class="no-print">Hecho</th><th>Producto</th><th>Necesitas</th>${isSuper ? '<th>En Mercadona</th><th>Paquetes</th>' : ''}<th class="no-print">Comprado</th><th class="no-print"></th></tr></thead>
        <tbody>${items.map(i => `
          <tr class="${i.done ? 'done' : ''}" data-id="${esc(i.id)}">
            <td class="no-print"><input type="checkbox" data-field="done" aria-label="Comprado: ${esc(i.name)}" ${i.done ? 'checked' : ''} ${off}></td>
            <td><span class="name">${esc(i.name)}</span>${i.note ? `<br><span class="muted">${esc(i.note)}</span>` : ''}</td>
            <td>${fmt(i.toBuy)} ${i.unit} <span class="muted" data-units="needed">${esc(neededUnits(i))}</span></td>
            ${isSuper ? `<td>${renderChoice(i, off)}</td>
            <td>${i.options?.length ? `<input class="packs" type="number" min="0" max="50" step="1" data-field="packs" value="${i.packs}" aria-label="Paquetes de ${esc(i.name)}" ${off}>` : ''}</td>` : ''}
            <td class="no-print"><div class="row"><input type="number" min="0" step="any" data-field="bought" value="${i.bought}" aria-label="Cantidad comprada de ${esc(i.name)}" ${off}> ${i.unit}</div><div class="muted" data-units="bought">${esc(boughtUnits(i))}</div></td>
            <td class="no-print"><div class="row">
              ${locked ? '' : `${isSuper && state.mercadonaAccepted && document.documentElement.dataset.compraExtension && !i.done ? '<button data-action="search-one">Buscar otro</button>' : ''}
                <button data-action="move">A ${isSuper ? 'frutería' : 'Mercadona'}</button>
                <button data-action="remove" aria-label="Quitar ${esc(i.name)}">Quitar</button>`}
            </div></td>
          </tr>`).join('')}</tbody></table></div>` : '<p>No hay nada que comprar en esta lista.</p>'}
      ${locked ? '<p class="warn">Compra confirmada y sumada al stock.</p>' : `
        <form class="row no-print" data-form="add-item" data-source="${source}">
          <input name="name" required maxlength="120" placeholder="Añadir otro producto" aria-label="Producto">
          <input name="quantity" type="number" min="0.01" step="any" required placeholder="Cantidad" aria-label="Cantidad">
          <select name="unit" aria-label="Unidad">${options(UNITS, 'ud')}</select>
          <button>Añadir</button>
        </form>
        <div class="row no-print"><button class="primary" data-action="confirm" data-source="${source}" ${items.some(i => i.done) ? '' : 'disabled'}>Compra realizada: sumar al stock</button>
          <span class="muted">Púlsalo ${isSuper ? 'después de pagar. Desmarca lo que hayas quitado del carro' : 'cuando hayas hecho la compra'}. Solo se suma lo marcado.</span></div>`}
    </section>`;
}

/** Actualiza las unidades aproximadas de una fila sin redibujarla. */
function refreshUnits(row, entry) {
  const texts = { needed: neededUnits, bought: boughtUnits, stock: unitsOf };
  for (const el of row.querySelectorAll('[data-units]')) el.textContent = texts[el.dataset.units](entry);
}

/** Al cambiar producto o paquetes, recalcula lo comprado. Coincide con lo que guarda el servidor. */
function updateChoice(item, row, field, value) {
  item[field] = value;
  const option = optionOf(item);
  if (field === 'choice') item.packs = option ? Math.min(50, Math.max(1, Math.ceil(Math.round(item.toBuy / option.amount * 100) / 100))) : 0;
  if (option) item.bought = Math.round(item.packs * option.amount * 100) / 100;
  item.cart = null;
  item.done = false;
  // No se redibuja todo: un clic en otro botón podría perderse.
  row.querySelector('.picked').textContent = option?.label ?? '';
  row.querySelector('.picked ~ span')?.remove(); // El aviso era de la elección anterior.
  row.classList.remove('done');
  row.querySelector('[data-field="done"]').checked = false;
  row.querySelector('[data-field="packs"]').value = item.packs;
  row.querySelector('[data-field="bought"]').value = item.bought;
  document.querySelector('#total').textContent = total();
  const button = document.querySelector('[data-action="fill"]');
  const count = toAdd().length;
  button.disabled = !count;
  document.querySelector('#pending').hidden = !count;
  button.textContent = count ? `2. Enviar al carro (${count})` : 'Nada pendiente de enviar';
}

/** Tras usar la tienda, recupera lo guardado aunque se haya parado a medias. */
async function useShop(path, body, waiting) {
  let result = null;
  const ok = await run(async () => {
    try {
      result = await apiLong(path, { id: state.basket.id, ...body });
      state = result;
    } catch (e) {
      state = await api('GET', '/api/state');
      throw e;
    } finally {
      render();
    }
  }, waiting);
  // Mercadona se queda delante. Tras buscar o si algo falla, la app vuelve para que se vea qué hacer.
  if (!ok || path === '/api/shop/search') document.dispatchEvent(new Event('compra:focus'));
  return ok ? result : null;
}

async function saveItems(items) {
  const ok = await run(async () => {
    state = await api('PUT', '/api/basket', { id: state.basket.id, items });
  });
  render();
  return ok;
}

// ---------- Stock ----------

function renderStock() {
  const items = [...state.stock].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  main.innerHTML = `
    <section class="card">
      <h2>Stock</h2>
      <p class="muted">Actualiza las cantidades antes de pedir otro menú. Los cambios se guardan al salir de cada casilla.</p>
      <form class="row" data-form="add-stock">
        <input name="name" required maxlength="120" placeholder="Producto" aria-label="Producto">
        <input name="quantity" type="number" min="0.01" step="any" required placeholder="Cantidad" aria-label="Cantidad">
        <select name="unit" aria-label="Unidad">${options(UNITS, 'g')}</select>
        <button class="primary">Añadir</button>
      </form>
      ${items.length ? `<div class="scroll"><table>
        <thead><tr><th>Producto</th><th>Cantidad</th><th>Unidad</th><th></th></tr></thead>
        <tbody>${items.map(s => `
          <tr data-stock="${esc(s.id)}">
            <td><input data-field="name" maxlength="120" value="${esc(s.name)}" aria-label="Nombre"></td>
            <td><input type="number" min="0" step="any" data-field="quantity" value="${s.quantity}" aria-label="Cantidad de ${esc(s.name)}"><div class="muted" data-units="stock">${esc(unitsOf(s))}</div></td>
            <td><select data-field="unit" aria-label="Unidad de ${esc(s.name)}">${options(UNITS, s.unit)}</select></td>
            <td><button data-action="remove-stock" aria-label="Quitar ${esc(s.name)}">Quitar</button></td>
          </tr>`).join('')}</tbody></table></div>` : '<p>El stock está vacío.</p>'}
      <div class="row"><button data-tab="menu">Volver al menú</button></div>
    </section>`;
}

async function saveStock(stock) {
  const ok = await run(async () => {
    state = await api('PUT', '/api/stock', stock);
  });
  render();
  return ok;
}

// ---------- Nosotros ----------

/** Tarjeta de una persona. Si es nueva, `id` está vacío hasta que se guarda. */
function renderPerson(id = '') {
  const p = state.profiles?.[id] ?? {};
  const t = state.targets?.[id];
  const num = (key, label, min, max, step) => `<label>${label}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}" value="${esc(p[key])}" required></label>`;
  const sel = (key, label, values) => `<label>${label}<select name="${key}" required><option value="">Elige…</option>${options(values, p[key])}</select></label>`;
  return `
    <fieldset class="card" data-profile="${esc(id)}">
      <div class="person">
        <label>Nombre<input name="name" class="person-name" required maxlength="40" autocomplete="off" placeholder="Nombre" value="${esc(p.name)}"></label>
        <button type="button" data-action="remove-person">Quitar</button>
      </div>
      <div class="fields">
        ${num('age', 'Edad', 1, 110, 1)}${num('height', 'Altura (cm)', 80, 250, 1)}${num('weight', 'Peso (kg)', 20, 350, 0.1)}
        ${sel('sex', 'Sexo', SEXES)}${sel('activity', 'Actividad física', ACTIVITY)}${sel('goal', 'Objetivo', GOALS)}
      </div>
      <label class="notes">Alergias e intolerancias<textarea name="allergies" rows="2" maxlength="500">${esc(p.allergies)}</textarea></label>
      <label class="notes">No le gusta<textarea name="dislikes" rows="2" maxlength="500">${esc(p.dislikes)}</textarea></label>
      <label class="check"><input type="checkbox" name="medical" ${p.medical ? 'checked' : ''}> <span>Embarazo, lactancia, trastorno alimentario o enfermedad que afecte a la dieta</span></label>
      ${t?.kcal ? `<p><strong>~${fmt(t.kcal)} kcal/día</strong> · comida ~${fmt(t.meals.comida.kcal)} · cena ~${fmt(t.meals.cena.kcal)} · el resto, para desayuno y snacks</p>` : ''}
      ${t?.warning ? `<p class="warn">${esc(t.warning)}</p>` : ''}
    </fieldset>`;
}

function renderProfiles() {
  main.innerHTML = `
    <form data-form="profiles">
      <p class="muted">Puedes cambiar los nombres y añadir o quitar personas. Los cambios se aplican al pulsar <strong>Guardar</strong>.</p>
      <div class="columns" id="people">${people().length ? people().map(renderPerson).join('') : renderPerson()}</div>
      <div class="row actions"><button type="button" data-action="add-person">+ Añadir persona</button>
        <button class="primary">Guardar</button></div>
      <p class="muted">Las calorías son una estimación y no sustituyen el consejo de un profesional. Estos datos se guardan en este PC. Para crear los menús, Claude recibe los nombres, las calorías y proteínas por comida, las alergias y los gustos, además del stock y lo que escribas en tu petición.</p>
    </form>`;
  updatePeopleButtons();
}

/** Siempre tiene que quedar una persona y hay un máximo. */
function updatePeopleButtons() {
  const cards = main.querySelectorAll('[data-profile]');
  for (const card of cards) card.querySelector('[data-action="remove-person"]').disabled = cards.length === 1;
  main.querySelector('[data-action="add-person"]').disabled = cards.length >= MAX_PEOPLE;
}

// ---------- Acciones ----------

const actions = {
  interpret: () => run(async () => {
    const author = authorId();
    const plan = await apiLong('/api/interpret', { request: draft.request, author });
    draft.plan = { ...plan, notes: named(plan.notes), request: draft.request, author, applyUpdates: true };
    draft.stockReviewed = false;
    render();
  }, 'Claude está preparando el calendario…'),

  menus: async () => {
    const d = draft.plan;
    if (!draft.stockReviewed) return say('Revisa el stock y marca la casilla antes de continuar.', true);
    if (d.request !== draft.request || d.author !== authorId()) return say('Has cambiado la petición o quién escribe. Pulsa "Preparar calendario" otra vez.', true);
    await run(async () => {
      if (d.applyUpdates && state.profiles && d.profileUpdates.length) {
        const profiles = structuredClone(state.profiles);
        for (const { person, ...fields } of d.profileUpdates) {
          for (const [key, value] of Object.entries(fields)) if (value !== null) profiles[person][key] = value;
        }
        state = await api('PUT', '/api/profiles', Object.entries(profiles).map(([id, p]) => ({ ...p, id })));
      }
      state = await apiLong('/api/menus', {
        request: d.request, author: d.author, notes: d.notes, slots: d.slots, stockReviewed: true,
      });
      draft = { request: '', author: d.author, stockReviewed: false, plan: null };
      render();
    }, 'Claude está creando las dos propuestas. Puede tardar unos minutos…');
  },

  refine: el => {
    const index = Number(el.dataset.index);
    const instruction = document.querySelector(`#refine-${index}`).value;
    return run(async () => {
      state = await apiLong('/api/refine', { index, instruction, author: authorId() });
      render();
    }, 'Claude está cambiando el menú…');
  },

  approve: async el => {
    const { basket } = state;
    const pending = basket?.items.some(i => !basket.confirmed[i.source] && (i.toBuy > 0 || i.done));
    if (pending && !confirm('Tienes una cesta con compras sin confirmar. ¿Quieres reemplazarla?')) return;
    await run(async () => {
      state = await api('POST', '/api/approve', { index: Number(el.dataset.index), replace: Boolean(pending) });
      go('cesta');
    });
  },

  accept: () => run(async () => {
    state = await api('POST', '/api/shop/accept', { accepted: document.querySelector('#accept').checked });
    render();
  }),

  'open-chrome': async () => {
    const ok = await run(() => api('POST', '/api/open-chrome', {}));
    if (ok) say('La app se ha abierto en Chrome. Sigue allí y cierra esta pestaña.');
  },

  'copy-dir': async () => {
    try {
      await navigator.clipboard.writeText(state.extensionDir);
      say('Ruta copiada. Pégala en la ventana para elegir la carpeta.');
    } catch {
      say('No se ha podido copiar. Selecciona la ruta y cópiala a mano.', true);
    }
  },

  'search-all': async () => {
    const ids = toSearch().map(i => i.id);
    const ok = await useShop('/api/shop/search', { ids }, 'Abriendo Mercadona…');
    if (ok) say('Búsqueda terminada. Aún no se ha enviado nada: revisa los productos, los paquetes y, si hay alergias, las etiquetas. Después, pulsa "Enviar al carro".');
  },

  'search-one': async (_el, item) => {
    const query = prompt(`¿Qué busco en Mercadona para "${item.name}"?`, item.query ?? item.name)?.trim();
    if (query) await useShop('/api/shop/search', { ids: [item.id], query }, 'Buscando en Mercadona…');
  },

  fill: async () => {
    const result = await useShop('/api/shop/fill', {}, 'Abriendo Mercadona…');
    if (!result) return;
    const { added, failed, cartOpen } = result.fill;
    say(`${added} en el carro${failed ? ` y ${failed} sin añadir: mira el aviso de cada producto` : ''}. ${cartOpen ? 'Revisa el carro y paga en la pestaña de Mercadona.' : 'Abre el carro en la pestaña de Mercadona para revisarlo.'}`, failed > 0);
  },

  move: (_el, item) => {
    const source = item.source === 'super' ? 'fruteria' : 'super';
    if (state.basket.confirmed[source]) return say('La otra lista ya está confirmada.', true);
    return saveItems(state.basket.items.map(i => (i.id === item.id ? { ...i, source, done: false } : i)));
  },
  remove: (_el, item) => saveItems(state.basket.items.filter(i => i.id !== item.id)),

  confirm: async el => {
    const { source } = el.dataset;
    const items = itemsOf(source);
    const missing = items.filter(i => !i.done).length;
    const warning = missing ? ` Hay ${missing} sin marcar y no se sumarán.` : '';
    if (!confirm(`¿Has hecho ya esta compra? Se sumará al stock y no podrás cambiar la lista.${warning}`)) return;
    const ok = await run(async () => {
      state = await api('POST', '/api/confirm', { id: state.basket.id, source });
      render();
    });
    if (ok) say('Compra sumada al stock.');
  },

  copy: async () => {
    const list = itemsOf('fruteria').filter(i => !i.done).map(i => `- ${i.name}: ${withUnits(i.toBuy, i.unit, neededUnits(i))}`).join('\n');
    if (!list) return say('No queda nada pendiente en la lista.');
    try {
      await navigator.clipboard.writeText(`Frutería\n${list}`);
      say('Lista copiada.');
    } catch {
      say('No se ha podido copiar. Puedes exportar la lista.', true);
    }
  },
  'export-list': async () => {
    const items = itemsOf('fruteria').filter(i => !i.done)
      .map(i => ({ name: i.name, amount: withUnits(i.toBuy, i.unit, neededUnits(i)) }));
    if (!items.length) return say('No queda nada pendiente en la lista.');
    const ok = await run(() => downloadList(items), 'Creando la imagen…');
    if (ok) say('Lista exportada como imagen. Búscala en las descargas del navegador.');
  },
  'export-recipes': async el => {
    const proposal = state.plan.proposals[Number(el.dataset.index)];
    const recipes = proposal.meals.map(m => ({
      title: m.dish,
      meta: `${slotLabel(m.slot)} · ${fmt(m.minutes)} min`,
      portions: m.portions.map(p => `${nameOf(p.person)}: ${named(p.description)} (~${fmt(p.kcal)} kcal, ${fmt(p.protein)} g de proteína)`),
      ingredients: m.ingredients.map(i => `${i.name}: ${withUnits(i.quantity, i.unit, unitsOf(i))}`),
      steps: m.steps.map(named),
    }));
    if (!recipes.length) return say('Este menú no tiene recetas.');
    const ok = await run(() => printRecipes(proposal.name, recipes));
    if (ok) say('Para guardarlas, elige «Guardar como PDF» en el destino de impresión.');
  },

  'new-week': async () => {
    const { basket } = state;
    const unsaved = basket?.items.some(i => !basket.confirmed[i.source] && i.done);
    const warning = unsaved ? ' OJO: hay productos marcados como comprados que aún no has sumado al stock. Si sigues, no se sumarán.' : '';
    if (!confirm(`¿Empezar otra semana? Se borrarán el menú y la cesta, también lo que quede por comprar. Antes se guardará una copia.${warning}`)) return;
    let backup = '';
    const ok = await run(async () => {
      ({ backup, ...state } = await api('POST', '/api/new-week', { confirmed: true }));
      draft = { request: '', author: draft.author, stockReviewed: false, plan: null };
      go('menu');
    });
    if (ok) say(`Listo para otra semana. Copia guardada en ${state.dataDir}\\copias\\${backup}`);
  },

  // Se añade o quita solo esa tarjeta para no perder lo que se esté escribiendo en las demás.
  'add-person': () => {
    main.querySelector('#people').insertAdjacentHTML('beforeend', renderPerson());
    updatePeopleButtons();
    main.querySelector('[data-profile]:last-child [name="name"]').focus();
  },

  'remove-person': el => {
    const card = el.closest('[data-profile]');
    const id = card.dataset.profile;
    if (id && !confirm(`¿Quitar a ${nameOf(id)}? Al guardar se borrarán sus datos y sus alergias dejarán de tenerse en cuenta, también al buscar productos para la cesta actual. Los menús ya creados no cambian.`)) return;
    card.remove();
    updatePeopleButtons();
    if (id) say('Pulsa Guardar para aplicar el cambio.');
  },

  'remove-stock': el => {
    const { stock: id } = el.closest('tr').dataset;
    return saveStock(state.stock.filter(s => s.id !== id));
  },
};

const forms = {
  'add-item': async (form, data) => {
    const { source } = form.dataset;
    const quantity = Number(data.get('quantity'));
    const item = { name: data.get('name'), unit: data.get('unit'), source, needed: quantity, toBuy: quantity, bought: quantity };
    await saveItems([...state.basket.items, item]);
    main.querySelector(`[data-source="${source}"] [name="name"]`)?.focus();
  },
  'add-stock': async (_form, data) => {
    await saveStock([...state.stock, { name: data.get('name'), quantity: Number(data.get('quantity')), unit: data.get('unit') }]);
    main.querySelector('[name="name"]')?.focus();
  },
  profiles: async form => {
    const list = [...form.querySelectorAll('[data-profile]')].map(card => ({
      id: card.dataset.profile || null,
      ...Object.fromEntries([...card.querySelectorAll('[name]')].map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value])),
    }));
    const before = people().join();
    const ok = await run(async () => {
      state = await api('PUT', '/api/profiles', list);
      // El calendario sin terminar ya no tiene a las mismas personas.
      if (people().join() !== before) draft.plan = null;
      render();
    });
    if (ok) say(people().join() === before ? 'Datos guardados.' : 'Datos guardados. Para el próximo menú, prepara un calendario nuevo.');
  },
};

const views = { menu: renderMenu, cesta: renderBasket, stock: renderStock, nosotros: renderProfiles };

function render() {
  for (const b of document.querySelectorAll('nav [data-tab]')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  views[tab]();
}

function go(next) {
  tab = next;
  render();
  window.scrollTo(0, 0);
}

document.addEventListener('click', event => {
  const el = event.target.closest('button[data-tab], button[data-action]');
  if (!el || working) return;
  if (el.dataset.tab) {
    say();
    return go(el.dataset.tab);
  }
  const id = el.closest('tr')?.dataset.id;
  actions[el.dataset.action](el, id && state.basket.items.find(i => i.id === id));
});

main.addEventListener('submit', event => {
  event.preventDefault();
  if (!working) forms[event.target.dataset.form](event.target, new FormData(event.target));
});

main.addEventListener('input', ({ target: el }) => {
  if (el.id === 'request') draft.request = el.value;
  if (el.id === 'notes') draft.plan.notes = el.value;
});

main.addEventListener('change', ({ target: el }) => {
  if (el.id === 'author') draft.author = el.value;
  if (el.id === 'stockReviewed') draft.stockReviewed = el.checked;
  if (el.id === 'applyUpdates') draft.plan.applyUpdates = el.checked;
  if (el.dataset.slot) draft.plan.slots.find(s => s.id === el.dataset.slot)[el.dataset.person] = el.value;

  if (el.id === 'postcode') {
    if (!el.reportValidity()) return;
    state.postcode = el.value;
    saveInOrder('/api/postcode', { postcode: el.value });
  }

  const { field } = el.dataset;
  const { id, stock: stockId } = el.closest('tr')?.dataset ?? {};
  if (!field) return;
  const entry = id ? state.basket.items.find(i => i.id === id) : state.stock.find(s => s.id === stockId);
  if (el.type === 'checkbox') {
    entry[field] = el.checked;
  } else if (!el.value.trim() || !el.checkValidity()) {
    el.value = entry[field]; // Vacío no es 0: se recupera el valor anterior.
    return say('Ese valor no es válido. He dejado el anterior.', true);
  } else {
    const value = el.type === 'number' || field === 'choice' ? Number(el.value) : el.value.trim();
    if (field === 'choice' || field === 'packs') updateChoice(entry, el.closest('tr'), field, value);
    else entry[field] = value;
    refreshUnits(el.closest('tr'), entry);
  }
  if (id) saveInOrder('/api/basket', { id: state.basket.id, items: state.basket.items });
  else saveInOrder('/api/stock', state.stock);
  // Solo las casillas de "Hecho" cambian el resto de la pantalla.
  if (field === 'done') {
    render();
    main.querySelector(`tr[data-id="${id}"] [data-field="done"]`)?.focus({ preventScroll: true });
  }
});

const loaded = await run(async () => {
  state = await api('GET', '/api/state');
});
if (loaded) go(state.profiles ? 'menu' : 'nosotros');

// Maneja una única pestaña de Mercadona, con los controles visibles de la tienda.
// Solo busca, añade productos y abre el carro. No toca el acceso a la cuenta ni tramita pedidos.
const HOME = 'https://tienda.mercadona.es/';
const APP = 'http://127.0.0.1:3210';
const PAUSE_MS = 1500; // Ritmo tranquilo para no cargar la web.

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

class ShopError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Pestaña que abrió la extensión, o null. Nunca usa otras pestañas de la persona. */
async function currentTab() {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (tabId === undefined) return null;
  return chrome.tabs.get(tabId).catch(() => null);
}

async function requireTab() {
  const tab = await currentTab();
  if (!tab) throw new ShopError('closed');
  return tab;
}

/** Espera a que cargue una página nueva; ignora el final de la carga anterior. */
function waitForLoad(tabId) {
  let cleanup;
  const loaded = new Promise((resolve, reject) => {
    let started = false;
    const onUpdated = (id, change) => {
      if (id !== tabId) return;
      if (change.status === 'loading') started = true;
      if (change.status === 'complete' && started) resolve();
    };
    const onRemoved = id => {
      if (id === tabId) reject(new ShopError('closed'));
    };
    const timer = setTimeout(() => reject(new ShopError('web')), 45_000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    };
  });
  return loaded.finally(() => cleanup());
}

async function navigate(url) {
  const { id } = await requireTab();
  const loaded = waitForLoad(id);
  loaded.catch(() => {}); // Si falla la línea siguiente, este error ya no importa.
  await chrome.tabs.update(id, { url });
  await loaded;
}

async function focus(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function inPage(op, args = {}) {
  const tab = await requireTab();
  // Durante el acceso puede estar en otra web: ahí la extensión no tiene permiso ni hace nada.
  if (!tab.url?.startsWith(HOME)) throw new ShopError('elsewhere');
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: pageTask, args: [op, args],
  });
  if (!result) throw new ShopError('web');
  if (result.error) throw new ShopError(result.error);
  return result.data;
}

const searchUrl = query => `${HOME}search-results?query=${encodeURIComponent(query)}`;

const commands = {
  async open() {
    let tab = await currentTab();
    if (!tab) {
      const win = await chrome.windows.create({ url: HOME, focused: true });
      [tab] = win.tabs;
      await chrome.storage.session.set({ tabId: tab.id });
    } else if (!tab.url?.startsWith(HOME)) {
      await navigate(HOME);
    }
    await focus(tab);
    return true;
  },
  status: ({ postcode }) => inPage('status', { postcode }),
  async search({ query }) {
    await pause(PAUSE_MS);
    await navigate(searchUrl(query));
    return inPage('search', { query });
  },
  async ensure({ query, label, target, dismissLogin }) {
    await pause(PAUSE_MS);
    await navigate(searchUrl(query));
    return inPage('ensure', { query, label, target, dismissLogin });
  },
  async cart() {
    await navigate(HOME);
    await inPage('cart');
    await focus(await requireTab());
    return true;
  },
};

async function execute({ op, args }) {
  try {
    return { data: await commands[op](args ?? {}) };
  } catch (e) {
    if (e instanceof ShopError) return { error: e.code };
    console.error(e);
    return { error: await currentTab() ? 'web' : 'closed' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Solo acepta encargos de la página de la app.
  if (sender.id !== chrome.runtime.id || sender.origin !== APP) return false;
  if (message?.op === 'focus-app') {
    // Trae al frente la misma pestaña que lo pide, aunque haya varias de la app.
    focus(sender.tab).catch(e => console.error(e));
    return false;
  }
  if (!Object.hasOwn(commands, message?.op)) return false;
  execute(message).then(sendResponse);
  return true; // La respuesta llega más tarde.
});

/** Se ejecuta dentro de Mercadona, así que no puede usar nada de fuera de la función. */
async function pageTask(op, args) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const find = (id, root = document) => root.querySelector(`[data-testid="${id}"]`);
  const shown = id => [...document.querySelectorAll(`[data-testid="${id}"]`)].find(visible);
  const button = text => [...document.querySelectorAll('button')].find(b => visible(b) && b.innerText.trim() === text);
  const stop = code => { throw Object.assign(new Error(code), { code }); };
  const waitFor = async (check, ms = 10_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = check();
      if (value || Date.now() > deadline) return value;
      await sleep(200);
    }
  };
  const stopIfBlocked = () => {
    const text = `${document.title} ${document.body.innerText.slice(0, 2000)}`;
    if (/captcha|eres humano|es humano|no eres un robot|have been blocked|acceso denegado|access denied/i.test(text)) stop('blocked');
  };

  const results = async () => {
    if (new URLSearchParams(location.search).get('query') !== args.query) stop('web');
    await waitFor(() => find('product-cell'));
    const cells = [...document.querySelectorAll('[data-testid="product-cell"]')];
    if (!cells.length) stopIfBlocked();
    return cells;
  };
  const labelOf = cell => find('open-product-detail', cell)?.getAttribute('aria-label');

  const tasks = {
    /** Quita los avisos que tapan la tienda y mira si hay sesión. No abre ni rellena el acceso. */
    async status() {
      if (!(await waitFor(() => shown('account-dropdown')))) {
        stopIfBlocked();
        return { loggedIn: false };
      }
      await sleep(2000); // Da tiempo a que carguen los avisos y la sesión.
      button('Rechazar')?.click();
      const input = shown('postal-code-checker-input');
      if (input) {
        if (!args.postcode) stop('postcode-missing');
        // Así la tienda detecta el cambio igual que si se escribiera.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, args.postcode);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(500);
        shown('postal-code-checker-button')?.click();
        if (!(await waitFor(() => !shown('postal-code-checker-input')))) stop('postcode');
      }
      const name = shown('account-dropdown')?.innerText.trim() ?? '';
      return { loggedIn: name !== '' && !/identif[ií]cate/i.test(name) };
    },

    async search() {
      const labels = (await results()).slice(0, 12).map(labelOf).filter(Boolean);
      return [...new Set(labels)];
    },

    /** Deja al menos `target` unidades. Nunca quita productos. */
    async ensure() {
      // Se busca de nuevo en cada paso: la tienda puede volver a dibujar la tarjeta.
      await results();
      const cell = () => [...document.querySelectorAll('[data-testid="product-cell"]')].find(c => labelOf(c) === args.label) ?? stop('changed');
      const quantity = () => {
        const match = /^\s*(\d+)(?![.,]?\d)/.exec(find('product-feedback__quantity', cell())?.textContent ?? '');
        return match ? Number(match[1]) : stop('quantity');
      };
      const step = find('button-picker-increase', cell())?.getAttribute('aria-label') ?? '';
      if (!/^Añadir 1 (?!kilo|kg|gramo|litro)/i.test(step)) stop('unit');

      await sleep(1500); // Da tiempo a que cargue lo que ya hay en el carro.
      let current = quantity();
      while (current < args.target) {
        // Un clic por código atravesaría un aviso abierto: si lo hay, se detiene.
        if (shown('mask')) {
          if (args.dismissLogin) button('Ahora no')?.click();
          if (!(await waitFor(() => !shown('mask'), 3000))) stop('notice');
        }
        const add = find(current === 0 ? 'product-quantity-button' : 'button-picker-increase', cell());
        if (!add || add.disabled) stop('changed');
        add.click();
        current += 1;
        if (!(await waitFor(() => quantity() === current, 6000))) stop('quantity');
        await sleep(600);
      }
      await sleep(1200); // Da tiempo a que se guarde antes de cambiar de página.
      return current;
    },

    async cart() {
      const cartButton = await waitFor(() => shown('cart-button'));
      if (!cartButton) stop('web');
      await sleep(1000);
      cartButton.click();
      return true;
    },
  };

  try {
    return { data: await tasks[op]() };
  } catch (e) {
    return { error: e.code ?? 'web' };
  }
}

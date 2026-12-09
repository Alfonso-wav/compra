import { randomUUID } from 'node:crypto';
import { UserError } from './domain.js';

/** Error que obliga a parar del todo: bloqueo, captcha, pestaña cerrada o extensión desconectada. */
export const FATAL = 503;

const ERRORS = {
  blocked: ['Mercadona ha mostrado un bloqueo o un captcha. La app se ha detenido y no intentará saltárselo.', FATAL],
  closed: ['Se ha cerrado la pestaña de Mercadona. Vuelve a pulsar el botón.', FATAL],
  elsewhere: ['La pestaña de Mercadona está en otra página. Vuelve a pulsar el botón.', FATAL],
  disconnected: ['La extensión se ha desconectado. Recarga esta página y vuelve a intentarlo.', FATAL],
  notice: ['Hay un aviso abierto en Mercadona. Ciérralo y vuelve a pulsar el botón.', FATAL],
  'postcode-missing': ['Escribe tu código postal en la Cesta y vuelve a pulsar el botón.', 409],
  postcode: ['Mercadona no ha aceptado el código postal. Mira el mensaje en su pestaña.', 409],
  changed: ['Ya no aparece igual (puede haber cambiado el precio o estar agotado). Búscalo de nuevo.', 400],
  unit: ['No se vende por unidades. Añádelo a mano.', 400],
  quantity: ['Mercadona no ha confirmado la cantidad. Revísala en el carro.', 502],
  web: ['La web de Mercadona no ha respondido como esperaba. Mira su pestaña e inténtalo de nuevo.', 502],
};

const shopError = code => new UserError(...(Object.hasOwn(ERRORS, code) ? ERRORS[code] : ERRORS.web));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Comunica la app con la extensión de Chrome, que usa la tienda con la sesión normal de la persona.
 * La extensión recoge los encargos con `next` y responde con `result`. Solo hay los encargos de abajo:
 * ninguno tramita el pedido ni toca el acceso a la cuenta.
 */
export function createShop({
  requireLogin = true, loginWaitMs = 10 * 60_000, loginCheckMs = 2000,
  connectWaitMs = 4000, commandWaitMs = 150_000, pollMs = 20_000,
} = {}) {
  const queue = [];
  const running = new Map();
  const listeners = new Set();

  function deliver() {
    while (queue.length && listeners.size) {
      const [listener] = listeners;
      listener(queue.shift());
    }
  }

  function send(op, args = {}) {
    const command = { id: randomUUID(), op, args };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        running.delete(command.id);
        const index = queue.indexOf(command);
        if (index >= 0) queue.splice(index, 1); // Que no se ejecute más tarde, cuando ya nadie lo espera.
        reject(shopError('disconnected'));
      }, commandWaitMs);
      running.set(command.id, { resolve, reject, timer });
      queue.push(command);
      deliver();
    });
  }

  async function requireExtension() {
    const deadline = Date.now() + connectWaitMs;
    while (!listeners.size) {
      if (Date.now() > deadline) {
        throw new UserError('No encuentro la extensión. Comprueba que esté activada en Chrome y recarga esta página.', FATAL);
      }
      await pause(50);
    }
  }

  return {
    /** La extensión espera aquí un encargo. Si se corta la conexión, deja de contar como disponible. */
    next: signal => new Promise(resolve => {
      const finish = command => {
        clearTimeout(timer);
        listeners.delete(finish);
        signal?.removeEventListener('abort', cancel);
        resolve({ command });
      };
      const cancel = () => finish(null);
      const timer = setTimeout(cancel, pollMs);
      if (signal?.aborted) return cancel();
      signal?.addEventListener('abort', cancel);
      listeners.add(finish);
      deliver();
    }),

    result: ({ id, data, error }) => {
      const command = running.get(id);
      if (!command) return; // Llegó tarde.
      running.delete(id);
      clearTimeout(command.timer);
      if (error) command.reject(shopError(error));
      else command.resolve(data);
    },

    /** Abre la tienda y, si hace falta, espera a que la persona inicie sesión como siempre. */
    open: async ({ postcode = null, onStatus = () => {} } = {}) => {
      onStatus('Abriendo Mercadona…');
      await requireExtension();
      await send('open');
      const deadline = Date.now() + loginWaitMs;
      let checks = 0;
      for (;;) {
        let loggedIn = false;
        try {
          ({ loggedIn } = await send('status', { postcode }));
          if (!requireLogin) return;
        } catch (e) {
          // Al entrar, la página puede recargarse o pasar por otra web. Lo demás sí es un error.
          const inTransit = e.message === ERRORS.web[0] || e.message === ERRORS.elsewhere[0];
          if (!inTransit) throw e;
        }
        checks = loggedIn ? checks + 1 : 0;
        if (checks === 2) return; // Dos veces seguidas, por si la página está a medio cargar.
        if (!loggedIn) {
          onStatus('Entra en tu cuenta en la pestaña de Mercadona, como siempre (también puedes usar Google). La app seguirá sola.');
          if (Date.now() > deadline) {
            throw new UserError('No has iniciado sesión a tiempo. Vuelve a pulsar el botón cuando quieras seguir.', 409);
          }
        }
        await pause(loginCheckMs);
      }
    },

    /** Primeros resultados, tal como los anuncia la tienda: nombre, formato y precio. */
    search: async query => {
      const labels = await send('search', { query });
      if (!Array.isArray(labels)) throw shopError('web');
      return labels.filter(l => typeof l === 'string').slice(0, 12).map(l => l.slice(0, 300));
    },

    /** Deja al menos `target` unidades y devuelve cuántas hay. Si se repite, no las duplica. */
    ensureQuantity: async (query, label, target) => {
      const quantity = await send('ensure', { query, label, target, dismissLogin: !requireLogin });
      if (!Number.isInteger(quantity) || quantity < target) throw shopError('quantity');
      return quantity;
    },

    /** Recarga la tienda y deja el carro abierto para revisarlo. */
    showCart: () => send('cart'),
  };
}

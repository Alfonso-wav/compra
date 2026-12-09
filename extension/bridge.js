// Se ejecuta solo en la página de la app. Recoge los encargos del servidor local y devuelve el resultado.
// La espera la mantiene el servidor: así no depende de temporizadores, que Chrome frena en segundo plano.
document.documentElement.dataset.compraExtension = chrome.runtime.getManifest().version;

// La app pide volver al frente cuando le toca a la persona revisar algo.
document.addEventListener('compra:focus', () => {
  if (chrome.runtime?.id) chrome.runtime.sendMessage({ op: 'focus-app' }).catch(() => {});
});

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function listen() {
  // Si la extensión se recarga, este código queda desconectado y deja de pedir encargos.
  while (chrome.runtime?.id) {
    try {
      const { command } = await post('/api/ext/next', {});
      if (!command) continue;
      let result;
      try {
        result = await chrome.runtime.sendMessage(command);
      } catch {
        result = { error: 'disconnected' };
      }
      await post('/api/ext/result', { id: command.id, ...(result ?? { error: 'disconnected' }) });
    } catch {
      await new Promise(resolve => setTimeout(resolve, 3000)); // La app está cerrada o reiniciándose.
    }
  }
}

listen();

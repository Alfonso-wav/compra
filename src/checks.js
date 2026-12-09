import { execFile } from 'node:child_process';
import os from 'node:os';

/** Ejecuta "claude auth status" y devuelve el JSON. Sin claves de API, igual que al crear menús. */
function authStatus() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return new Promise((resolve, reject) => {
    execFile('claude', ['auth', 'status', '--json'], { cwd: os.tmpdir(), env, timeout: 30_000, windowsHide: true }, (e, stdout) => {
      // Sin sesión, el comando puede acabar con error pero escribir el JSON igualmente.
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(e ?? new Error('Respuesta no válida'));
      }
    });
  });
}

/**
 * Comprueba que Claude Code está instalado y tiene la sesión iniciada.
 * Devuelve un aviso para la persona, o null si todo está bien. Nunca muestra el email ni otros datos de la cuenta.
 */
export async function checkClaude(status = authStatus) {
  try {
    const { loggedIn } = await status();
    if (loggedIn) return null;
    return 'Claude Code no tiene la sesión iniciada, así que no se podrán crear menús. Abre una terminal, escribe "claude" e inicia sesión con tu cuenta de Claude (Pro o Max).';
  } catch (e) {
    if (e?.code === 'ENOENT') return 'No encuentro Claude Code, así que no se podrán crear menús. Instálalo siguiendo el README y vuelve a abrir la app.';
    return 'No he podido comprobar si Claude Code tiene la sesión iniciada. Si falla al crear menús, abre una terminal y escribe "claude".';
  }
}

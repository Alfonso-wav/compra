import { spawn } from 'node:child_process';
import os from 'node:os';
import { UserError } from './domain.js';

const TIMEOUT_MS = 10 * 60 * 1000;

/** Llama a `claude -p` sin herramientas y devuelve el JSON que cumple el esquema. */
export function askClaude({ system, prompt, schema }) {
  const env = { ...process.env };
  // Sin estas variables se usa la sesión de la suscripción, no una clave de API de pago por uso.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const args = [
    '-p', '--tools', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--output-format', 'json', '--system-prompt', system, '--json-schema', JSON.stringify(schema),
  ];
  return new Promise((resolve, reject) => {
    // El texto del usuario va por stdin y sin shell. La carpeta neutra evita cargar un CLAUDE.md.
    const child = spawn('claude', args, { cwd: os.tmpdir(), env, windowsHide: true });
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TIMEOUT_MS);
    child.stdout.setEncoding('utf8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { err += d; });
    child.stdin.on('error', () => {}); // El fallo del proceso ya se trata en 'error' o 'close'.
    child.on('error', e => {
      clearTimeout(timer);
      const reason = e.code === 'ENOENT' ? 'No encuentro el comando "claude".' : `No se pudo abrir Claude: ${e.message}`;
      reject(new UserError(reason, 502));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return reject(new UserError('Claude ha tardado demasiado. Inténtalo de nuevo.', 504));
      let result = null;
      try {
        result = JSON.parse(out);
      } catch { /* Se trata como error más abajo. */ }
      if (code === 0 && result && !result.is_error && result.structured_output) {
        return resolve(result.structured_output);
      }
      const detail = String(result?.result || err || `código ${code}`).trim().slice(0, 300);
      reject(new UserError(`Claude no ha podido responder: ${detail}`, 502));
    });
    child.stdin.end(prompt);
  });
}

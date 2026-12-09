// Exporta las recetas de un menú para imprimir o guardar como PDF, una por página.

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const STYLE = `
  @page { size: A4; margin: 18mm 16mm; }
  :root { color-scheme: light only; background: #fff; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #1d251d; font: 12pt/1.5 system-ui, sans-serif; }
  .recipe { break-after: page; page-break-after: always; }
  .recipe:last-child { break-after: auto; page-break-after: auto; }
  .meta { margin: 0; color: #5b665a; font-size: 10pt; text-transform: uppercase; letter-spacing: .04em; }
  h1 { margin: 2px 0 14px; font-size: 20pt; line-height: 1.2; }
  h2 { margin: 18px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #d9dfd5; font-size: 12pt; color: #27693a; }
  ul, ol { margin: 0; padding-left: 22px; }
  li { margin: 3px 0; break-inside: avoid; }
  .ingredients { columns: 2; column-gap: 28px; }
  .note { margin-top: 18px; color: #5b665a; font-size: 9pt; }
`;

/**
 * HTML con una receta por página.
 * Cada receta: { title, meta, portions: [texto], ingredients: [texto], steps: [texto] }.
 */
export function recipesHtml(menuName, recipes) {
  const pages = recipes.map(r => `
    <section class="recipe">
      <p class="meta">${esc(r.meta)}</p>
      <h1>${esc(r.title)}</h1>
      ${r.portions.length ? `<h2>Raciones</h2><ul>${r.portions.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      <h2>Ingredientes</h2>
      <ul class="ingredients">${r.ingredients.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
      <h2>Preparación</h2>
      <ol>${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
      <p class="note">Calorías y proteínas orientativas. Si hay alergias, revisa los ingredientes y las etiquetas.</p>
    </section>`).join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="color-scheme" content="light only"><title>${esc(menuName)} · Recetas</title><style>${STYLE}</style></head><body>${pages}</body></html>`;
}

/** Abre el diálogo de impresión del navegador, desde el que se puede guardar como PDF. */
export function printRecipes(menuName, recipes) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    // Si el sistema está en modo oscuro, el marco no debe heredarlo.
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;color-scheme:light;';
    frame.onload = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print(); // Bloquea hasta que se cierra el diálogo.
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        setTimeout(() => frame.remove(), 1000);
      }
    };
    frame.srcdoc = recipesHtml(menuName, recipes);
    document.body.append(frame);
  });
}

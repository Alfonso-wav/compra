# Cambios

## 1.0.0 (9/12/2026)

Primera versión pública.

- Los datos se guardan en `%APPDATA%\compra`, fuera de la carpeta de la app. Así no se comparten por error y no se pierden al actualizar. Si tenías datos en la carpeta `data` de una versión anterior, se copian solos la primera vez.
- `iniciar.cmd` comprueba que tienes Node.js 22 o posterior.
- Al arrancar, la app avisa si falta Claude Code o no tiene la sesión iniciada.
- Extensión de Chrome: versión 1.1.0, sin cambios. Si la extensión cambia en una versión futura, se indicará aquí y habrá que recargarla en `chrome://extensions`.

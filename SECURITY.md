# Seguridad

## Cómo avisar de un problema

Si encuentras un fallo de seguridad, no abras un issue público. Usa **Security → Report a vulnerability** en la página del repositorio de GitHub, para que el aviso sea privado.

## Cómo está protegida la app

- **Solo funciona en tu PC.** El servidor escucha en `127.0.0.1` y no es accesible desde otros equipos de la red.
- **Otras webs no pueden usarla.** El servidor rechaza peticiones con otro `Host` u `Origin` (protege frente a *DNS rebinding* y CSRF), solo acepta JSON y sirve las páginas con una política de seguridad de contenido (CSP) estricta.
- **Sin dependencias.** Solo usa Node.js y su biblioteca estándar, así que no hay paquetes de terceros que puedan estar comprometidos.
- **Claude, sin herramientas.** Los menús se crean con `claude -p` sin herramientas, sin servidores MCP y desde una carpeta temporal. Claude solo devuelve texto con un formato fijo: no puede leer archivos ni ejecutar nada en tu PC. El texto se le pasa por la entrada estándar, nunca por una shell.
- **Extensión con permisos mínimos.** Solo tiene acceso a `tienda.mercadona.es` y a la app en `http://127.0.0.1:3210`. Solo acepta encargos de la página de la app, usa una pestaña propia y nunca tramita ni paga pedidos. No lee ni guarda tus contraseñas ni tu sesión.
- **Tus datos, fuera del código.** Se guardan en `%APPDATA%\compra`, no en la carpeta de la app, para que no se compartan al compartir la app.

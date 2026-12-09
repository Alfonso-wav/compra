# Compra

App para planificar el menú semanal de una o varias personas, preparar la lista de la compra y llevar el stock de casa. Claude propone los menús y, si quieres, una extensión de Chrome busca los productos en Mercadona y los añade a tu carro. El pago lo haces siempre tú.

Funciona en tu PC, con tu cuenta de Claude, tu Chrome y tu cuenta de Mercadona. Tus datos no salen de tu ordenador, salvo lo que se envía a Claude y a Mercadona (ver [Privacidad](#privacidad)).

## Qué necesitas

- **Windows 10 u 11.**
- **[Node.js](https://nodejs.org) 22 o posterior.** Instala la versión LTS con las opciones por defecto.
- **[Google Chrome](https://www.google.com/chrome/).** Hace falta para la extensión de Mercadona.
- **Claude Code con una suscripción de Claude Pro o Max.** Los menús se crean con tu suscripción y cuentan para sus límites de uso. No hace falta una clave de API.

## Instalación (solo la primera vez)

### 1. Instala Claude Code e inicia sesión

1. Abre **PowerShell** (búscalo en el menú Inicio).
2. Pega este comando y pulsa Enter:

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

   Si tienes dudas, sigue la [guía oficial de instalación](https://code.claude.com/docs/en/setup).
3. Cierra PowerShell, ábrelo de nuevo y escribe `claude`. Elige iniciar sesión con tu cuenta de Claude (Pro o Max) y sigue los pasos en el navegador.
4. Cuando veas que la sesión está iniciada, escribe `/exit` para salir.

### 2. Descarga la app

En la página del repositorio de GitHub, pulsa **Code → Download ZIP**. Descomprímelo en una carpeta fija, por ejemplo `Documentos\compra`. No la muevas después: Chrome usa la extensión desde ahí.

Si usas git: `git clone https://github.com/Alfonso-wav/compra.git`.

### 3. Instala la extensión de Chrome

1. En Chrome, abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige la carpeta `extension` que está dentro de la carpeta de la app.

Chrome puede mostrar un aviso sobre las extensiones en modo de desarrollador. Es normal: la extensión no está en la Chrome Web Store, sino en tu PC. Puedes revisar su código en la carpeta `extension`.

## Abrir la app

Haz doble clic en `iniciar.cmd`. Se abrirá <http://127.0.0.1:3210> en Chrome, aunque uses otro navegador por defecto. Deja abierta la ventana negra mientras uses la app: si la cierras, la app se para.

La primera vez, Windows puede avisar de que el archivo viene de Internet. Pulsa **Más información → Ejecutar de todas formas**.

Si falta algo (Node.js, Claude Code o la sesión de Claude), la ventana negra te dirá qué hacer.

## Cómo se usa

1. **Nosotros:** rellena los datos de cada persona. Puedes cambiar los nombres y añadir o quitar personas (entre 1 y 10). Pulsa **Guardar** al terminar.
2. **Stock:** actualiza lo que queda en casa.
3. **Menú:** escribe la petición, revisa quién come en cada hueco y crea las dos propuestas. Si sois varios, elige **¿Quién escribe?** para que se sepa quién es "yo".
4. Pide cambios si quieres y aprueba una propuesta.
5. **Cesta:** vacía antes el carro de Mercadona si tiene restos de otra compra. La primera vez, acepta el aviso y escribe el código postal. Después, pulsa **Buscar productos**. Mercadona se abre en una ventana de tu Chrome. Si no has iniciado sesión, entra como de costumbre. Tienes 10 minutos y la app seguirá sola.
6. Al terminar la búsqueda, la app vuelve al frente. **Todavía no ha añadido nada al carro.** Revisa el producto, los paquetes y el precio. Puedes elegir otra opción, **No añadir** o **Buscar otro**.
7. Pulsa **Enviar al carro**. Al terminar, se abre el carro para que lo revises y pagues tú. Mientras la app trabaja, no cierres ni recargues su página y no uses la pestaña de Mercadona.
8. Después de pagar, desmarca lo que hayas quitado del carro y pulsa **Compra realizada**. La frutería se confirma aparte.

Para llevar o enviar la lista de la frutería, pulsa **Exportar lista** en esa sección. Se descarga una imagen PNG con aspecto de hoja escrita a mano. Se crea en tu navegador y no se envía a ningún sitio.

Para tener las recetas en papel o en PDF, pulsa **Exportar recetas** en el menú y elige tu impresora o **Guardar como PDF**.

Al acabar la semana, pulsa **Empezar otra semana** en **Menú** o **Cesta**. Si has comprado algo, súmalo antes al stock. Se borran el menú y la cesta, pero no las personas, el stock, los productos preferidos ni los ajustes de Mercadona. Antes se guarda una copia de todo.

La próxima vez se dará preferencia a los productos que enviaste al carro.

## Actualizar

1. Cierra la app.
2. Si la descargaste como ZIP, descarga el nuevo ZIP y sustituye el contenido de la carpeta de la app. Si usas git, ejecuta `git pull` en la carpeta.
3. Mira el [registro de cambios](CHANGELOG.md). Si dice que la extensión ha cambiado, pulsa el botón de recargar de la extensión en `chrome://extensions`.

Tus datos no están en la carpeta de la app, así que actualizar no los borra.

## Mercadona

La extensión usa una pestaña propia de tu Chrome, con tu sesión normal: busca, lee los primeros resultados (nombre, formato y precio), añade lo que has revisado y abre el carro. **Nunca tramita ni paga el pedido.**

**Riesgo:** los [términos de Mercadona](https://tienda.mercadona.es/legal/terms/es/) (consultados el 30/11/2026) no permiten "extraer ningún tipo de información de la Plataforma mediante alguna técnica de programación". Podrían bloquear tu cuenta. La app pide aceptar este riesgo antes del primer uso. Si no quieres asumirlo, usa la app sin la extensión: los menús, la lista y el stock funcionan igual.

- Pone el código postal y, si aparece el aviso, rechaza las cookies opcionales. Solo tiene acceso a `tienda.mercadona.es` y a la app. No toca el acceso a tu cuenta.
- No llama a la API interna de Mercadona. Va despacio y se detiene si detecta un bloqueo, un captcha o 3 fallos seguidos. No intenta saltárselos.
- Si ha cambiado el precio u otro dato de un producto, no lo añade y te avisa.
- Nunca quita productos del carro. Si se para a medias, puedes volver a pulsar **Enviar al carro** sin duplicarlos.
- Si Mercadona cambia su web, puede dejar de funcionar hasta que se actualice la extensión.

Este proyecto no tiene relación con Mercadona ni con Anthropic.

## Privacidad

**Dónde están tus datos:** en `%APPDATA%\compra\compra.json` (para abrir la carpeta, pega `%APPDATA%\compra` en la barra del Explorador de archivos). La ruta exacta aparece en la ventana negra al abrir la app. Para hacer una copia de seguridad, copia ese archivo con la app cerrada.

**Copias:** **Empezar otra semana** guarda antes una copia completa en `%APPDATA%\compra\copias`. Para recuperarla, cierra la app, guarda aparte el `compra.json` actual y sustitúyelo por la copia, con el nombre `compra.json`. Las copias no se borran solas e incluyen los datos personales de ese momento. Puedes borrar las que no necesites.

**Qué recibe Claude:** los nombres, lo que escribas en la petición o en los cambios, las preferencias, el calendario, el stock, las alergias, los gustos y las calorías y proteínas orientativas por comida. Al pedir cambios, también recibe el menú actual. Para elegir los productos, recibe la lista del súper, los resultados de Mercadona, los productos preferidos, las alergias, los gustos y las preferencias. El peso, la altura y la edad guardados en **Nosotros** no se envían, pero sí los que escribas en la petición. Se aplican las condiciones y la política de privacidad de tu cuenta de Claude.

**Qué recibe Mercadona:** el código postal y las búsquedas de productos, como si lo hicieras a mano. La sesión de Mercadona se queda en tu Chrome; la app no la guarda.

**Nadie más** recibe nada: la app no tiene servidor propio, ni analítica, ni publicidad.

### Si usabas una versión anterior

Antes los datos se guardaban en la carpeta `data` de la app. La primera vez que abras esta versión, se copian solos a `%APPDATA%\compra` y la ventana negra te avisará. Cuando compruebes que todo está bien, borra la carpeta `data`: tiene datos personales y ya no se usa. Si dentro hay una carpeta `chrome`, es de una versión aún más antigua y puede contener datos de sesión.

## Personas

- Al cambiar un nombre, también cambia en los menús ya creados. Si el nombre aparece en algo que hayas escrito, como las preferencias, ahí no cambia.
- Al quitar a alguien, se borran sus datos. El menú y la cesta actuales se conservan, con su nombre en el menú, pero sus alergias dejan de tenerse en cuenta. Para cambiar un menú en el que estaba esa persona, hay que crear otro.
- Si añades o quitas a alguien, prepara un calendario nuevo para el siguiente menú.

## Unidades aproximadas

Las cantidades se guardan en g, ml o ud. Si algo está en g o ml y se cuenta por piezas, la app muestra también las unidades: `490 g (≈ 4 cebollas)`.

- **Fruta, verdura y huevos:** usa pesos medios, que puedes cambiar en `public/units.js`. Son orientativos.
- **Latas, botes y similares:** usa el tamaño del producto elegido en Mercadona o del último que enviaste al carro. Si no lo conoce, usa un formato habitual.
- **En "Necesitas":** redondea a piezas enteras, casi siempre hacia arriba. Lo que se vende por trozos, como la calabaza, puede aparecer en fracciones, y las hojas sueltas, en puñados. El ajo aparece en cabezas para comprar y en dientes en las recetas.
- No las muestra en alimentos como arroz o carne, ni si la cantidad es muy pequeña. Los cálculos y el stock siguen usando las cantidades exactas.

## Cálculos

- Calorías: fórmula de Mifflin-St Jeor × actividad. Déficit: −15 %, sin bajar del metabolismo basal. Volumen: +10 %.
- Reparto: 35 % en la comida, 30 % en la cena y 35 % para desayuno y snacks.
- Proteína: 1,6 g por kg al día, con un máximo basado en el peso correspondiente a un IMC de 25.
- No se calcula un objetivo para menores ni si se marca una condición médica. Tampoco se aplica déficit con un IMC inferior a 18,5.

Son estimaciones y no sustituyen el consejo de un profesional. Si hay alergias, revisa siempre los ingredientes y las etiquetas.

## Problemas frecuentes

- **"El puerto 3210 está ocupado":** la app ya está abierta en otra ventana negra. Ciérrala o usa esa.
- **No se crean menús:** abre PowerShell, escribe `claude` y comprueba que la sesión está iniciada. También puede que hayas llegado al límite de uso de tu plan: espera un rato.
- **La app no ve la extensión:** comprueba que está activada en `chrome://extensions`, que abriste la app en Chrome y que la dirección es exactamente `http://127.0.0.1:3210`. Recarga la página.

## Para desarrolladores

- Sin dependencias: solo Node.js 22 o posterior. `npm start` arranca el servidor y `npm test` ejecuta las pruebas (no usan Claude ni abren Mercadona).
- Variables de entorno: `PORT` (por defecto 3210; la extensión solo funciona con 3210), `COMPRA_DATA_DIR` (carpeta de datos) y `COMPRA_OPEN=1` (abre Chrome al arrancar).
- Estructura: `server.js` (servidor HTTP y rutas), `src/` (lógica, Claude, Mercadona, almacenamiento), `public/` (interfaz) y `extension/` (extensión de Chrome).
- Seguridad: mira [SECURITY.md](SECURITY.md).

## Licencia

[MIT](LICENSE).

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es

App web (PWA) para que los empleados de Multienvase cuenten stock desde el celular: entran con usuario y PIN y registran conteos de productos por sucursal. Los códigos de producto vienen de Startsoft (el sistema de gestión de la empresa).

- Los textos de la interfaz van en español y se diseñan para la pantalla del celular y el uso con una mano.
- Tablas, columnas y rutas también se nombran en español; el código nuevo debe seguir ese criterio.

PWA: `public/manifest.webmanifest` y los íconos de `public/` la hacen instalable. Los PNG (`icon-192`, `icon-512`, `icon-maskable-512` y `apple-touch-icon`) se generaron a partir del dibujo de `public/favicon.svg`; si cambia el ícono, hay que regenerarlos. La versión maskable y la de Apple tienen fondo completo y el dibujo achicado al 78% para entrar en la zona segura.

## Comandos

- `npm run dev`: servidor de desarrollo de Vite. El plugin de Cloudflare corre el Worker y una base D1 local en el mismo proceso, así que `/api/*` funciona en desarrollo.
- `npm run build`: `tsc -b && vite build` (chequeo de tipos y build del cliente y del Worker en `dist/`).
- `npm run lint`: oxlint (configuración en `.oxlintrc.json`).
- `npm run preview`: sirve el build de producción en local.
- Ojo con `npx wrangler dev`: después del primer build usa la configuración redirigida en `dist/` y sirve ese Worker compilado, no `worker/index.ts`. Hay que correr `npm run build` antes, o usar `npm run dev`.
- Todavía no hay tests.
- `npm run importar:productos -- <archivo.csv>`: lee el CSV de productos exportado de Startsoft y genera la siguiente migración numerada con los INSERT (es un upsert por `codigo`, así que cada exportación nueva va en una migración nueva). También lee impuesto, costo y precio de venta (números en formato paraguayo: "31.500" = 31500); si una exportación no los trae, se conservan los anteriores. Con la exportación real de Startsoft ("PRODUCTOS ... DETALLADO") toma IMPUESTO VENTA, ULTIMO COSTO y PRECIO ML 1, convierte UNIDAD DE MEDIDA (1 unidad, 2 kilo, 3 litro, 4 gramo, 5 caja, 6 metros, 7 paquete) y arregla los nombres con acentos mal codificados ("DOÃ‘A" → "DOÑA"); las columnas FACT* y PRECIO ML 2/3 se ignoran. Si no reconoce los encabezados, se indican con `--codigo=<col> --nombre=<col> --unidad=<col> --categoria=<col> --impuesto=<col> --costo=<col> --precio=<col>`.
- `npm run crear:usuario -- --usuario=<u> --nombre="<Nombre>" --pin=<4-6 números> [--rol=admin] [--sucursal=<id>] [--remote]`: crea o actualiza un usuario (también sirve para cambiar un PIN olvidado o desbloquear: queda activo y con los intentos en cero, y se cierran sus sesiones). `--desactivar` lo da de baja. Sin `--remote` va a la base local. Es provisorio hasta que exista el panel de administración.

Wrangler / D1:
- `npx wrangler d1 migrations create multienvase-stock-db <nombre>`: crea una migración nueva numerada en `migrations/`.
- `npx wrangler d1 migrations apply multienvase-stock-db --local`: aplica las migraciones a la base local (guardada en `.wrangler/`). Con `--remote` se aplican en producción.
- `npx wrangler types`: regenera `worker-configuration.d.ts` (el tipo global `Env`) después de cambiar bindings en `wrangler.jsonc`. No editar ese archivo a mano.
- `npx wrangler deploy`: despliega.

## Arquitectura

Un único Cloudflare Worker sirve la app y la API (`wrangler.jsonc`):
- **Frontend**: React 19 + Vite en `src/`, compilado como archivos estáticos. Con `not_found_handling: "single-page-application"`, las rutas desconocidas devuelven `index.html`. Las llamadas a la API están en `src/api.ts`. El escaneo (`src/Escaner.tsx`) usa el `BarcodeDetector` nativo del navegador y, si no existe (Safari en iPhone, Chrome en escritorio), carga bajo demanda `barcode-detector/ponyfill`, con el `.wasm` de `zxing-wasm` servido desde la propia app y no desde un CDN. La cámara solo funciona en `https://` o en `localhost`. Sin sesión se muestra el ingreso (`src/PantallaIngreso.tsx`). Después hay dos pantallas, Contar y Resumen (solo administración), y la actual se guarda en el hash de la URL (`#resumen`). En Contar, un único campo busca por código exacto o por palabras del nombre (`src/busqueda.ts`, sobre el catálogo del celular, sin acentos ni mayúsculas); si el producto no existe se puede registrar como **no encontrado** (código si lo tiene, descripción y cantidad), que no va al Excel y administración lo ve en Resumen.
- **Usuarios y sesión**: `POST /api/sesion` recibe usuario y PIN y devuelve un token; el cliente lo guarda en `localStorage` (`src/sesion.ts`) y lo manda como `Authorization: Bearer`. La sesión dura 30 días para poder contar sin señal. En la base solo se guardan hashes: el PIN con PBKDF2 y sal (`worker/pin.ts`, compartido con el script), el token con SHA-256. Tras 5 PIN incorrectos seguidos el usuario se bloquea 15 minutos. Todas las rutas salvo `POST`/`DELETE /api/sesion` exigen sesión; `/api/resumen` y `GET /api/no-encontrados` además exigen rol `admin`. Quién contó sale de la sesión en el servidor, nunca de lo que manda el celular. Con un 401 el cliente borra la sesión y vuelve al ingreso.
- **Resumen y Excel**: `GET /api/resumen` suma las cantidades por producto (varios conteos del mismo producto se suman) en un rango `[desde, hasta)` en UTC, porque `creado_en` se guarda en UTC; el cliente convierte los días locales a UTC. El .xlsx se genera en el navegador con un escritor propio (`src/excel.ts`, sobre `fflate`). El Excel es el **ajuste de stock de Startsoft** (`src/startsoft.ts`): una fila por producto contado, con EXISTENCIA = total contado; los productos no contados no van, así en Startsoft quedan como estaban. Impuesto, costo y precio salen de `productos`; depósito y sucursal salen de `sucursales.codigo_deposito` y `codigo_sucursal`, y se escriben como texto ("01", no 1). Si falta algún dato, la pantalla de resumen avisa; si faltan los códigos de la sucursal, se usa el id con dos cifras como provisorio. VENCIMIENTO y LOTE van en 0.
- **Sin conexión**: tiene tres partes.
  - *La app*: el service worker sale de la plantilla `service-worker/sw.js`. Un plugin de `vite.config.ts` le agrega en cada build la lista de todos los archivos (incluido el lector de códigos, que se carga bajo demanda) y una versión calculada con un hash, y lo publica como `/sw.js`. Solo se registra en producción (`src/main.tsx`), y `/api/*` no pasa por él.
  - *Los datos*: van en IndexedDB (`src/almacen.ts`). El catálogo completo se descarga con `GET /api/productos` cada vez que la app abre con conexión, y la búsqueda de un código mira primero ahí. Las sucursales quedan en `localStorage`.
  - *Los conteos* (y los no encontrados, con `tipo: "no_encontrado"`): **siempre** se guardan primero como pendientes en el celular y después se envían (`src/sincronizacion.ts`). El envío se reintenta al volver la señal, al abrir la app y cada 30 s. Cada conteo lleva un `uuid` generado en el celular, y el servidor ignora los repetidos (`ON CONFLICT(uuid) DO NOTHING`), así que reenviar nunca duplica. También lleva su `creado_en` (la hora en que se contó); si viene en el futuro, el servidor usa su propia hora. Si el servidor rechaza un conteo (4xx), queda marcado con el error y no se reintenta: el usuario lo ve y puede descartarlo. Cada pendiente guarda quién lo cargó y solo se envía con la sesión de esa persona (si otro usuario entra en el mismo celular, los ajenos esperan); con un 401 el envío se corta sin marcar error.
- **API**: `worker/index.ts`. Todas las rutas de API van bajo `/api/`: `run_worker_first: ["/api/*"]` manda solo esas rutas al Worker y el resto se sirve como estático. El ruteo se hace a mano sobre `url.pathname` y `request.method`, sin librería de router. El frontend llama a la API con URLs relativas `/api/...`, en el mismo origen.
- **Base de datos**: Cloudflare D1 (SQLite), disponible en el Worker como `env.DB`.

**Cambios de base de datos: siempre con una migración nueva** creada con `wrangler d1 migrations create`. Nunca editar una migración ya aplicada.

Modelo de datos (`migrations/`):
- `sucursales`: las 4 sucursales, cargadas con IDs fijos, con sus códigos de sucursal y depósito en Startsoft (TEXT, NULL hasta que se carguen).
- `productos`: la clave es el `codigo` de Startsoft (TEXT). `impuesto` (10 o 5), `costo` y `precio_venta` son para el Excel de ajuste.
- `usuarios` (rol `empleado` o `admin`, sucursal habitual, intentos y bloqueo) y `sesiones` (hash del token y vencimiento).
- `conteos`: registros de conteo que solo se agregan (`sucursal_id`, `producto_codigo`, `cantidad`, `usuario_id` y `usuario` —el nombre— desde la sesión, `costo` opcional, y la fecha en `creado_en`). `uuid`, con índice único, sirve para que un conteo reenviado desde el celular no se duplique; los conteos anteriores a la migración 0002 lo tienen en NULL.
- `no_encontrados`: lo que se encontró en la sucursal pero no está en el catálogo (`codigo` opcional, `descripcion`, `cantidad`, `usuario_id`, `uuid` único).

TypeScript: `tsconfig.app.json` incluye solo `src/` y `tsconfig.node.json` solo `vite.config.ts`, así que **`tsc -b` no chequea `worker/`**. Los tipos del Worker vienen de `worker-configuration.d.ts`. Para chequearlo a mano:
`npx tsc --ignoreConfig --noEmit --strict --skipLibCheck --target es2023 --module esnext --moduleResolution bundler --lib es2023 --types "" worker-configuration.d.ts worker/index.ts`

API: los errores se devuelven como JSON `{ "error": "<mensaje en español>" }` con el status que corresponda.

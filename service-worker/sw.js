// Service worker: guarda la app en el celular para que abra sin conexión.
// Plantilla: en cada build, el plugin de vite.config.ts completa la versión y la
// lista de archivos a guardar, y la publica como /sw.js.
// La API (/api/*) no pasa por acá: los datos sin conexión los maneja la app (IndexedDB).

const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const CACHE = `conteo-${VERSION}`;

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    (async () => {
      for (const clave of await caches.keys()) {
        if (clave.startsWith("conteo-") && clave !== CACHE) await caches.delete(clave);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (evento) => {
  const pedido = evento.request;
  if (pedido.method !== "GET") return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  evento.respondWith(pedido.mode === "navigate" ? pagina(pedido) : archivo(pedido));
});

// La página: primero la red (para tener la última versión); si no hay
// conexión o tarda más de 4 s, la copia guardada.
async function pagina(pedido) {
  try {
    return await Promise.race([
      fetch(pedido),
      new Promise((_, mal) => setTimeout(() => mal(new Error("tiempo agotado")), 4000)),
    ]);
  } catch {
    const cache = await caches.open(CACHE);
    return (await cache.match("/")) ?? Response.error();
  }
}

// JS, CSS, íconos, wasm: los nombres llevan hash, así que la copia guardada sirve.
async function archivo(pedido) {
  const cache = await caches.open(CACHE);
  const guardado = await cache.match(pedido);
  if (guardado) return guardado;
  const respuesta = await fetch(pedido);
  if (respuesta.ok) await cache.put(pedido, respuesta.clone());
  return respuesta;
}

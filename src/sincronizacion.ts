// Cada conteo se guarda primero en el celular y después se envía al servidor.
// Si no hay conexión, queda pendiente y se reintenta al volver la señal,
// al abrir la app y cada 30 segundos mientras haya pendientes.
import { useSyncExternalStore } from "react";
import { ErrorApi, guardarConteo, obtenerCatalogo, type Producto } from "./api";
import {
  borrarPendiente,
  contarCatalogo,
  guardarPendiente,
  listarPendientes,
  reemplazarCatalogo,
  type Pendiente,
} from "./almacen";

type Estado = {
  pendientes: Pendiente[];
  enviando: boolean;
  enLinea: boolean;
  productosEnCatalogo: number;
  catalogoActualizado: string | null; // ISO, hora local de la última descarga
};

const CLAVE_CATALOGO = "catalogo_actualizado";

let estado: Estado = {
  pendientes: [],
  enviando: false,
  enLinea: navigator.onLine,
  productosEnCatalogo: 0,
  catalogoActualizado: localStorage.getItem(CLAVE_CATALOGO),
};
const oyentes = new Set<() => void>();

function emitir(cambios: Partial<Estado>) {
  estado = { ...estado, ...cambios };
  oyentes.forEach((f) => f());
}

export function useSincronizacion(): Estado {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    () => estado,
  );
}

function utcAhora(): string {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

async function recargarPendientes() {
  emitir({ pendientes: await listarPendientes() });
}

// Envío

let enCurso: Promise<void> | null = null;
let repetir = false;

async function enviarPendientes() {
  for (const p of await listarPendientes()) {
    if (p.error) continue;
    try {
      await guardarConteo({
        uuid: p.uuid,
        sucursal_id: p.sucursal_id,
        producto_codigo: p.producto_codigo,
        cantidad: p.cantidad,
        creado_en: p.creado_en,
      });
      await borrarPendiente(p.uuid);
      emitir({ enLinea: true });
    } catch (e) {
      // Sin conexión o error del servidor: se corta y se reintenta más tarde.
      if (!(e instanceof ErrorApi) || e.status === 0 || e.status >= 500) {
        if (e instanceof ErrorApi && e.status === 0) emitir({ enLinea: false });
        return;
      }
      // El servidor lo rechazó (por ejemplo, el producto ya no existe): reintentar no sirve.
      await guardarPendiente({ ...p, error: e.message });
    }
    await recargarPendientes();
  }
}

// Envía los pendientes. Si ya hay un envío en curso, lo repite al terminar
// para incluir lo que se haya agregado mientras tanto.
export function sincronizar(): Promise<void> {
  if (enCurso) {
    repetir = true;
    return enCurso;
  }
  enCurso = (async () => {
    emitir({ enviando: true });
    try {
      do {
        repetir = false;
        await enviarPendientes();
      } while (repetir);
    } finally {
      await recargarPendientes();
      emitir({ enviando: false });
      enCurso = null;
    }
  })();
  return enCurso;
}

export async function registrarConteo(datos: {
  sucursal_id: number;
  producto: Producto;
  cantidad: number;
}): Promise<{ uuid: string }> {
  const p: Pendiente = {
    uuid: crypto.randomUUID(),
    sucursal_id: datos.sucursal_id,
    producto_codigo: datos.producto.codigo,
    producto_nombre: datos.producto.nombre,
    unidad: datos.producto.unidad,
    cantidad: datos.cantidad,
    creado_en: utcAhora(),
  };
  await guardarPendiente(p);
  await recargarPendientes();

  // Se espera el envío un rato; si tarda (señal mala), sigue en segundo plano.
  await Promise.race([sincronizar(), new Promise((r) => setTimeout(r, 4000))]);
  return { uuid: p.uuid };
}

export async function descartarPendiente(uuid: string) {
  await borrarPendiente(uuid);
  await recargarPendientes();
}

// Catálogo

export async function actualizarCatalogo(): Promise<void> {
  try {
    const productos = await obtenerCatalogo();
    await reemplazarCatalogo(productos);
    const ahora = new Date().toISOString();
    localStorage.setItem(CLAVE_CATALOGO, ahora);
    emitir({ productosEnCatalogo: productos.length, catalogoActualizado: ahora });
  } catch {
    // Sin conexión: se sigue usando el catálogo guardado.
  }
}

// Arranque

let iniciada = false;

export function iniciarSincronizacion() {
  if (iniciada) return;
  iniciada = true;

  // Pide que el navegador no borre los datos guardados si le falta espacio.
  void navigator.storage?.persist?.();

  const alVolver = () => {
    emitir({ enLinea: true });
    void sincronizar();
    void actualizarCatalogo();
  };
  window.addEventListener("online", alVolver);
  window.addEventListener("offline", () => emitir({ enLinea: false }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && estado.pendientes.some((p) => !p.error)) void sincronizar();
  });
  setInterval(() => {
    if (estado.pendientes.some((p) => !p.error)) void sincronizar();
  }, 30_000);

  void contarCatalogo().then((n) => emitir({ productosEnCatalogo: n }));
  void recargarPendientes().then(() => sincronizar());
  void actualizarCatalogo();
}

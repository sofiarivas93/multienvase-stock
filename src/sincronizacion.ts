// Cada conteo (y cada producto no encontrado) se guarda primero en el celular y
// después se envía al servidor con la sesión de quien lo cargó.
// Si no hay conexión, queda pendiente y se reintenta al volver la señal,
// al abrir la app y cada 30 segundos mientras haya pendientes.
import { useSyncExternalStore } from "react";
import { anularEnServidor, ErrorApi, guardarConteo, guardarNoEncontrado, obtenerCatalogo, type Producto } from "./api";
import {
  borrarPendiente,
  contarCatalogo,
  guardarPendiente,
  listarPendientes,
  reemplazarCatalogo,
  type Pendiente,
} from "./almacen";
import { invalidarIndice } from "./busqueda";
import { tokenSesion, usuarioSesion } from "./sesion";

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

// Se puede enviar ahora: no fue rechazado y es del usuario que tiene la sesión abierta
// (los guardados antes del ingreso con usuario no tienen dueño y se envían con cualquiera).
export function sePuedeEnviar(p: Pendiente): boolean {
  const usuario = usuarioSesion();
  return !p.error && usuario !== null && (p.usuario_id === undefined || p.usuario_id === usuario.id);
}

export function esAnulacion(p: Pendiente): boolean {
  return p.tipo === "anular_conteo" || p.tipo === "anular_no_encontrado";
}

function enviar(p: Pendiente): Promise<unknown> {
  if (esAnulacion(p)) {
    return anularEnServidor(p.tipo === "anular_conteo" ? "conteo" : "no_encontrado", p.objetivo ?? "");
  }
  if (p.tipo === "no_encontrado") {
    return guardarNoEncontrado({
      uuid: p.uuid,
      sucursal_id: p.sucursal_id,
      jornada_id: p.jornada_id,
      zona_id: p.zona_id,
      codigo: p.producto_codigo || null,
      descripcion: p.producto_nombre,
      cantidad: p.cantidad,
      creado_en: p.creado_en,
    });
  }
  return guardarConteo({
    uuid: p.uuid,
    sucursal_id: p.sucursal_id,
    jornada_id: p.jornada_id,
    zona_id: p.zona_id,
    producto_codigo: p.producto_codigo,
    cantidad: p.cantidad,
    comentario: p.comentario,
    creado_en: p.creado_en,
  });
}

async function enviarPendientes() {
  for (const p of await listarPendientes()) {
    if (!sePuedeEnviar(p)) continue;
    try {
      try {
        await enviar(p);
      } catch (e) {
        // Anular algo que nunca llegó al servidor (se descartó antes de enviarse): ya está.
        if (!(esAnulacion(p) && e instanceof ErrorApi && e.status === 404)) throw e;
      }
      await borrarPendiente(p.uuid);
      emitir({ enLinea: true });
    } catch (e) {
      // Sin conexión, sesión vencida o error del servidor: se corta y se reintenta más
      // tarde (con la sesión vencida, cuando el usuario vuelva a entrar).
      if (!(e instanceof ErrorApi) || e.status === 0 || e.status === 401 || e.status >= 500) {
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

function autor(): Pick<Pendiente, "usuario_id" | "usuario_nombre"> {
  const u = usuarioSesion();
  return u ? { usuario_id: u.id, usuario_nombre: u.nombre } : {};
}

// Dónde se cuenta: sucursal, jornada y zona.
export type Lugar = { sucursal_id: number; jornada_id: number; zona_id: number; zona_nombre: string };

export function registrarConteo(datos: Lugar & {
  producto: Producto;
  cantidad: number;
  comentario?: string;
}): Promise<{ uuid: string }> {
  return registrar({
    uuid: crypto.randomUUID(),
    tipo: "conteo",
    sucursal_id: datos.sucursal_id,
    jornada_id: datos.jornada_id,
    zona_id: datos.zona_id,
    zona_nombre: datos.zona_nombre,
    producto_codigo: datos.producto.codigo,
    producto_nombre: datos.producto.nombre,
    unidad: datos.producto.unidad,
    cantidad: datos.cantidad,
    comentario: datos.comentario?.trim().replace(/\s+/g, " ") || undefined,
    creado_en: utcAhora(),
    ...autor(),
  });
}

export function registrarNoEncontrado(datos: Lugar & {
  codigo: string;
  descripcion: string;
  cantidad: number;
}): Promise<{ uuid: string }> {
  return registrar({
    uuid: crypto.randomUUID(),
    tipo: "no_encontrado",
    sucursal_id: datos.sucursal_id,
    jornada_id: datos.jornada_id,
    zona_id: datos.zona_id,
    zona_nombre: datos.zona_nombre,
    producto_codigo: datos.codigo.trim(),
    producto_nombre: datos.descripcion.trim(),
    unidad: null,
    cantidad: datos.cantidad,
    creado_en: utcAhora(),
    ...autor(),
  });
}

// Anula un conteo o un no encontrado. Si todavía estaba en el celular sin enviar, se
// descarta ahí; si ya pudo llegar al servidor, se encola la anulación (funciona sin
// conexión y se envía como cualquier pendiente).
export async function anularRegistro(r: {
  tipo: "conteo" | "no_encontrado";
  uuid: string;
  sucursal_id: number;
  codigo: string | null;
  nombre: string;
  unidad: string | null;
  cantidad: number;
}): Promise<void> {
  const local = (await listarPendientes()).find((p) => p.uuid === r.uuid);
  if (local) await borrarPendiente(r.uuid);
  // Si había un envío en curso, ese registro pudo haber llegado justo: se anula igual.
  if (local && !estado.enviando) {
    await recargarPendientes();
    return;
  }
  await registrar({
    uuid: crypto.randomUUID(),
    tipo: r.tipo === "conteo" ? "anular_conteo" : "anular_no_encontrado",
    objetivo: r.uuid,
    sucursal_id: r.sucursal_id,
    producto_codigo: r.codigo ?? "",
    producto_nombre: r.nombre,
    unidad: r.unidad,
    cantidad: r.cantidad,
    creado_en: utcAhora(),
    ...autor(),
  });
}

async function registrar(p: Pendiente): Promise<{ uuid: string }> {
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
  if (!tokenSesion()) return;
  try {
    const productos = await obtenerCatalogo();
    await reemplazarCatalogo(productos);
    invalidarIndice();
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
    if (document.visibilityState === "visible" && estado.pendientes.some(sePuedeEnviar)) void sincronizar();
  });
  setInterval(() => {
    if (estado.pendientes.some(sePuedeEnviar)) void sincronizar();
  }, 30_000);

  void contarCatalogo().then((n) => emitir({ productosEnCatalogo: n }));
  void recargarPendientes().then(() => sincronizar());
  void actualizarCatalogo();
}

// Al entrar un usuario: se envía lo suyo que haya quedado pendiente y se baja el catálogo.
export function alIniciarSesion() {
  void sincronizar();
  void actualizarCatalogo();
}

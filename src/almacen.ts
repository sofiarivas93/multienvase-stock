// Datos guardados en el celular (IndexedDB) para trabajar sin conexión:
// - productos: copia del catálogo, para buscar códigos sin internet.
// - pendientes: conteos y productos no encontrados que todavía no llegaron al servidor.
import type { Producto } from "./api";

export type Pendiente = {
  uuid: string;
  // Sin tipo: conteo (los guardados antes de que existieran los no encontrados).
  // anular_*: anulación de un conteo o no encontrado cuyo uuid va en `objetivo`.
  tipo?: "conteo" | "no_encontrado" | "anular_conteo" | "anular_no_encontrado";
  objetivo?: string;
  sucursal_id: number;
  // Jornada y zona donde se contó (los anteriores a las jornadas no tienen).
  jornada_id?: number;
  zona_id?: number;
  zona_nombre?: string;
  // Conteo: código del catálogo. No encontrado: el código leído o tipeado ("" si no hay).
  producto_codigo: string;
  // Conteo: nombre del producto. No encontrado: la descripción que escribió el empleado.
  producto_nombre: string;
  unidad: string | null;
  cantidad: number;
  comentario?: string; // conteo: comentario opcional (averiado, caja rota…)
  creado_en: string; // UTC, "YYYY-MM-DD HH:MM:SS"
  // Quién lo cargó: solo se envía con la sesión de ese usuario.
  usuario_id?: number;
  usuario_nombre?: string;
  error?: string; // el servidor lo rechazó: no se reintenta
};

const NOMBRE = "multienvase-stock";
const VERSION = 1;

let conexion: Promise<IDBDatabase> | null = null;

function abrir(): Promise<IDBDatabase> {
  conexion ??= new Promise((ok, mal) => {
    const r = indexedDB.open(NOMBRE, VERSION);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("productos", { keyPath: "codigo" });
      r.result.createObjectStore("pendientes", { keyPath: "uuid" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => {
      conexion = null;
      mal(r.error);
    };
  });
  return conexion;
}

async function usar<T>(
  almacen: "productos" | "pendientes",
  modo: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(almacen, modo);
    const r = fn(t.objectStore(almacen));
    t.oncomplete = () => ok(r ? r.result : undefined);
    t.onerror = () => mal(t.error);
    t.onabort = () => mal(t.error);
  });
}

// Catálogo

export function buscarEnCatalogo(codigo: string): Promise<Producto | undefined> {
  return usar<Producto>("productos", "readonly", (s) => s.get(codigo));
}

export async function todosLosProductos(): Promise<Producto[]> {
  return (await usar<Producto[]>("productos", "readonly", (s) => s.getAll())) ?? [];
}

export async function contarCatalogo(): Promise<number> {
  return (await usar<number>("productos", "readonly", (s) => s.count())) ?? 0;
}

export async function guardarEnCatalogo(p: Producto): Promise<void> {
  await usar("productos", "readwrite", (s) => void s.put(p));
}

// Reemplaza el catálogo entero en una sola transacción.
export async function reemplazarCatalogo(productos: Producto[]): Promise<void> {
  await usar("productos", "readwrite", (s) => {
    s.clear();
    for (const p of productos) s.put(p);
  });
}

// Pendientes

export async function listarPendientes(): Promise<Pendiente[]> {
  const todos = (await usar<Pendiente[]>("pendientes", "readonly", (s) => s.getAll())) ?? [];
  return todos.sort((a, b) => a.creado_en.localeCompare(b.creado_en));
}

export async function guardarPendiente(p: Pendiente): Promise<void> {
  await usar("pendientes", "readwrite", (s) => void s.put(p));
}

export async function borrarPendiente(uuid: string): Promise<void> {
  await usar("pendientes", "readwrite", (s) => void s.delete(uuid));
}

import { olvidarSesion, tokenSesion, type Usuario } from "./sesion";

export type Sucursal = {
  id: number;
  nombre: string;
  // Códigos en Startsoft, para el Excel de ajuste. null mientras no se carguen.
  codigo_sucursal?: string | null;
  codigo_deposito?: string | null;
};

export type Producto = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  categoria: string | null;
  // Para el Excel de ajuste; vienen de la exportación de productos de Startsoft.
  impuesto?: number | null;
  costo?: number | null;
  precio_venta?: number | null;
};

export type Conteo = {
  id: number;
  sucursal_id: number;
  producto_codigo: string;
  cantidad: number;
  costo: number | null;
  usuario_id: number | null;
  usuario: string | null;
  creado_en: string;
};

export class ErrorApi extends Error {
  status: number;
  constructor(mensaje: string, status: number) {
    super(mensaje);
    this.status = status;
  }
}

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const token = tokenSesion();
  const headers = new Headers(init?.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  let res: Response;
  try {
    // Con señal mala una conexión puede quedar colgada: se corta a los 15 s.
    res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ErrorApi("Sin conexión. Revisá internet y probá de nuevo.", 0);
  }
  const datos = await res.json().catch(() => null);
  if (!res.ok) {
    const mensaje = (datos as { error?: string } | null)?.error ?? `Error del servidor (${res.status}).`;
    // Sesión vencida o usuario desactivado: se vuelve a la pantalla de ingreso.
    // Lo que quedó sin enviar sigue guardado en el celular.
    if (res.status === 401 && token && token === tokenSesion()) olvidarSesion();
    throw new ErrorApi(mensaje, res.status);
  }
  return datos as T;
}

const json = (datos: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(datos),
});

// Sesión

export function iniciarSesion(usuario: string, pin: string): Promise<{ token: string; usuario: Usuario }> {
  return pedir("/api/sesion", json({ usuario, pin }));
}

export function obtenerUsuarioActual(): Promise<Usuario> {
  return pedir("/api/sesion");
}

export async function cerrarSesionServidor(): Promise<void> {
  await pedir("/api/sesion", { method: "DELETE" }).catch(() => {});
}

export function obtenerSucursales(): Promise<Sucursal[]> {
  return pedir("/api/sucursales");
}

export function obtenerCatalogo(): Promise<Producto[]> {
  return pedir("/api/productos");
}

export function obtenerProducto(codigo: string): Promise<Producto> {
  return pedir(`/api/productos/${encodeURIComponent(codigo)}`);
}

export type FilaResumen = Producto & {
  cantidad: number;
  conteos: number;
  ultimo: string; // UTC, "YYYY-MM-DD HH:MM:SS"
};

// desde y hasta: instantes locales; se mandan en UTC como conteos.creado_en.
function rango(sucursalId: number, desde: Date, hasta: Date): URLSearchParams {
  const utc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
  return new URLSearchParams({ sucursal_id: String(sucursalId), desde: utc(desde), hasta: utc(hasta) });
}

export function obtenerResumen(sucursalId: number, desde: Date, hasta: Date): Promise<FilaResumen[]> {
  return pedir(`/api/resumen?${rango(sucursalId, desde, hasta)}`);
}

export function guardarConteo(datos: {
  sucursal_id: number;
  producto_codigo: string;
  cantidad: number;
  uuid?: string;
  creado_en?: string; // UTC, "YYYY-MM-DD HH:MM:SS"
}): Promise<Conteo> {
  return pedir("/api/conteos", json(datos));
}

// Productos que no están en el catálogo de Startsoft.

export function guardarNoEncontrado(datos: {
  uuid: string;
  sucursal_id: number;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  creado_en?: string; // UTC, "YYYY-MM-DD HH:MM:SS"
}): Promise<{ uuid: string }> {
  return pedir("/api/no-encontrados", json(datos));
}

export type NoEncontrado = {
  id: number;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  creado_en: string; // UTC, "YYYY-MM-DD HH:MM:SS"
  usuario: string | null;
};

export function obtenerNoEncontrados(sucursalId: number, desde: Date, hasta: Date): Promise<NoEncontrado[]> {
  return pedir(`/api/no-encontrados?${rango(sucursalId, desde, hasta)}`);
}

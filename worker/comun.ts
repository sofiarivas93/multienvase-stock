// Tipos y funciones que usan todas las rutas de la API.

export type Producto = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  categoria: string | null;
  codigo_barras: string | null;
  impuesto: number | null;
  costo: number | null;
  precio_venta: number | null;
};

// El costo es el corregido por administración si lo hay; si no, el de Startsoft.
export const COLUMNAS_PRODUCTO =
  "codigo, nombre, unidad, categoria, codigo_barras, impuesto, COALESCE(costo_corregido, costo) AS costo, precio_venta";

export type Usuario = {
  id: number;
  usuario: string;
  nombre: string;
  rol: "empleado" | "admin";
  sucursal_id: number | null;
};

export const COLUMNAS_USUARIO = "id, usuario, nombre, rol, sucursal_id";

export const DIAS_SESION = 30;
export const INTENTOS_PERMITIDOS = 5;
export const MINUTOS_BLOQUEO = 15;

export const FECHA_HORA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fecha y hora UTC en el formato de las columnas creado_en ("YYYY-MM-DD HH:MM:SS").
export function utc(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

export function error(mensaje: string, status: number): Response {
  return Response.json({ error: mensaje }, { status });
}

export function esNumero(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export async function leerJson(request: Request): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error("El cuerpo no es JSON válido.", 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return error("El cuerpo debe ser un objeto JSON.", 400);
  }
  return body as Record<string, unknown>;
}

// Un registro cargado sin conexión trae la hora en que se hizo. Si el reloj del
// celular está adelantado, se usa la hora del servidor (null).
export function validarCreadoEn(v: unknown): string | null | { error: string } {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !FECHA_HORA.test(v) || isNaN(Date.parse(`${v.replace(" ", "T")}Z`))) {
    return { error: "creado_en debe tener formato YYYY-MM-DD HH:MM:SS (UTC)." };
  }
  return v > utc(new Date(Date.now() + 5 * 60_000)) ? null : v;
}

export function validarUuid(v: unknown, obligatorio: boolean): string | null | { error: string } {
  if (v === undefined || v === null) return obligatorio ? { error: "uuid es obligatorio." } : null;
  if (typeof v !== "string" || !UUID.test(v)) return { error: "uuid debe ser un UUID." };
  return v.toLowerCase();
}

export function esError(v: unknown): v is { error: string } {
  return typeof v === "object" && v !== null && "error" in v;
}

// Una consulta de administración pide estos permisos.
export function soloAdmin(): Response {
  return error("Solo administración puede hacer esto.", 403);
}

// Lee un id entero positivo de un texto (parámetro de la URL o del cuerpo).
export function idEntero(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

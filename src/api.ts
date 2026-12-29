import type { ListadoZona } from "./listadoZona";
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
  codigo_barras?: string | null;
  // Para el Excel de ajuste; vienen de la exportación de productos de Startsoft
  // (el costo, corregido por administración si hizo falta).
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
  comentario: string | null;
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
  zonas: number; // en cuántas zonas se contó
  comentarios: number; // cuántos de sus conteos tienen comentario
  costo_corregido: number; // 1 si el costo lo corrigió administración
  sistema: number | null; // existencia en Startsoft, si se subió
  ultimo: string; // UTC, "YYYY-MM-DD HH:MM:SS"
};

// desde y hasta: instantes locales; se mandan en UTC como conteos.creado_en.
function rango(sucursalId: number, desde: Date, hasta: Date): URLSearchParams {
  const utc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
  return new URLSearchParams({ sucursal_id: String(sucursalId), desde: utc(desde), hasta: utc(hasta) });
}

// Lo que vale en una jornada: la ronda actual de cada zona, sin anulados.
export function obtenerResumen(jornadaId: number): Promise<FilaResumen[]> {
  return pedir(`/api/resumen?jornada_id=${jornadaId}`);
}

// Largo máximo del comentario de un conteo (el servidor corta en el mismo largo).
export const COMENTARIO_MAX = 300;

export function guardarConteo(datos: {
  sucursal_id: number;
  jornada_id?: number;
  zona_id?: number;
  producto_codigo: string;
  cantidad: number;
  comentario?: string;
  uuid?: string;
  creado_en?: string; // UTC, "YYYY-MM-DD HH:MM:SS"
}): Promise<Conteo> {
  return pedir("/api/conteos", json(datos));
}

// Productos que no están en el catálogo de Startsoft.

export function guardarNoEncontrado(datos: {
  uuid: string;
  sucursal_id: number;
  jornada_id?: number;
  zona_id?: number;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  creado_en?: string; // UTC, "YYYY-MM-DD HH:MM:SS"
}): Promise<{ uuid: string }> {
  return pedir("/api/no-encontrados", json(datos));
}

export type NoEncontrado = {
  id: number;
  uuid: string;
  codigo: string | null;
  descripcion: string;
  cantidad: number;
  creado_en: string; // UTC, "YYYY-MM-DD HH:MM:SS"
  usuario: string | null;
  zona: string | null;
};

export function obtenerNoEncontrados(jornadaId: number): Promise<NoEncontrado[]> {
  return pedir(`/api/no-encontrados?jornada_id=${jornadaId}`);
}

// Conteos y no encontrados uno por uno (para "Lo contado" y la revisión de un producto).
export type Registro = {
  tipo: "conteo" | "no_encontrado";
  id: number;
  uuid: string | null; // null en conteos muy viejos: esos no se pueden anular desde la app
  codigo: string | null;
  nombre: string; // nombre del producto o, en un no encontrado, la descripción
  unidad: string | null;
  cantidad: number;
  comentario: string | null; // solo conteos
  creado_en: string; // UTC, "YYYY-MM-DD HH:MM:SS"
  usuario_id: number | null;
  usuario: string | null;
  zona: string | null;
  zona_id: number | null;
  anulado_en: string | null; // UTC; solo llegan anulados si se piden (administración)
  anulado_por: string | null; // nombre de quien lo anuló
  estado_jornada: EstadoJornada | null; // null en registros anteriores a las jornadas
  zona_cerrada_en: string | null;
};

// Por rango de fechas de una sucursal ("Lo contado") o por jornada (revisión).
export function obtenerRegistros(
  ambito: { sucursalId: number; desde: Date; hasta: Date } | { jornadaId: number },
  // anulados (solo administración): "incluir" los suma a lo vigente, "solo" trae nada más que esos.
  opciones: { soloMios?: boolean; productoCodigo?: string; anulados?: "incluir" | "solo" } = {},
): Promise<Registro[]> {
  const q =
    "jornadaId" in ambito
      ? new URLSearchParams({ jornada_id: String(ambito.jornadaId) })
      : rango(ambito.sucursalId, ambito.desde, ambito.hasta);
  if (opciones.soloMios) q.set("solo_mios", "1");
  if (opciones.productoCodigo) q.set("producto_codigo", opciones.productoCodigo);
  if (opciones.anulados) q.set("anulados", opciones.anulados);
  return pedir(`/api/registros?${q}`);
}

export function anularEnServidor(tipo: "conteo" | "no_encontrado", uuid: string): Promise<unknown> {
  const ruta = tipo === "conteo" ? "conteos" : "no-encontrados";
  return pedir(`/api/${ruta}/${encodeURIComponent(uuid)}`, { method: "DELETE" });
}

// Zonas y jornadas

export type EstadoJornada = "abierta" | "en_revision" | "exportada";

export type Jornada = {
  id: number;
  sucursal_id: number;
  nombre: string;
  estado: EstadoJornada;
  creada_en: string; // UTC
  cerrada_en: string | null; // UTC, cuándo pasó a revisión
  exportada_en: string | null;
};

export type Responsable = { id: number; nombre: string };

export type ZonaDeJornada = {
  zona_id: number;
  nombre: string;
  // Personas asignadas. Puede faltar en una jornada guardada en el celular por una versión anterior.
  responsables?: Responsable[];
  usuario_id: number | null; // el primero de los asignados (versión anterior)
  usuario: string | null;
  ronda: number;
  ronda_desde: string;
  cerrada_en: string | null;
};

export function obtenerJornadaActiva(sucursalId: number): Promise<{ jornada: Jornada | null; zonas: ZonaDeJornada[] }> {
  return pedir(`/api/jornada-activa?sucursal_id=${sucursalId}`);
}

export type AccionZona = "cerrar" | "reabrir" | "asignar";

export function accionZona(jornadaId: number, zonaId: number, accion: AccionZona, usuarioIds: number[] = []) {
  return pedir(
    `/api/jornadas/${jornadaId}/zonas/${zonaId}/${accion}`,
    accion === "asignar" ? json({ usuario_ids: usuarioIds }) : { method: "POST" },
  );
}

// Personas asignadas a una zona, aunque la jornada se haya guardado con la versión anterior.
export function responsablesDe(z: ZonaDeJornada): Responsable[] {
  if (z.responsables) return z.responsables;
  return z.usuario_id ? [{ id: z.usuario_id, nombre: z.usuario ?? "" }] : [];
}

export type Zona = { id: number; nombre: string };

export function obtenerZonas(sucursalId: number): Promise<Zona[]> {
  return pedir(`/api/zonas?sucursal_id=${sucursalId}`);
}

export function crearZona(sucursalId: number, nombre: string): Promise<Zona> {
  return pedir("/api/zonas", json({ sucursal_id: sucursalId, nombre }));
}

export function renombrarZona(id: number, nombre: string): Promise<Zona> {
  return pedir(`/api/zonas/${id}`, { ...json({ nombre }), method: "PATCH" });
}

export function bajaZona(id: number): Promise<unknown> {
  return pedir(`/api/zonas/${id}`, { method: "DELETE" });
}

export function obtenerJornadas(sucursalId: number): Promise<Jornada[]> {
  return pedir(`/api/jornadas?sucursal_id=${sucursalId}`);
}

export function crearJornada(datos: {
  sucursal_id: number;
  nombre: string;
  zonas: { zona_id: number; usuario_ids: number[] }[];
}): Promise<Jornada> {
  return pedir("/api/jornadas", json(datos));
}

export function agregarZonaAJornada(jornadaId: number, zonaId: number, usuarioIds: number[] = []): Promise<unknown> {
  return pedir(`/api/jornadas/${jornadaId}/zonas`, json({ zona_id: zonaId, usuario_ids: usuarioIds }));
}

export function cambiarEstadoJornada(jornadaId: number, estado: EstadoJornada): Promise<Jornada> {
  return pedir(`/api/jornadas/${jornadaId}/estado`, json({ estado }));
}

export type ZonaTablero = ZonaDeJornada & {
  conteos: number;
  productos: number;
  personas: string[];
  ultimo: string | null;
};

// Listado de una zona para descargar o imprimir (el empleado, con la zona cerrada).
export function obtenerListadoZona(jornadaId: number, zonaId: number): Promise<ListadoZona> {
  return pedir(`/api/jornadas/${jornadaId}/zonas/${zonaId}/listado`);
}

export function obtenerTablero(jornadaId: number): Promise<{ jornada: Jornada; zonas: ZonaTablero[]; no_encontrados: number }> {
  return pedir(`/api/jornadas/${jornadaId}/tablero`);
}

// Usuarios (administración)

export type UsuarioAdmin = Usuario & {
  activo: number; // 1 activo, 0 dado de baja
  bloqueado_hasta?: string | null; // UTC, si está bloqueado por PIN incorrecto
};

export function obtenerUsuarios(todos = false): Promise<UsuarioAdmin[]> {
  return pedir(`/api/usuarios${todos ? "?todos=1" : ""}`);
}

export function crearUsuario(datos: {
  usuario: string;
  nombre: string;
  pin: string;
  rol: "empleado" | "admin";
  sucursal_id: number | null;
}): Promise<UsuarioAdmin> {
  return pedir("/api/usuarios", json(datos));
}

export function editarUsuario(
  id: number,
  cambios: Partial<{ nombre: string; pin: string; rol: "empleado" | "admin"; sucursal_id: number | null; activo: boolean; desbloquear: boolean }>,
): Promise<UsuarioAdmin> {
  return pedir(`/api/usuarios/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cambios),
  });
}

// Catálogo y existencias de Startsoft (administración)

export type ProductoImportado = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  categoria: string | null;
  codigo_barras: string | null;
  impuesto: number | null;
  costo: number | null;
  precio: number | null;
};

export function importarProductosLote(productos: ProductoImportado[]): Promise<{ procesados: number }> {
  return pedir("/api/productos/importar", json({ productos }));
}

export function obtenerEstadoCatalogo(): Promise<{ productos: number; con_barras: number; sin_costo: number }> {
  return pedir("/api/catalogo/estado");
}

export function subirExistenciasLote(
  sucursalId: number,
  filas: { codigo: string; cantidad: number }[],
  reemplazar: boolean,
): Promise<{ procesadas: number }> {
  return pedir("/api/existencias", json({ sucursal_id: sucursalId, filas, reemplazar }));
}

export function obtenerEstadoExistencias(
  sucursalId: number,
): Promise<{ productos: number; actualizado_en: string | null; desconocidos: number | null }> {
  return pedir(`/api/existencias/estado?sucursal_id=${sucursalId}`);
}

// Costos

export type CostoProducto = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  costo_startsoft: number | null;
  costo_corregido: number | null;
  costo_corregido_en: string | null;
  corregido_por: string | null;
  precio_venta: number | null;
};

export function obtenerCostos(filtro: { jornadaId: number; soloFaltantes?: boolean } | { q: string }): Promise<CostoProducto[]> {
  const q =
    "q" in filtro
      ? new URLSearchParams({ q: filtro.q })
      : new URLSearchParams({ jornada_id: String(filtro.jornadaId), ...(filtro.soloFaltantes ? { solo_faltantes: "1" } : {}) });
  return pedir(`/api/costos?${q}`);
}

export function corregirCosto(codigo: string, costo: number | null): Promise<unknown> {
  return pedir(`/api/productos/${encodeURIComponent(codigo)}/costo`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ costo }),
  });
}

// Con stock en Startsoft y sin contar en la jornada.
export function obtenerSinContar(
  jornadaId: number,
): Promise<{ codigo: string; nombre: string; unidad: string | null; sistema: number }[]> {
  return pedir(`/api/jornadas/${jornadaId}/sin-contar`);
}

import { aleatorioHex, hashPin, iguales, PIN_VALIDO, sha256 } from "./pin";

type Producto = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  categoria: string | null;
  impuesto: number | null;
  costo: number | null;
  precio_venta: number | null;
};

const COLUMNAS_PRODUCTO = "codigo, nombre, unidad, categoria, impuesto, costo, precio_venta";

type Usuario = {
  id: number;
  usuario: string;
  nombre: string;
  rol: "empleado" | "admin";
  sucursal_id: number | null;
};

const COLUMNAS_USUARIO = "id, usuario, nombre, rol, sucursal_id";

const DIAS_SESION = 30;
const INTENTOS_PERMITIDOS = 5;
const MINUTOS_BLOQUEO = 15;

const FECHA_HORA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fecha y hora UTC en el formato de las columnas creado_en ("YYYY-MM-DD HH:MM:SS").
function utc(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

function error(mensaje: string, status: number): Response {
  return Response.json({ error: mensaje }, { status });
}

function esNumero(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

async function leerJson(request: Request): Promise<Record<string, unknown> | Response> {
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
function validarCreadoEn(v: unknown): string | null | { error: string } {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !FECHA_HORA.test(v) || isNaN(Date.parse(`${v.replace(" ", "T")}Z`))) {
    return { error: "creado_en debe tener formato YYYY-MM-DD HH:MM:SS (UTC)." };
  }
  return v > utc(new Date(Date.now() + 5 * 60_000)) ? null : v;
}

function validarUuid(v: unknown, obligatorio: boolean): string | null | { error: string } {
  if (v === undefined || v === null) return obligatorio ? { error: "uuid es obligatorio." } : null;
  if (typeof v !== "string" || !UUID.test(v)) return { error: "uuid debe ser un UUID." };
  return v.toLowerCase();
}

function esError(v: unknown): v is { error: string } {
  return typeof v === "object" && v !== null && "error" in v;
}

// Sesión

async function usuarioDeSesion(request: Request, env: Env): Promise<Usuario | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  if (!token) return null;
  return env.DB.prepare(
    `SELECT u.id, u.usuario, u.nombre, u.rol, u.sucursal_id
       FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = ? AND s.expira_en > ? AND u.activo = 1`
  )
    .bind(await sha256(token.toLowerCase()), utc(new Date()))
    .first<Usuario>();
}

async function iniciarSesion(request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const nombreUsuario = typeof b.usuario === "string" ? b.usuario.trim() : "";
  const pin = typeof b.pin === "string" ? b.pin.trim() : "";
  if (!nombreUsuario || !PIN_VALIDO.test(pin)) {
    return error("Ingresá tu usuario y un PIN de 4 a 6 números.", 400);
  }

  const fila = await env.DB.prepare(
    `SELECT ${COLUMNAS_USUARIO}, pin_hash, pin_sal, bloqueado_hasta, intentos_fallidos
       FROM usuarios WHERE usuario = ? AND activo = 1`
  )
    .bind(nombreUsuario)
    .first<Usuario & { pin_hash: string; pin_sal: string; bloqueado_hasta: string | null; intentos_fallidos: number }>();

  const ahora = new Date();
  const incorrecto = () => error("Usuario o PIN incorrecto.", 401);

  if (!fila) {
    // Se calcula igual un hash para que la demora no revele si el usuario existe.
    await hashPin(pin, "00".repeat(16));
    return incorrecto();
  }
  if (fila.bloqueado_hasta && fila.bloqueado_hasta > utc(ahora)) {
    const minutos = Math.ceil((Date.parse(`${fila.bloqueado_hasta.replace(" ", "T")}Z`) - ahora.getTime()) / 60_000);
    return error(
      `Demasiados intentos con PIN incorrecto. Probá de nuevo en ${minutos} ${minutos === 1 ? "minuto" : "minutos"} o pedí a administración que te lo desbloquee.`,
      429,
    );
  }

  if (!iguales(await hashPin(pin, fila.pin_sal), fila.pin_hash)) {
    const intentos = fila.intentos_fallidos + 1;
    const bloquear = intentos >= INTENTOS_PERMITIDOS;
    await env.DB.prepare("UPDATE usuarios SET intentos_fallidos = ?, bloqueado_hasta = ? WHERE id = ?")
      .bind(
        bloquear ? 0 : intentos,
        bloquear ? utc(new Date(ahora.getTime() + MINUTOS_BLOQUEO * 60_000)) : null,
        fila.id,
      )
      .run();
    return incorrecto();
  }

  const token = aleatorioHex(32);
  const expira = new Date(ahora.getTime() + DIAS_SESION * 86_400_000);
  await env.DB.batch([
    env.DB.prepare("UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?").bind(fila.id),
    env.DB.prepare("DELETE FROM sesiones WHERE expira_en <= ?").bind(utc(ahora)),
    env.DB.prepare("INSERT INTO sesiones (token_hash, usuario_id, expira_en) VALUES (?, ?, ?)")
      .bind(await sha256(token), fila.id, utc(expira)),
  ]);

  const usuario: Usuario = {
    id: fila.id, usuario: fila.usuario, nombre: fila.nombre, rol: fila.rol, sucursal_id: fila.sucursal_id,
  };
  return Response.json({ token, usuario }, { status: 201 });
}

async function cerrarSesion(request: Request, env: Env): Promise<Response> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  if (token) {
    await env.DB.prepare("DELETE FROM sesiones WHERE token_hash = ?").bind(await sha256(token.toLowerCase())).run();
  }
  return new Response(null, { status: 204 });
}

// Productos y conteos

function buscarProducto(env: Env, codigo: string): Promise<Producto | null> {
  return env.DB.prepare(`SELECT ${COLUMNAS_PRODUCTO} FROM productos WHERE codigo = ?`)
    .bind(codigo)
    .first<Producto>();
}

async function existeSucursal(env: Env, id: unknown): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  return (await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(id).first()) !== null;
}

async function crearConteo(request: Request, env: Env, usuario: Usuario): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;

  if (!Number.isInteger(b.sucursal_id)) {
    return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  }
  if (typeof b.producto_codigo !== "string" || b.producto_codigo.trim() === "") {
    return error("producto_codigo es obligatorio.", 400);
  }
  if (!esNumero(b.cantidad) || b.cantidad < 0) {
    return error("cantidad es obligatoria y debe ser un número mayor o igual a 0.", 400);
  }
  if (b.costo !== undefined && b.costo !== null && (!esNumero(b.costo) || b.costo < 0)) {
    return error("costo debe ser un número mayor o igual a 0.", 400);
  }
  const uuid = validarUuid(b.uuid, false);
  if (esError(uuid)) return error(uuid.error, 400);
  const creadoEn = validarCreadoEn(b.creado_en);
  if (esError(creadoEn)) return error(creadoEn.error, 400);

  const codigo = b.producto_codigo.trim();
  const [haySucursal, producto] = await Promise.all([existeSucursal(env, b.sucursal_id), buscarProducto(env, codigo)]);
  if (!haySucursal) return error(`No existe la sucursal ${b.sucursal_id}.`, 400);
  if (!producto) return error(`No existe el producto con código ${codigo}.`, 400);

  const COLUMNAS = "id, uuid, sucursal_id, producto_codigo, cantidad, costo, usuario_id, usuario, creado_en";

  // Quién contó sale de la sesión, no de lo que mande el celular.
  // Con uuid repetido (un reenvío) no se inserta nada y se devuelve el conteo ya guardado.
  const creado = await env.DB.prepare(
    `INSERT INTO conteos (sucursal_id, producto_codigo, cantidad, costo, usuario_id, usuario, uuid, creado_en)
     VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(uuid) DO NOTHING
     RETURNING ${COLUMNAS}`
  )
    .bind(b.sucursal_id, codigo, b.cantidad, b.costo ?? null, usuario.id, usuario.nombre, uuid, creadoEn)
    .first();
  if (creado) return Response.json(creado, { status: 201 });

  const existente = await env.DB.prepare(`SELECT ${COLUMNAS} FROM conteos WHERE uuid = ?`).bind(uuid).first();
  return Response.json(existente, { status: 200 });
}

async function crearNoEncontrado(request: Request, env: Env, usuario: Usuario): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;

  const uuid = validarUuid(b.uuid, true);
  if (esError(uuid)) return error(uuid.error, 400);
  if (!Number.isInteger(b.sucursal_id)) {
    return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  }
  if (b.codigo !== undefined && b.codigo !== null && typeof b.codigo !== "string") {
    return error("codigo debe ser texto.", 400);
  }
  if (typeof b.descripcion !== "string" || b.descripcion.trim() === "") {
    return error("descripcion es obligatoria: anotá qué producto es.", 400);
  }
  if (b.descripcion.length > 500) return error("descripcion no puede tener más de 500 caracteres.", 400);
  if (!esNumero(b.cantidad) || b.cantidad < 0) {
    return error("cantidad es obligatoria y debe ser un número mayor o igual a 0.", 400);
  }
  const creadoEn = validarCreadoEn(b.creado_en);
  if (esError(creadoEn)) return error(creadoEn.error, 400);
  if (!(await existeSucursal(env, b.sucursal_id))) return error(`No existe la sucursal ${b.sucursal_id}.`, 400);

  const codigo = typeof b.codigo === "string" && b.codigo.trim() !== "" ? b.codigo.trim().slice(0, 100) : null;
  await env.DB.prepare(
    `INSERT INTO no_encontrados (uuid, sucursal_id, usuario_id, codigo, descripcion, cantidad, creado_en)
     VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(uuid) DO NOTHING`
  )
    .bind(uuid, b.sucursal_id, usuario.id, codigo, b.descripcion.trim(), b.cantidad, creadoEn)
    .run();
  return Response.json({ uuid }, { status: 201 });
}

// Consultas de administración: sucursal y rango [desde, hasta) en UTC, igual que
// creado_en, así el cliente decide qué es "un día" según su zona horaria.
async function leerRango(url: URL, env: Env): Promise<{ sucursalId: number; desde: string; hasta: string } | Response> {
  const sucursalId = Number(url.searchParams.get("sucursal_id"));
  const desde = url.searchParams.get("desde") ?? "";
  const hasta = url.searchParams.get("hasta") ?? "";

  if (!Number.isInteger(sucursalId) || sucursalId <= 0) {
    return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  }
  if (!FECHA_HORA.test(desde) || !FECHA_HORA.test(hasta)) {
    return error("desde y hasta son obligatorios, con formato YYYY-MM-DD HH:MM:SS (UTC).", 400);
  }
  if (desde >= hasta) return error("desde tiene que ser anterior a hasta.", 400);
  if (!(await existeSucursal(env, sucursalId))) return error(`No existe la sucursal ${sucursalId}.`, 400);
  return { sucursalId, desde, hasta };
}

// Suma los conteos de cada producto de una sucursal en el rango.
async function resumen(url: URL, env: Env): Promise<Response> {
  const rango = await leerRango(url, env);
  if (rango instanceof Response) return rango;

  const { results } = await env.DB.prepare(
    `SELECT p.codigo, p.nombre, p.unidad, p.categoria, p.impuesto, p.costo, p.precio_venta,
            ROUND(SUM(c.cantidad), 3) AS cantidad,
            COUNT(*) AS conteos,
            MAX(c.creado_en) AS ultimo
       FROM conteos c
       JOIN productos p ON p.codigo = c.producto_codigo
      WHERE c.sucursal_id = ? AND c.creado_en >= ? AND c.creado_en < ?
      GROUP BY p.codigo
      ORDER BY p.nombre COLLATE NOCASE`
  )
    .bind(rango.sucursalId, rango.desde, rango.hasta)
    .all();
  return Response.json(results);
}

async function listarNoEncontrados(url: URL, env: Env): Promise<Response> {
  const rango = await leerRango(url, env);
  if (rango instanceof Response) return rango;

  const { results } = await env.DB.prepare(
    `SELECT n.id, n.codigo, n.descripcion, n.cantidad, n.creado_en, u.nombre AS usuario
       FROM no_encontrados n
       LEFT JOIN usuarios u ON u.id = n.usuario_id
      WHERE n.sucursal_id = ? AND n.creado_en >= ? AND n.creado_en < ?
      ORDER BY n.creado_en`
  )
    .bind(rango.sucursalId, rango.desde, rango.hasta)
    .all();
  return Response.json(results);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (pathname === "/api/sesion" && method === "POST") return iniciarSesion(request, env);
    if (pathname === "/api/sesion" && method === "DELETE") return cerrarSesion(request, env);

    // Todo lo demás necesita una sesión.
    const usuario = await usuarioDeSesion(request, env);
    if (!usuario) return error("Tu sesión venció o no ingresaste. Entrá de nuevo con tu usuario y PIN.", 401);
    const soloAdmin = () => error("Solo administración puede ver esto.", 403);

    if (pathname === "/api/sesion" && method === "GET") return Response.json(usuario);

    if (pathname === "/api/sucursales" && method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, nombre, codigo_sucursal, codigo_deposito FROM sucursales ORDER BY id"
      ).all();
      return Response.json(results);
    }

    // Catálogo completo, para buscar productos (por código o nombre) en el celular sin conexión.
    if (pathname === "/api/productos" && method === "GET") {
      const { results } = await env.DB.prepare(
        `SELECT ${COLUMNAS_PRODUCTO} FROM productos ORDER BY codigo`
      ).all<Producto>();
      return Response.json(results);
    }

    const matchProducto = pathname.match(/^\/api\/productos\/([^/]+)$/);
    if (matchProducto && method === "GET") {
      let codigo: string;
      try {
        codigo = decodeURIComponent(matchProducto[1]);
      } catch {
        return error("Código de producto inválido.", 400);
      }
      const producto = await buscarProducto(env, codigo);
      if (!producto) return error(`No existe el producto con código ${codigo}.`, 404);
      return Response.json(producto);
    }

    if (pathname === "/api/conteos" && method === "POST") return crearConteo(request, env, usuario);
    if (pathname === "/api/no-encontrados" && method === "POST") return crearNoEncontrado(request, env, usuario);

    if (pathname === "/api/resumen" && method === "GET") {
      return usuario.rol === "admin" ? resumen(url, env) : soloAdmin();
    }
    if (pathname === "/api/no-encontrados" && method === "GET") {
      return usuario.rol === "admin" ? listarNoEncontrados(url, env) : soloAdmin();
    }

    return error("No encontrado", 404);
  },
} satisfies ExportedHandler<Env>;

import { aleatorioHex, hashPin, iguales, PIN_VALIDO, sha256 } from "./pin";
import {
  type Producto, COLUMNAS_PRODUCTO, type Usuario, COLUMNAS_USUARIO, DIAS_SESION, INTENTOS_PERMITIDOS, MINUTOS_BLOQUEO,
  FECHA_HORA, utc, error, esNumero, leerJson, validarCreadoEn, validarUuid, esError, soloAdmin, idEntero,
} from "./comun";
import {
  accionZona, agregarZona, bajaZona, buscarJornada, cambiarEstado, crearJornada, crearZona, jornadaActiva,
  listadoZona, listarJornadas, listarZonas, renombrarZona, tablero, ubicarRegistro,
} from "./jornadas";
import { crearUsuario, editarUsuario, listarUsuarios } from "./usuarios";
import {
  corregirCosto, estadoExistencias, estadoProductos, importarProductos, listarCostos, sinContar, subirExistencias,
} from "./productos";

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

// Por código de Startsoft o, si no hay, por código de barras.
function buscarProducto(env: Env, codigo: string): Promise<Producto | null> {
  return env.DB.prepare(
    `SELECT ${COLUMNAS_PRODUCTO} FROM productos WHERE codigo = ? OR codigo_barras = ? ORDER BY codigo = ? DESC LIMIT 1`
  )
    .bind(codigo, codigo, codigo)
    .first<Producto>();
}

async function existeSucursal(env: Env, id: unknown): Promise<boolean> {
  if (!Number.isInteger(id)) return false;
  return (await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(id).first()) !== null;
}

// Largo máximo del comentario de un conteo (el celular corta en el mismo largo).
const COMENTARIO_MAX = 300;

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
  if (b.comentario !== undefined && b.comentario !== null && typeof b.comentario !== "string") {
    return error("comentario debe ser texto.", 400);
  }
  // Opcional: vacío o solo espacios se guarda como NULL.
  const comentario = typeof b.comentario === "string" ? b.comentario.trim().slice(0, COMENTARIO_MAX) || null : null;
  const uuid = validarUuid(b.uuid, false);
  if (esError(uuid)) return error(uuid.error, 400);
  const creadoEn = validarCreadoEn(b.creado_en);
  if (esError(creadoEn)) return error(creadoEn.error, 400);

  const COLUMNAS =
    "id, uuid, sucursal_id, jornada_id, zona_id, ronda, producto_codigo, cantidad, costo, comentario, usuario_id, usuario, creado_en";

  // Un reenvío (uuid ya guardado) se contesta con lo guardado, aunque la zona ya se
  // haya cerrado después: el conteo había llegado a tiempo.
  if (uuid) {
    const existente = await env.DB.prepare(`SELECT ${COLUMNAS} FROM conteos WHERE uuid = ?`).bind(uuid).first();
    if (existente) return Response.json(existente, { status: 200 });
  }

  const codigo = b.producto_codigo.trim();
  const [haySucursal, producto] = await Promise.all([existeSucursal(env, b.sucursal_id), buscarProducto(env, codigo)]);
  if (!haySucursal) return error(`No existe la sucursal ${b.sucursal_id}.`, 400);
  if (!producto) return error(`No existe el producto con código ${codigo}.`, 400);
  const lugar = await ubicarRegistro(env, b.sucursal_id as number, b.jornada_id, b.zona_id, creadoEn, usuario);
  if (lugar instanceof Response) return lugar;

  // Quién contó sale de la sesión, no de lo que mande el celular.
  const creado = await env.DB.prepare(
    `INSERT INTO conteos (sucursal_id, jornada_id, zona_id, ronda, producto_codigo, cantidad, costo, comentario, usuario_id, usuario, uuid, creado_en)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(uuid) DO NOTHING
     RETURNING ${COLUMNAS}`
  )
    .bind(
      b.sucursal_id, lugar.jornada_id, lugar.zona_id, lugar.ronda, producto.codigo, b.cantidad, b.costo ?? null,
      comentario, usuario.id, usuario.nombre, uuid, creadoEn,
    )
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
  if (await env.DB.prepare("SELECT id FROM no_encontrados WHERE uuid = ?").bind(uuid).first()) {
    return Response.json({ uuid }, { status: 200 }); // reenvío
  }
  if (!(await existeSucursal(env, b.sucursal_id))) return error(`No existe la sucursal ${b.sucursal_id}.`, 400);
  const lugar = await ubicarRegistro(env, b.sucursal_id as number, b.jornada_id, b.zona_id, creadoEn, usuario);
  if (lugar instanceof Response) return lugar;

  const codigo = typeof b.codigo === "string" && b.codigo.trim() !== "" ? b.codigo.trim().slice(0, 100) : null;
  await env.DB.prepare(
    `INSERT INTO no_encontrados (uuid, sucursal_id, jornada_id, zona_id, ronda, usuario_id, codigo, descripcion, cantidad, creado_en)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(uuid) DO NOTHING`
  )
    .bind(
      uuid, b.sucursal_id, lugar.jornada_id, lugar.zona_id, lugar.ronda, usuario.id, codigo, b.descripcion.trim(),
      b.cantidad, creadoEn,
    )
    .run();
  return Response.json({ uuid }, { status: 201 });
}


// Lo que vale de una jornada: registros sin anular de la ronda actual de su zona.
const VIGENTE = (t: string) =>
  `JOIN jornada_zonas jz ON jz.jornada_id = ${t}.jornada_id AND jz.zona_id = ${t}.zona_id AND jz.ronda = ${t}.ronda`;

async function leerJornada(url: URL, env: Env) {
  const id = idEntero(url.searchParams.get("jornada_id"));
  if (!id) return error("jornada_id es obligatorio y debe ser un número entero.", 400);
  return (await buscarJornada(env, id)) ?? error("No existe esa jornada.", 404);
}

// Suma lo contado de cada producto en una jornada (para el resumen y el Excel).
async function resumen(url: URL, env: Env): Promise<Response> {
  const jornada = await leerJornada(url, env);
  if (jornada instanceof Response) return jornada;

  const { results } = await env.DB.prepare(
    `SELECT p.codigo, p.nombre, p.unidad, p.categoria, p.impuesto, p.precio_venta,
            COALESCE(p.costo_corregido, p.costo) AS costo,
            p.costo_corregido IS NOT NULL AS costo_corregido,
            ROUND(SUM(c.cantidad), 3) AS cantidad,
            COUNT(*) AS conteos,
            COUNT(DISTINCT c.zona_id) AS zonas,
            COUNT(c.comentario) AS comentarios,
            MAX(c.creado_en) AS ultimo,
            e.cantidad AS sistema
       FROM conteos c
       ${VIGENTE("c")}
       JOIN productos p ON p.codigo = c.producto_codigo
       LEFT JOIN existencias e ON e.sucursal_id = ? AND e.producto_codigo = p.codigo
      WHERE c.jornada_id = ? AND c.anulado_en IS NULL
      GROUP BY p.codigo
      ORDER BY p.nombre COLLATE NOCASE`
  )
    .bind(jornada.sucursal_id, jornada.id)
    .all();
  return Response.json(results);
}

async function listarNoEncontrados(url: URL, env: Env): Promise<Response> {
  const jornada = await leerJornada(url, env);
  if (jornada instanceof Response) return jornada;

  const { results } = await env.DB.prepare(
    `SELECT n.id, n.uuid, n.codigo, n.descripcion, n.cantidad, n.creado_en, u.nombre AS usuario, z.nombre AS zona
       FROM no_encontrados n
       ${VIGENTE("n")}
       LEFT JOIN usuarios u ON u.id = n.usuario_id
       LEFT JOIN zonas z ON z.id = n.zona_id
      WHERE n.jornada_id = ? AND n.anulado_en IS NULL
      ORDER BY n.creado_en`
  )
    .bind(jornada.id)
    .all();
  return Response.json(results);
}

// Sucursal y rango [desde, hasta) en UTC, igual que creado_en, así el cliente decide
// qué es "un día" según su zona horaria.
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

// Conteos y no encontrados uno por uno (sin anular), del más nuevo al más viejo.
// Con jornada_id: lo que vale en esa jornada (ronda actual de cada zona); si no, un
// rango de fechas de una sucursal. Un empleado solo ve lo suyo; administración ve lo
// de todos, o solo lo suyo con solo_mios=1. Con producto_codigo, solo los conteos de
// ese producto.
async function listarRegistros(url: URL, env: Env, usuario: Usuario): Promise<Response> {
  const soloMios = usuario.rol !== "admin" || url.searchParams.get("solo_mios") === "1";
  // Historial de anulados, solo para administración: "incluir" los suma a lo vigente, "solo" trae nada más que esos.
  const anulados = usuario.rol === "admin" ? url.searchParams.get("anulados") : null;
  const filtroAnulados = (t: string) =>
    anulados === "solo" ? ` AND ${t}.anulado_en IS NOT NULL` : anulados === "incluir" ? "" : ` AND ${t}.anulado_en IS NULL`;
  const producto = url.searchParams.get("producto_codigo")?.trim() || null;

  let ambito: (t: string) => { join: string; where: string; params: unknown[] };
  if (url.searchParams.has("jornada_id")) {
    const jornada = await leerJornada(url, env);
    if (jornada instanceof Response) return jornada;
    ambito = (t) => ({ join: VIGENTE(t), where: `${t}.jornada_id = ?`, params: [jornada.id] });
  } else {
    const rango = await leerRango(url, env);
    if (rango instanceof Response) return rango;
    // Lo reemplazado por un reconteo (ronda anterior de su zona) no se muestra.
    ambito = (t) => ({
      join: `LEFT JOIN jornada_zonas jz ON jz.jornada_id = ${t}.jornada_id AND jz.zona_id = ${t}.zona_id`,
      where: `${t}.sucursal_id = ? AND ${t}.creado_en >= ? AND ${t}.creado_en < ? AND (${t}.jornada_id IS NULL OR ${t}.ronda = jz.ronda)`,
      params: [rango.sucursalId, rango.desde, rango.hasta],
    });
  }
  const parte = (t: string, extra: string, extraParams: unknown[]) => {
    const a = ambito(t);
    return {
      join: a.join,
      where: `${a.where}${filtroAnulados(t)}${soloMios ? ` AND ${t}.usuario_id = ?` : ""}${extra}`,
      params: [...a.params, ...(soloMios ? [usuario.id] : []), ...extraParams],
    };
  };
  const pc = parte("c", producto ? " AND c.producto_codigo = ?" : "", producto ? [producto] : []);
  const pn = parte("n", "", []);

  const conteos =
    `SELECT 'conteo' AS tipo, c.id, c.uuid, c.producto_codigo AS codigo, p.nombre, p.unidad, c.cantidad, c.comentario,
            c.creado_en, c.usuario_id, COALESCE(u.nombre, c.usuario) AS usuario, z.nombre AS zona,
            c.zona_id, j.estado AS estado_jornada, jz.cerrada_en AS zona_cerrada_en,
            c.anulado_en, ua.nombre AS anulado_por
       FROM conteos c
       ${pc.join}
       LEFT JOIN jornadas j ON j.id = c.jornada_id
       LEFT JOIN usuarios ua ON ua.id = c.anulado_por
       JOIN productos p ON p.codigo = c.producto_codigo
       LEFT JOIN usuarios u ON u.id = c.usuario_id
       LEFT JOIN zonas z ON z.id = c.zona_id
      WHERE ${pc.where}`;
  const noEncontrados =
    `SELECT 'no_encontrado' AS tipo, n.id, n.uuid, n.codigo, n.descripcion AS nombre, NULL AS unidad, n.cantidad, NULL AS comentario,
            n.creado_en, n.usuario_id, u.nombre AS usuario, z.nombre AS zona,
            n.zona_id, j.estado AS estado_jornada, jz.cerrada_en AS zona_cerrada_en,
            n.anulado_en, ua.nombre AS anulado_por
       FROM no_encontrados n
       ${pn.join}
       LEFT JOIN jornadas j ON j.id = n.jornada_id
       LEFT JOIN usuarios ua ON ua.id = n.anulado_por
       LEFT JOIN usuarios u ON u.id = n.usuario_id
       LEFT JOIN zonas z ON z.id = n.zona_id
      WHERE ${pn.where}`;

  const orden = "ORDER BY creado_en DESC, id DESC";
  const consulta = producto
    ? env.DB.prepare(`SELECT * FROM (${conteos}) ${orden}`).bind(...pc.params)
    : env.DB.prepare(`SELECT * FROM (${conteos} UNION ALL ${noEncontrados}) ${orden}`)
      .bind(...pc.params, ...pn.params);
  const { results } = await consulta.all();
  return Response.json(results);
}

// Anula un conteo o un no encontrado por su uuid. Reglas (las mismas que aplica el celular, en src/util.ts):
// - mientras la jornada está abierta y la zona también, cada uno anula lo suyo y administración, cualquiera;
// - con la zona cerrada, solo administración;
// - con la jornada cerrada (en revisión o exportada), nadie: hay que volver a abrirla.
// Los registros anteriores a las jornadas siguen la primera regla. Anular dos veces no cambia nada.
async function anular(tabla: "conteos" | "no_encontrados", clave: string, env: Env, usuario: Usuario): Promise<Response> {
  const uuid = validarUuid(clave, true);
  if (esError(uuid)) return error(uuid.error, 400);
  const fila = await env.DB.prepare(
    `SELECT t.id, t.usuario_id, t.anulado_en, j.estado AS estado_jornada, jz.cerrada_en AS zona_cerrada_en
       FROM ${tabla} t
       LEFT JOIN jornadas j ON j.id = t.jornada_id
       LEFT JOIN jornada_zonas jz ON jz.jornada_id = t.jornada_id AND jz.zona_id = t.zona_id
      WHERE t.uuid = ?`
  )
    .bind(uuid)
    .first<{
      id: number;
      usuario_id: number | null;
      anulado_en: string | null;
      estado_jornada: string | null;
      zona_cerrada_en: string | null;
    }>();
  const que = tabla === "conteos" ? "el conteo" : "el registro de producto no encontrado";
  if (!fila) return error(`No existe ${que} que querés anular.`, 404);
  const admin = usuario.rol === "admin";
  if (!admin && fila.usuario_id !== usuario.id) {
    return error(`Solo podés anular lo que cargaste vos. Pedí a administración que anule ${que}.`, 403);
  }
  if (fila.anulado_en) return Response.json({ uuid, anulado: true });
  if (fila.estado_jornada === "exportada") {
    return error("La jornada ya se cerró definitivamente: no se puede anular.", 409);
  }
  if (fila.estado_jornada === "en_revision") {
    return error(
      admin
        ? "La jornada está cerrada (en revisión): para anular, volvé a abrirla en la pestaña Jornada."
        : "La jornada ya se cerró: no se puede anular.",
      409
    );
  }
  if (fila.zona_cerrada_en && !admin) {
    return error(`La zona ya se cerró: solo administración puede anular ${que}.`, 403);
  }
  await env.DB.prepare(`UPDATE ${tabla} SET anulado_en = datetime('now'), anulado_por = ? WHERE id = ? AND anulado_en IS NULL`)
    .bind(usuario.id, fila.id)
    .run();
  return Response.json({ uuid, anulado: true });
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

    if (pathname === "/api/registros" && method === "GET") return listarRegistros(url, env, usuario);

    const matchAnular = pathname.match(/^\/api\/(conteos|no-encontrados)\/([^/]+)$/);
    if (matchAnular && method === "DELETE") {
      return anular(matchAnular[1] === "conteos" ? "conteos" : "no_encontrados", matchAnular[2], env, usuario);
    }

    // Zonas y jornadas
    if (pathname === "/api/jornada-activa" && method === "GET") return jornadaActiva(url, env, usuario);

    const matchJornada = pathname.match(/^\/api\/jornadas\/(\d+)(\/.*)?$/);
    if (matchJornada) {
      const jornada = await buscarJornada(env, Number(matchJornada[1]));
      if (!jornada) return error("No existe esa jornada.", 404);
      const resto = matchJornada[2] ?? "";
      const matchZona = resto.match(/^\/zonas\/(\d+)\/(cerrar|reabrir|asignar)$/);
      if (matchZona && method === "POST") {
        return accionZona(jornada, Number(matchZona[1]), matchZona[2], request, env, usuario);
      }
      const matchListado = resto.match(/^\/zonas\/(\d+)\/listado$/);
      if (matchListado && method === "GET") return listadoZona(jornada, Number(matchListado[1]), env, usuario);
      if (usuario.rol !== "admin") return soloAdmin();
      if (resto === "/tablero" && method === "GET") return tablero(jornada, env);
      if (resto === "/sin-contar" && method === "GET") return sinContar(jornada.id, jornada.sucursal_id, env);
      if (resto === "/estado" && method === "POST") return cambiarEstado(jornada, request, env);
      if (resto === "/zonas" && method === "POST") return agregarZona(jornada, request, env);
      return error("No encontrado", 404);
    }

    if (
      usuario.rol !== "admin" &&
      (/^\/api\/(zonas|jornadas|usuarios|costos|existencias|catalogo)(\/|$)/.test(pathname) ||
        /^\/api\/productos\/(importar|[^/]+\/costo)$/.test(pathname))
    ) {
      return soloAdmin();
    }
    if (usuario.rol === "admin") {
      if (pathname === "/api/zonas" && method === "GET") return listarZonas(url, env);
      if (pathname === "/api/zonas" && method === "POST") return crearZona(request, env);
      const matchBaja = pathname.match(/^\/api\/zonas\/(\d+)$/);
      if (matchBaja && method === "DELETE") return bajaZona(Number(matchBaja[1]), env);
      if (matchBaja && method === "PATCH") return renombrarZona(Number(matchBaja[1]), request, env);
      if (pathname === "/api/jornadas" && method === "GET") return listarJornadas(url, env);
      if (pathname === "/api/jornadas" && method === "POST") return crearJornada(request, env, usuario);
      if (pathname === "/api/productos/importar" && method === "POST") return importarProductos(request, env);
      if (pathname === "/api/catalogo/estado" && method === "GET") return estadoProductos(env);
      const matchCosto = pathname.match(/^\/api\/productos\/([^/]+)\/costo$/);
      if (matchCosto && method === "PUT") return corregirCosto(decodeURIComponent(matchCosto[1]), request, env, usuario);
      if (pathname === "/api/costos" && method === "GET") return listarCostos(url, env);
      if (pathname === "/api/existencias" && method === "POST") return subirExistencias(request, env);
      if (pathname === "/api/existencias/estado" && method === "GET") return estadoExistencias(url, env);
      if (pathname === "/api/usuarios" && method === "GET") return listarUsuarios(url, env);
      if (pathname === "/api/usuarios" && method === "POST") return crearUsuario(request, env);
      const matchUsuario = pathname.match(/^\/api\/usuarios\/(\d+)$/);
      if (matchUsuario && method === "PATCH") return editarUsuario(Number(matchUsuario[1]), request, env, usuario);
    }

    if (pathname === "/api/resumen" && method === "GET") {
      return usuario.rol === "admin" ? resumen(url, env) : soloAdmin();
    }
    if (pathname === "/api/no-encontrados" && method === "GET") {
      return usuario.rol === "admin" ? listarNoEncontrados(url, env) : soloAdmin();
    }

    return error("No encontrado", 404);
  },
} satisfies ExportedHandler<Env>;

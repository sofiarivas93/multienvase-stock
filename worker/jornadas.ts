// Zonas, jornadas de conteo y tablero de avance.
//
// Una sucursal tiene a lo sumo una jornada activa (abierta o en revisión). Cada zona
// de la jornada tiene una ronda y solo suman los conteos de la ronda actual. La opción de
// recontar (subir la ronda) se quitó: hoy la ronda no cambia, pero las jornadas que se
// recontaron antes siguen sumando solo su última ronda.
import { error, idEntero, leerJson, soloAdmin, utc, type Usuario } from "./comun";

export type Jornada = {
  id: number;
  sucursal_id: number;
  nombre: string;
  estado: "abierta" | "en_revision" | "exportada";
  creada_en: string;
  cerrada_en: string | null;
  exportada_en: string | null;
};

const COLUMNAS_JORNADA = "id, sucursal_id, nombre, estado, creada_en, cerrada_en, exportada_en";

type Responsable = { id: number; nombre: string };

type ZonaDeJornada = {
  zona_id: number;
  nombre: string;
  responsables: Responsable[]; // personas asignadas (puede haber varias)
  // Para celulares con la versión anterior de la app: el primero y todos los nombres.
  usuario_id: number | null;
  usuario: string | null;
  ronda: number;
  ronda_desde: string;
  cerrada_en: string | null;
};

// Hora "HH:MM" para mensajes (UTC-3, Paraguay).
function horaPy(utcTexto: string): string {
  const d = new Date(Date.parse(`${utcTexto.replace(" ", "T")}Z`) - 3 * 3_600_000);
  return d.toISOString().slice(11, 16);
}

export function buscarJornada(env: Env, id: number): Promise<Jornada | null> {
  return env.DB.prepare(`SELECT ${COLUMNAS_JORNADA} FROM jornadas WHERE id = ?`).bind(id).first<Jornada>();
}

async function zonasDeJornada(env: Env, jornadaId: number): Promise<ZonaDeJornada[]> {
  const [zonas, asignados] = await env.DB.batch([
    env.DB.prepare(
      `SELECT jz.zona_id, z.nombre, jz.ronda, jz.ronda_desde, jz.cerrada_en
         FROM jornada_zonas jz
         JOIN zonas z ON z.id = jz.zona_id
        WHERE jz.jornada_id = ?
        ORDER BY z.nombre COLLATE NOCASE`
    ).bind(jornadaId),
    env.DB.prepare(
      `SELECT a.zona_id, u.id, u.nombre
         FROM jornada_zona_usuarios a
         JOIN usuarios u ON u.id = a.usuario_id
        WHERE a.jornada_id = ?
        ORDER BY u.nombre COLLATE NOCASE`
    ).bind(jornadaId),
  ]);
  const porZona = new Map<number, Responsable[]>();
  for (const a of asignados.results as (Responsable & { zona_id: number })[]) {
    porZona.set(a.zona_id, [...(porZona.get(a.zona_id) ?? []), { id: a.id, nombre: a.nombre }]);
  }
  return (zonas.results as Omit<ZonaDeJornada, "responsables" | "usuario_id" | "usuario">[]).map((z) => {
    const responsables = porZona.get(z.zona_id) ?? [];
    return {
      ...z,
      responsables,
      usuario_id: responsables[0]?.id ?? null,
      usuario: responsables.length ? responsables.map((r) => r.nombre).join(", ") : null,
    };
  });
}

// Un empleado solo trabaja en las zonas que tiene asignadas; administración, en todas.
const ZONA_NO_ASIGNADA = "Esa zona no está asignada a vos. Pedile a administración que te la asigne.";

async function puedeUsarZona(env: Env, jornadaId: number, zonaId: number, usuario: Usuario): Promise<boolean> {
  if (usuario.rol === "admin") return true;
  return !!(await env.DB.prepare(
    "SELECT 1 FROM jornada_zona_usuarios WHERE jornada_id = ? AND zona_id = ? AND usuario_id = ?"
  ).bind(jornadaId, zonaId, usuario.id).first());
}

// GET /api/jornada-activa?sucursal_id=: la jornada abierta o en revisión de la
// sucursal y sus zonas (al empleado, solo las suyas). El celular la guarda para poder
// contar sin conexión.
export async function jornadaActiva(url: URL, env: Env, usuario: Usuario): Promise<Response> {
  const sucursalId = idEntero(url.searchParams.get("sucursal_id"));
  if (!sucursalId) return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  const jornada = await env.DB.prepare(
    `SELECT ${COLUMNAS_JORNADA} FROM jornadas WHERE sucursal_id = ? AND estado <> 'exportada'`
  )
    .bind(sucursalId)
    .first<Jornada>();
  const zonas = jornada ? await zonasDeJornada(env, jornada.id) : [];
  return Response.json({
    jornada,
    zonas: usuario.rol === "admin" ? zonas : zonas.filter((z) => z.responsables.some((r) => r.id === usuario.id)),
  });
}

// Valida dónde va un conteo o un no encontrado y decide su ronda. Devuelve un
// Response de error si no se puede aceptar.
export async function ubicarRegistro(
  env: Env,
  sucursalId: number,
  jornadaIdCrudo: unknown,
  zonaIdCrudo: unknown,
  creadoEn: string | null,
  usuario: Usuario,
): Promise<{ jornada_id: number; zona_id: number; ronda: number } | Response> {
  const jornadaId = idEntero(jornadaIdCrudo);
  const zonaId = idEntero(zonaIdCrudo);
  if (!jornadaId || !zonaId) {
    return error("Elegí la zona donde estás contando. Si no aparece ninguna, pedí a administración que abra la jornada.", 400);
  }
  const jornada = await buscarJornada(env, jornadaId);
  if (!jornada || jornada.sucursal_id !== sucursalId) return error("La jornada no es de esta sucursal.", 400);

  const momento = creadoEn ?? utc(new Date());
  // ¿Se hizo después del corte? Sin hora del celular, el registro es de ahora: si el
  // corte ya existe, es posterior (aunque sea del mismo segundo).
  const despuesDe = (corte: string) => creadoEn === null || momento > corte;
  if (jornada.estado === "exportada") {
    return error(`La jornada «${jornada.nombre}» ya se cerró definitivamente: no se le pueden agregar conteos.`, 409);
  }
  if (jornada.estado === "en_revision" && jornada.cerrada_en && despuesDe(jornada.cerrada_en)) {
    return error(
      `La jornada «${jornada.nombre}» se cerró a las ${horaPy(jornada.cerrada_en)} y este registro es posterior. Si falta contar algo, pedí a administración que la reabra.`,
      409,
    );
  }

  const jz = await env.DB.prepare(
    `SELECT jz.ronda, jz.ronda_desde, jz.cerrada_en, z.nombre
       FROM jornada_zonas jz JOIN zonas z ON z.id = jz.zona_id
      WHERE jz.jornada_id = ? AND jz.zona_id = ?`
  )
    .bind(jornadaId, zonaId)
    .first<{ ronda: number; ronda_desde: string; cerrada_en: string | null; nombre: string }>();
  if (!jz) return error("Esa zona no es parte de la jornada.", 400);
  if (!(await puedeUsarZona(env, jornadaId, zonaId, usuario))) return error(ZONA_NO_ASIGNADA, 403);
  if (jz.cerrada_en && despuesDe(jz.cerrada_en)) {
    return error(
      `La zona «${jz.nombre}» se cerró a las ${horaPy(jz.cerrada_en)}. Si falta contar algo, pedí a administración que la reabra.`,
      409,
    );
  }
  // Contado antes de que empezara el reconteo: queda en la ronda anterior.
  const ronda = momento >= jz.ronda_desde ? jz.ronda : jz.ronda - 1;
  return { jornada_id: jornadaId, zona_id: zonaId, ronda };
}

// Zonas de una sucursal (administración)

export async function listarZonas(url: URL, env: Env): Promise<Response> {
  const sucursalId = idEntero(url.searchParams.get("sucursal_id"));
  if (!sucursalId) return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  const { results } = await env.DB.prepare(
    "SELECT id, nombre FROM zonas WHERE sucursal_id = ? AND activa = 1 ORDER BY nombre COLLATE NOCASE"
  )
    .bind(sucursalId)
    .all();
  return Response.json(results);
}

// Nombre de zona o jornada como se guarda: sin caracteres invisibles (los que suelen venir al
// copiar y pegar, como U+2060 o U+200B, que harían que dos nombres iguales a la vista sean
// distintos) y con un solo espacio entre palabras. Es la misma limpieza que hace el celular
// (limpiarNombre de src/util.ts).
function limpiarNombre(s: string): string {
  return s.replace(INVISIBLES, "").replace(/\s+/g, " ").trim();
}
const INVISIBLES = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

const NOMBRE_REPETIDO = "Nombre repetido. Hay otra zona con el mismo nombre.";

// Para comparar nombres de zona: sin mayúsculas, acentos ni signos ("Pasillo 1" = "pasillo-1").
// Es la misma regla que usa el celular (normalizar de src/busqueda.ts).
function claveNombre(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// ¿Hay otra zona activa de la sucursal con el mismo nombre?
async function nombreRepetido(env: Env, sucursalId: number, nombre: string, salvoId: number | null): Promise<boolean> {
  const { results } = await env.DB.prepare("SELECT id, nombre FROM zonas WHERE sucursal_id = ? AND activa = 1")
    .bind(sucursalId)
    .all<{ id: number; nombre: string }>();
  const clave = claveNombre(nombre);
  return results.some((z) => z.id !== salvoId && claveNombre(z.nombre) === clave);
}

export async function crearZona(request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const sucursalId = idEntero(b.sucursal_id);
  const nombre = typeof b.nombre === "string" ? limpiarNombre(b.nombre) : "";
  if (!sucursalId) return error("sucursal_id es obligatorio.", 400);
  if (!nombre || nombre.length > 60) return error("Poné un nombre de zona de hasta 60 letras, por ejemplo «Pasillo 3».", 400);
  if (!(await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(sucursalId).first())) {
    return error(`No existe la sucursal ${sucursalId}.`, 400);
  }
  if (await nombreRepetido(env, sucursalId, nombre, null)) return error(NOMBRE_REPETIDO, 409);
  // Si existía dada de baja, se reactiva.
  const zona = await env.DB.prepare(
    `INSERT INTO zonas (sucursal_id, nombre) VALUES (?, ?)
     ON CONFLICT(sucursal_id, nombre) DO UPDATE SET activa = 1
     RETURNING id, nombre`
  )
    .bind(sucursalId, nombre)
    .first();
  return Response.json(zona, { status: 201 });
}

// PATCH /api/zonas/:id { nombre }: cambia el nombre de la zona. Como las jornadas guardan
// el id de la zona, el nombre nuevo se ve también en las jornadas anteriores.
export async function renombrarZona(id: number, request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const nombre = typeof b.nombre === "string" ? limpiarNombre(b.nombre) : "";
  if (!nombre || nombre.length > 60) return error("Poné un nombre de zona de hasta 60 letras, por ejemplo «Pasillo 3».", 400);
  const zona = await env.DB.prepare("SELECT sucursal_id FROM zonas WHERE id = ? AND activa = 1")
    .bind(id)
    .first<{ sucursal_id: number }>();
  if (!zona) return error("No existe esa zona.", 404);
  if (await nombreRepetido(env, zona.sucursal_id, nombre, id)) return error(NOMBRE_REPETIDO, 409);
  // La base no admite dos zonas con el mismo nombre exacto, aunque una esté dada de baja.
  const baja = await env.DB.prepare("SELECT id FROM zonas WHERE sucursal_id = ? AND nombre = ? AND id <> ?")
    .bind(zona.sucursal_id, nombre, id)
    .first();
  if (baja) return error(`Ya hubo una zona «${nombre}» que se dio de baja. Elegí otro nombre.`, 409);
  const r = await env.DB.prepare("UPDATE zonas SET nombre = ? WHERE id = ? RETURNING id, nombre").bind(nombre, id).first();
  return Response.json(r);
}

export async function bajaZona(id: number, env: Env): Promise<Response> {
  const r = await env.DB.prepare("UPDATE zonas SET activa = 0 WHERE id = ?").bind(id).run();
  if (!r.meta.changes) return error("No existe esa zona.", 404);
  return new Response(null, { status: 204 });
}

// Jornadas

export async function listarJornadas(url: URL, env: Env): Promise<Response> {
  const sucursalId = idEntero(url.searchParams.get("sucursal_id"));
  if (!sucursalId) return error("sucursal_id es obligatorio y debe ser un número entero.", 400);
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNAS_JORNADA} FROM jornadas WHERE sucursal_id = ? ORDER BY id DESC LIMIT 50`
  )
    .bind(sucursalId)
    .all();
  return Response.json(results);
}

type ZonaPedida = { zona_id: number; usuario_ids: number[] };

// Personas asignadas: usuario_ids (lista) o, de la versión anterior, usuario_id (uno o null).
function leerUsuarioIds(r: Record<string, unknown>): number[] | null {
  if (r.usuario_ids !== undefined) {
    if (!Array.isArray(r.usuario_ids)) return null;
    const ids = r.usuario_ids.map(idEntero);
    return ids.every((id): id is number => id !== null) ? [...new Set(ids)] : null;
  }
  if (r.usuario_id == null) return [];
  const id = idEntero(r.usuario_id);
  return id === null ? null : [id];
}

function leerZonasPedidas(v: unknown): ZonaPedida[] | string {
  if (!Array.isArray(v) || v.length === 0) return "Elegí al menos una zona para la jornada.";
  const zonas: ZonaPedida[] = [];
  for (const z of v) {
    if (typeof z !== "object" || z === null) return "Cada zona necesita zona_id y, opcionalmente, usuario_ids.";
    const r = z as Record<string, unknown>;
    const zonaId = idEntero(r.zona_id);
    const usuarioIds = leerUsuarioIds(r);
    if (!zonaId || !usuarioIds) return "Cada zona necesita zona_id y, opcionalmente, usuario_ids.";
    zonas.push({ zona_id: zonaId, usuario_ids: usuarioIds });
  }
  return zonas;
}

// Comprueba que todos los usuarios existan y estén activos.
async function usuariosValidos(env: Env, ids: number[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM usuarios WHERE activo = 1 AND id IN (${ids.map(() => "?").join(",")})`
  ).bind(...ids).first<{ n: number }>();
  return r?.n === ids.length;
}

function asignar(env: Env, jornadaId: number, zonaId: number, ids: number[]): D1PreparedStatement[] {
  return ids.map((id) =>
    env.DB.prepare("INSERT OR IGNORE INTO jornada_zona_usuarios (jornada_id, zona_id, usuario_id) VALUES (?, ?, ?)")
      .bind(jornadaId, zonaId, id),
  );
}

export async function crearJornada(request: Request, env: Env, usuario: Usuario): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const sucursalId = idEntero(b.sucursal_id);
  const nombre = typeof b.nombre === "string" ? limpiarNombre(b.nombre) : "";
  if (!sucursalId) return error("sucursal_id es obligatorio.", 400);
  if (!nombre || nombre.length > 80) return error("Poné un nombre para la jornada, por ejemplo «Inventario diciembre».", 400);
  const zonas = leerZonasPedidas(b.zonas);
  if (typeof zonas === "string") return error(zonas, 400);

  const activa = await env.DB.prepare("SELECT nombre FROM jornadas WHERE sucursal_id = ? AND estado <> 'exportada'")
    .bind(sucursalId)
    .first<{ nombre: string }>();
  if (activa) {
    return error(`Ya hay una jornada sin cerrar en esta sucursal («${activa.nombre}»). Cerrala definitivamente antes de abrir otra.`, 409);
  }
  const zonasValidas = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM zonas WHERE sucursal_id = ? AND activa = 1 AND id IN (${zonas.map(() => "?").join(",")})`
  )
    .bind(sucursalId, ...zonas.map((z) => z.zona_id))
    .first<{ n: number }>();
  if (zonasValidas?.n !== new Set(zonas.map((z) => z.zona_id)).size) {
    return error("Alguna de las zonas no es de esta sucursal.", 400);
  }
  if (!(await usuariosValidos(env, [...new Set(zonas.flatMap((z) => z.usuario_ids))]))) {
    return error("No existe ese usuario.", 400);
  }

  let jornada: Jornada | null;
  try {
    jornada = await env.DB.prepare(
      `INSERT INTO jornadas (sucursal_id, nombre, creada_por) VALUES (?, ?, ?) RETURNING ${COLUMNAS_JORNADA}`
    )
      .bind(sucursalId, nombre, usuario.id)
      .first<Jornada>();
  } catch {
    // Otro administrador la abrió recién (índice de una jornada activa por sucursal).
    return error("Ya hay una jornada sin cerrar en esta sucursal.", 409);
  }
  if (!jornada) return error("No se pudo crear la jornada.", 500);
  await env.DB.batch(
    zonas.flatMap((z) => [
      env.DB.prepare("INSERT OR IGNORE INTO jornada_zonas (jornada_id, zona_id) VALUES (?, ?)").bind(jornada.id, z.zona_id),
      ...asignar(env, jornada.id, z.zona_id, z.usuario_ids),
    ]),
  );
  return Response.json(jornada, { status: 201 });
}

// POST /api/jornadas/:id/estado { estado }: abierta <-> en_revision, en_revision -> exportada.
export async function cambiarEstado(jornada: Jornada, request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const nuevo = b.estado;
  const permitido =
    (jornada.estado === "abierta" && nuevo === "en_revision") ||
    (jornada.estado === "en_revision" && (nuevo === "abierta" || nuevo === "exportada"));
  if (!permitido) {
    return error(
      jornada.estado === "exportada"
        ? "La jornada ya se cerró definitivamente: no se puede cambiar."
        : nuevo === "exportada"
          ? "Antes de cerrarla definitivamente, pasá la jornada a revisión (así no entran más conteos)."
          : "Ese cambio de estado no se puede hacer.",
      409,
    );
  }
  const sql =
    nuevo === "en_revision" ? "UPDATE jornadas SET estado = 'en_revision', cerrada_en = datetime('now') WHERE id = ?"
    : nuevo === "abierta" ? "UPDATE jornadas SET estado = 'abierta', cerrada_en = NULL WHERE id = ?"
    : "UPDATE jornadas SET estado = 'exportada', exportada_en = datetime('now') WHERE id = ?";
  await env.DB.prepare(sql).bind(jornada.id).run();
  return Response.json(await buscarJornada(env, jornada.id));
}

// POST /api/jornadas/:id/zonas { zona_id, usuario_id? }: suma una zona a la jornada.
export async function agregarZona(jornada: Jornada, request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const zonas = leerZonasPedidas([b]);
  if (typeof zonas === "string") return error(zonas, 400);
  const [z] = zonas;
  if (jornada.estado === "exportada") return error("La jornada ya se cerró definitivamente.", 409);
  const zona = await env.DB.prepare("SELECT id FROM zonas WHERE id = ? AND sucursal_id = ? AND activa = 1")
    .bind(z.zona_id, jornada.sucursal_id)
    .first();
  if (!zona) return error("Esa zona no es de esta sucursal.", 400);
  if (!(await usuariosValidos(env, z.usuario_ids))) return error("No existe ese usuario.", 400);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO jornada_zonas (jornada_id, zona_id) VALUES (?, ?)").bind(jornada.id, z.zona_id),
    ...asignar(env, jornada.id, z.zona_id, z.usuario_ids),
  ]);
  return Response.json({ ok: true }, { status: 201 });
}

// POST /api/jornadas/:id/zonas/:zona/(cerrar|reabrir|asignar)
export async function accionZona(
  jornada: Jornada,
  zonaId: number,
  accion: string,
  request: Request,
  env: Env,
  usuario: Usuario,
): Promise<Response> {
  if (accion !== "cerrar" && usuario.rol !== "admin") return soloAdmin();
  if (jornada.estado === "exportada") return error("La jornada ya se cerró definitivamente: no se puede cambiar.", 409);
  const jz = await env.DB.prepare("SELECT cerrada_en FROM jornada_zonas WHERE jornada_id = ? AND zona_id = ?")
    .bind(jornada.id, zonaId)
    .first<{ cerrada_en: string | null }>();
  if (!jz) return error("Esa zona no es parte de la jornada.", 404);
  if (!(await puedeUsarZona(env, jornada.id, zonaId, usuario))) return error(ZONA_NO_ASIGNADA, 403);

  let consulta: D1PreparedStatement | D1PreparedStatement[];
  if (accion === "cerrar") {
    if (jornada.estado !== "abierta") return error("La jornada no está abierta.", 409);
    consulta = env.DB.prepare(
      `UPDATE jornada_zonas SET cerrada_en = datetime('now'), cerrada_por = ?
        WHERE jornada_id = ? AND zona_id = ? AND cerrada_en IS NULL`
    ).bind(usuario.id, jornada.id, zonaId);
  } else if (accion === "reabrir") {
    consulta = env.DB.prepare(
      "UPDATE jornada_zonas SET cerrada_en = NULL, cerrada_por = NULL WHERE jornada_id = ? AND zona_id = ?"
    ).bind(jornada.id, zonaId);
  } else if (accion === "asignar") {
    const b = await leerJson(request);
    if (b instanceof Response) return b;
    // Reemplaza la lista completa de personas asignadas.
    const ids = leerUsuarioIds(b);
    if (!ids) return error("usuario_ids debe ser una lista de números.", 400);
    if (!(await usuariosValidos(env, ids))) return error("No existe ese usuario.", 400);
    consulta = [
      env.DB.prepare("DELETE FROM jornada_zona_usuarios WHERE jornada_id = ? AND zona_id = ?").bind(jornada.id, zonaId),
      ...asignar(env, jornada.id, zonaId, ids),
    ];
  } else {
    return error("Acción desconocida.", 404);
  }
  if (Array.isArray(consulta)) await env.DB.batch(consulta);
  else await consulta.run();
  return Response.json({ ok: true });
}

// GET /api/jornadas/:id/tablero: avance por zona (solo la ronda actual, sin anulados).
export async function tablero(jornada: Jornada, env: Env): Promise<Response> {
  const [zonas, totales, noEncontrados] = await Promise.all([
    zonasDeJornada(env, jornada.id),
    env.DB.prepare(
      `SELECT c.zona_id, COUNT(*) AS conteos, COUNT(DISTINCT c.producto_codigo) AS productos,
              GROUP_CONCAT(DISTINCT COALESCE(u.nombre, c.usuario)) AS personas,
              MAX(c.creado_en) AS ultimo
         FROM conteos c
         JOIN jornada_zonas jz ON jz.jornada_id = c.jornada_id AND jz.zona_id = c.zona_id AND jz.ronda = c.ronda
         LEFT JOIN usuarios u ON u.id = c.usuario_id
        WHERE c.jornada_id = ? AND c.anulado_en IS NULL
        GROUP BY c.zona_id`
    ).bind(jornada.id).all<{
      zona_id: number; conteos: number; productos: number; personas: string | null; ultimo: string;
    }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS n
         FROM no_encontrados n
         JOIN jornada_zonas jz ON jz.jornada_id = n.jornada_id AND jz.zona_id = n.zona_id AND jz.ronda = n.ronda
        WHERE n.jornada_id = ? AND n.anulado_en IS NULL`
    ).bind(jornada.id).first<{ n: number }>(),
  ]);
  const porZona = new Map(totales.results.map((t) => [t.zona_id, t]));
  return Response.json({
    jornada,
    no_encontrados: noEncontrados?.n ?? 0,
    zonas: zonas.map((z) => {
      const t = porZona.get(z.zona_id);
      return {
        ...z,
        conteos: t?.conteos ?? 0,
        productos: t?.productos ?? 0,
        personas: t?.personas ? t.personas.split(",") : [],
        ultimo: t?.ultimo ?? null,
      };
    }),
  });
}

// GET /api/jornadas/:id/zonas/:zona/listado: lo que vale de una zona (ronda actual, sin
// anulados), en el orden en que se contó, para descargarlo o imprimirlo. El empleado lo
// puede pedir cuando la zona ya se cerró; administración, siempre.
export async function listadoZona(jornada: Jornada, zonaId: number, env: Env, usuario: Usuario): Promise<Response> {
  const zona = await env.DB.prepare(
    `SELECT z.nombre, jz.cerrada_en, s.nombre AS sucursal
       FROM jornada_zonas jz
       JOIN zonas z ON z.id = jz.zona_id
       JOIN sucursales s ON s.id = z.sucursal_id
      WHERE jz.jornada_id = ? AND jz.zona_id = ?`
  )
    .bind(jornada.id, zonaId)
    .first<{ nombre: string; cerrada_en: string | null; sucursal: string }>();
  if (!zona) return error("Esa zona no es parte de la jornada.", 404);
  if (!(await puedeUsarZona(env, jornada.id, zonaId, usuario))) return error(ZONA_NO_ASIGNADA, 403);
  if (usuario.rol !== "admin" && !zona.cerrada_en) {
    return error("El listado se puede ver cuando la zona está cerrada.", 403);
  }
  const vigente = (t: string) =>
    `JOIN jornada_zonas jz ON jz.jornada_id = ${t}.jornada_id AND jz.zona_id = ${t}.zona_id AND jz.ronda = ${t}.ronda
     WHERE ${t}.jornada_id = ? AND ${t}.zona_id = ? AND ${t}.anulado_en IS NULL`;
  const [conteos, noEncontrados] = await Promise.all([
    env.DB.prepare(
      `SELECT c.producto_codigo AS codigo, p.nombre, p.unidad, c.cantidad, c.comentario, c.creado_en,
              COALESCE(u.nombre, c.usuario) AS usuario
         FROM conteos c
         JOIN productos p ON p.codigo = c.producto_codigo
         LEFT JOIN usuarios u ON u.id = c.usuario_id
         ${vigente("c")}
        ORDER BY c.creado_en, c.id`
    ).bind(jornada.id, zonaId).all(),
    env.DB.prepare(
      `SELECT n.codigo, n.descripcion, n.cantidad, n.creado_en, u.nombre AS usuario
         FROM no_encontrados n
         LEFT JOIN usuarios u ON u.id = n.usuario_id
         ${vigente("n")}
        ORDER BY n.creado_en, n.id`
    ).bind(jornada.id, zonaId).all(),
  ]);
  return Response.json({
    sucursal: zona.sucursal,
    jornada: jornada.nombre,
    zona: zona.nombre,
    cerrada_en: zona.cerrada_en,
    conteos: conteos.results,
    no_encontrados: noEncontrados.results,
  });
}

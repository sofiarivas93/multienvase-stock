// Alta y edición de usuarios desde la app (administración).
import { error, idEntero, leerJson, type Usuario } from "./comun";
import { aleatorioHex, hashPin, PIN_VALIDO } from "./pin";

const USUARIO_VALIDO = /^[a-z0-9._-]{2,40}$/;

// GET /api/usuarios: activos; con todos=1 también los dados de baja.
export async function listarUsuarios(url: URL, env: Env): Promise<Response> {
  const todos = url.searchParams.get("todos") === "1";
  const { results } = await env.DB.prepare(
    `SELECT id, usuario, nombre, rol, sucursal_id, activo,
            CASE WHEN bloqueado_hasta > datetime('now') THEN bloqueado_hasta END AS bloqueado_hasta
       FROM usuarios ${todos ? "" : "WHERE activo = 1"}
      ORDER BY activo DESC, nombre COLLATE NOCASE`
  ).all();
  return Response.json(results);
}

function leerRol(v: unknown): "empleado" | "admin" | null {
  return v === "empleado" || v === "admin" ? v : null;
}

async function sucursalValida(env: Env, v: unknown): Promise<number | null | false> {
  if (v === null || v === undefined || v === "") return null;
  const id = idEntero(v);
  if (!id) return false;
  return (await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(id).first()) ? id : false;
}

export async function crearUsuario(request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const usuario = typeof b.usuario === "string" ? b.usuario.trim().toLowerCase() : "";
  const nombre = typeof b.nombre === "string" ? b.nombre.trim().replace(/\s+/g, " ") : "";
  const pin = typeof b.pin === "string" ? b.pin.trim() : "";
  const rol = leerRol(b.rol ?? "empleado");
  const sucursal = await sucursalValida(env, b.sucursal_id);

  if (!USUARIO_VALIDO.test(usuario)) {
    return error("El usuario va en minúsculas, sin espacios ni acentos (letras, números, punto o guion), de 2 a 40.", 400);
  }
  if (!nombre || nombre.length > 60) return error("Poné el nombre de la persona (hasta 60 letras).", 400);
  if (!PIN_VALIDO.test(pin)) return error("El PIN tiene que tener de 4 a 6 números.", 400);
  if (!rol) return error("El rol tiene que ser empleado o admin.", 400);
  if (sucursal === false) return error("La sucursal no existe.", 400);

  const existe = await env.DB.prepare("SELECT activo FROM usuarios WHERE usuario = ?").bind(usuario).first<{ activo: number }>();
  if (existe) {
    return error(
      existe.activo ? `Ya existe el usuario «${usuario}».` : `El usuario «${usuario}» existe dado de baja: reactivalo desde la lista.`,
      409,
    );
  }
  const sal = aleatorioHex(16);
  const creado = await env.DB.prepare(
    `INSERT INTO usuarios (usuario, nombre, pin_hash, pin_sal, rol, sucursal_id)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id, usuario, nombre, rol, sucursal_id, activo`
  )
    .bind(usuario, nombre, await hashPin(pin, sal), sal, rol, sucursal)
    .first();
  return Response.json(creado, { status: 201 });
}

// PATCH /api/usuarios/:id { nombre?, pin?, rol?, sucursal_id?, activo?, desbloquear? }
// Con PIN nuevo o al dar de baja se cierran sus sesiones. Nadie puede darse de baja
// ni quitarse el rol de administración a sí mismo (quedaría sin acceso).
export async function editarUsuario(id: number, request: Request, env: Env, yo: Usuario): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const actual = await env.DB.prepare("SELECT id FROM usuarios WHERE id = ?").bind(id).first();
  if (!actual) return error("No existe ese usuario.", 404);

  const sets: string[] = [];
  const valores: unknown[] = [];
  let cerrarSesiones = false;

  if (b.nombre !== undefined) {
    const nombre = typeof b.nombre === "string" ? b.nombre.trim().replace(/\s+/g, " ") : "";
    if (!nombre || nombre.length > 60) return error("Poné el nombre de la persona (hasta 60 letras).", 400);
    sets.push("nombre = ?");
    valores.push(nombre);
  }
  if (b.rol !== undefined) {
    const rol = leerRol(b.rol);
    if (!rol) return error("El rol tiene que ser empleado o admin.", 400);
    if (id === yo.id && rol !== "admin") return error("No podés quitarte el rol de administración a vos mismo.", 409);
    sets.push("rol = ?");
    valores.push(rol);
  }
  if (b.sucursal_id !== undefined) {
    const sucursal = await sucursalValida(env, b.sucursal_id);
    if (sucursal === false) return error("La sucursal no existe.", 400);
    sets.push("sucursal_id = ?");
    valores.push(sucursal);
  }
  if (b.pin !== undefined) {
    const pin = typeof b.pin === "string" ? b.pin.trim() : "";
    if (!PIN_VALIDO.test(pin)) return error("El PIN tiene que tener de 4 a 6 números.", 400);
    const sal = aleatorioHex(16);
    sets.push("pin_hash = ?", "pin_sal = ?", "intentos_fallidos = 0", "bloqueado_hasta = NULL");
    valores.push(await hashPin(pin, sal), sal);
    cerrarSesiones = id !== yo.id;
  }
  if (b.desbloquear === true) sets.push("intentos_fallidos = 0", "bloqueado_hasta = NULL");
  if (b.activo !== undefined) {
    if (typeof b.activo !== "boolean") return error("activo tiene que ser true o false.", 400);
    if (id === yo.id && !b.activo) return error("No podés darte de baja a vos mismo.", 409);
    sets.push("activo = ?");
    valores.push(b.activo ? 1 : 0);
    if (!b.activo) cerrarSesiones = true;
  }
  if (sets.length === 0) return error("No hay nada para cambiar.", 400);

  const consultas = [
    env.DB.prepare(`UPDATE usuarios SET ${[...new Set(sets)].join(", ")} WHERE id = ?`).bind(...valores, id),
  ];
  if (cerrarSesiones) consultas.push(env.DB.prepare("DELETE FROM sesiones WHERE usuario_id = ?").bind(id));
  await env.DB.batch(consultas);

  const editado = await env.DB.prepare(
    "SELECT id, usuario, nombre, rol, sucursal_id, activo FROM usuarios WHERE id = ?"
  ).bind(id).first();
  return Response.json(editado);
}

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

type NuevoConteo = {
  sucursal_id: number;
  producto_codigo: string;
  cantidad: number;
  costo: number | null;
  usuario: string | null;
  uuid: string | null;
  creado_en: string | null;
};

const FECHA_HORA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fecha y hora UTC en el formato de conteos.creado_en ("YYYY-MM-DD HH:MM:SS").
function utc(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ");
}

function error(mensaje: string, status: number): Response {
  return Response.json({ error: mensaje }, { status });
}

function esNumero(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

// Devuelve el conteo validado o un mensaje de error.
function validarConteo(body: unknown): NuevoConteo | string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return "El cuerpo debe ser un objeto JSON.";
  }
  const b = body as Record<string, unknown>;

  if (!Number.isInteger(b.sucursal_id)) {
    return "sucursal_id es obligatorio y debe ser un número entero.";
  }
  if (typeof b.producto_codigo !== "string" || b.producto_codigo.trim() === "") {
    return "producto_codigo es obligatorio.";
  }
  if (!esNumero(b.cantidad) || b.cantidad < 0) {
    return "cantidad es obligatoria y debe ser un número mayor o igual a 0.";
  }
  if (b.costo !== undefined && b.costo !== null && (!esNumero(b.costo) || b.costo < 0)) {
    return "costo debe ser un número mayor o igual a 0.";
  }
  if (b.usuario !== undefined && b.usuario !== null && typeof b.usuario !== "string") {
    return "usuario debe ser texto.";
  }
  if (b.uuid !== undefined && b.uuid !== null && (typeof b.uuid !== "string" || !UUID.test(b.uuid))) {
    return "uuid debe ser un UUID.";
  }
  if (
    b.creado_en !== undefined && b.creado_en !== null &&
    (typeof b.creado_en !== "string" || !FECHA_HORA.test(b.creado_en) || isNaN(Date.parse(`${b.creado_en.replace(" ", "T")}Z`)))
  ) {
    return "creado_en debe tener formato YYYY-MM-DD HH:MM:SS (UTC).";
  }

  // Un conteo cargado sin conexión trae la hora en que se contó. Si el reloj del
  // celular está adelantado, se usa la hora del servidor.
  let creadoEn = typeof b.creado_en === "string" ? b.creado_en : null;
  if (creadoEn && creadoEn > utc(new Date(Date.now() + 5 * 60_000))) creadoEn = null;

  return {
    sucursal_id: b.sucursal_id as number,
    producto_codigo: b.producto_codigo.trim(),
    cantidad: b.cantidad,
    costo: (b.costo as number | null | undefined) ?? null,
    usuario: typeof b.usuario === "string" && b.usuario.trim() !== "" ? b.usuario.trim() : null,
    uuid: typeof b.uuid === "string" ? b.uuid.toLowerCase() : null,
    creado_en: creadoEn,
  };
}

function buscarProducto(env: Env, codigo: string): Promise<Producto | null> {
  return env.DB.prepare(
    `SELECT ${COLUMNAS_PRODUCTO} FROM productos WHERE codigo = ?`
  )
    .bind(codigo)
    .first<Producto>();
}

async function crearConteo(request: Request, env: Env): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error("El cuerpo no es JSON válido.", 400);
  }

  const conteo = validarConteo(body);
  if (typeof conteo === "string") return error(conteo, 400);

  const [sucursal, producto] = await Promise.all([
    env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(conteo.sucursal_id).first(),
    buscarProducto(env, conteo.producto_codigo),
  ]);
  if (!sucursal) return error(`No existe la sucursal ${conteo.sucursal_id}.`, 400);
  if (!producto) return error(`No existe el producto con código ${conteo.producto_codigo}.`, 400);

  const COLUMNAS = "id, uuid, sucursal_id, producto_codigo, cantidad, costo, usuario, creado_en";

  // Con uuid repetido (un reenvío) no se inserta nada y se devuelve el conteo ya guardado.
  const creado = await env.DB.prepare(
    `INSERT INTO conteos (sucursal_id, producto_codigo, cantidad, costo, usuario, uuid, creado_en)
     VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
     ON CONFLICT(uuid) DO NOTHING
     RETURNING ${COLUMNAS}`
  )
    .bind(
      conteo.sucursal_id, conteo.producto_codigo, conteo.cantidad, conteo.costo,
      conteo.usuario, conteo.uuid, conteo.creado_en,
    )
    .first();
  if (creado) return Response.json(creado, { status: 201 });

  const existente = await env.DB.prepare(`SELECT ${COLUMNAS} FROM conteos WHERE uuid = ?`)
    .bind(conteo.uuid)
    .first();
  return Response.json(existente, { status: 200 });
}

// Suma los conteos de cada producto de una sucursal en un rango [desde, hasta).
// desde y hasta van en UTC ("YYYY-MM-DD HH:MM:SS"), igual que conteos.creado_en,
// así el cliente decide qué es "un día" según su zona horaria.
async function resumen(url: URL, env: Env): Promise<Response> {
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

  const sucursal = await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(sucursalId).first();
  if (!sucursal) return error(`No existe la sucursal ${sucursalId}.`, 400);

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
    .bind(sucursalId, desde, hasta)
    .all();
  return Response.json(results);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (pathname === "/api/sucursales" && method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, nombre, codigo_sucursal, codigo_deposito FROM sucursales ORDER BY id"
      ).all();
      return Response.json(results);
    }

    // Catálogo completo, para buscar productos en el celular sin conexión.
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

    if (pathname === "/api/conteos" && method === "POST") {
      return crearConteo(request, env);
    }

    if (pathname === "/api/resumen" && method === "GET") {
      return resumen(url, env);
    }

    return error("No encontrado", 404);
  },
} satisfies ExportedHandler<Env>;

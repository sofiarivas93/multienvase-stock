// Productos y existencias subidos desde la app (administración), y corrección de costos.
import { error, esNumero, idEntero, leerJson, type Usuario } from "./comun";

const MAXIMO_POR_TANDA = 500;

const texto = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : null;
const numero = (v: unknown): number | null => (esNumero(v) && v >= 0 ? v : null);

// POST /api/productos/importar { productos: [...] }: upsert por código, en tandas de
// hasta 500. Impuesto, costo, precio y código de barras solo se pisan si vienen.
export async function importarProductos(request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  if (!Array.isArray(b.productos) || b.productos.length === 0) return error("No llegaron productos.", 400);
  if (b.productos.length > MAXIMO_POR_TANDA) return error(`Mandá hasta ${MAXIMO_POR_TANDA} productos por vez.`, 400);

  const consultas: D1PreparedStatement[] = [];
  for (const crudo of b.productos) {
    const p = (typeof crudo === "object" && crudo !== null ? crudo : {}) as Record<string, unknown>;
    const codigo = texto(p.codigo, 60);
    const nombre = texto(p.nombre, 300);
    if (!codigo || !nombre) return error("Cada producto necesita código y nombre.", 400);
    consultas.push(
      env.DB.prepare(
        `INSERT INTO productos (codigo, nombre, unidad, categoria, codigo_barras, impuesto, costo, precio_venta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, unidad = excluded.unidad,
           categoria = excluded.categoria,
           codigo_barras = COALESCE(excluded.codigo_barras, codigo_barras),
           impuesto = COALESCE(excluded.impuesto, impuesto), costo = COALESCE(excluded.costo, costo),
           precio_venta = COALESCE(excluded.precio_venta, precio_venta)`
      ).bind(
        codigo, nombre, texto(p.unidad, 40), texto(p.categoria, 100), texto(p.codigo_barras, 60),
        numero(p.impuesto), numero(p.costo), numero(p.precio),
      ),
    );
  }
  await env.DB.batch(consultas);
  return Response.json({ procesados: consultas.length });
}

// POST /api/existencias { sucursal_id, filas: [{ codigo, cantidad }], reemplazar }:
// stock que dice Startsoft. Con reemplazar (la primera tanda) se borra lo anterior
// de esa sucursal. La cantidad puede ser negativa (Startsoft tiene saldos negativos).
export async function subirExistencias(request: Request, env: Env): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  const sucursalId = idEntero(b.sucursal_id);
  if (!sucursalId || !(await env.DB.prepare("SELECT id FROM sucursales WHERE id = ?").bind(sucursalId).first())) {
    return error("La sucursal no existe.", 400);
  }
  if (!Array.isArray(b.filas)) return error("No llegaron existencias.", 400);
  if (b.filas.length > MAXIMO_POR_TANDA) return error(`Mandá hasta ${MAXIMO_POR_TANDA} filas por vez.`, 400);

  const consultas: D1PreparedStatement[] = [];
  if (b.reemplazar === true) consultas.push(env.DB.prepare("DELETE FROM existencias WHERE sucursal_id = ?").bind(sucursalId));
  for (const crudo of b.filas) {
    const f = (typeof crudo === "object" && crudo !== null ? crudo : {}) as Record<string, unknown>;
    const codigo = texto(f.codigo, 60);
    if (!codigo || !esNumero(f.cantidad)) return error("Cada fila necesita código y cantidad.", 400);
    consultas.push(
      env.DB.prepare(
        `INSERT INTO existencias (sucursal_id, producto_codigo, cantidad) VALUES (?, ?, ?)
         ON CONFLICT(sucursal_id, producto_codigo) DO UPDATE SET cantidad = excluded.cantidad, actualizado_en = datetime('now')`
      ).bind(sucursalId, codigo, f.cantidad),
    );
  }
  if (consultas.length) await env.DB.batch(consultas);
  return Response.json({ procesadas: b.filas.length });
}

// GET /api/existencias/estado?sucursal_id=: cuántas hay cargadas y de cuándo.
export async function estadoExistencias(url: URL, env: Env): Promise<Response> {
  const sucursalId = idEntero(url.searchParams.get("sucursal_id"));
  if (!sucursalId) return error("sucursal_id es obligatorio.", 400);
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS productos, MAX(actualizado_en) AS actualizado_en,
            SUM(CASE WHEN producto_codigo NOT IN (SELECT codigo FROM productos) THEN 1 ELSE 0 END) AS desconocidos
       FROM existencias WHERE sucursal_id = ?`
  ).bind(sucursalId).first();
  return Response.json(r);
}

// GET /api/catalogo/estado: cuántos productos hay en el catálogo y cuántos tienen
// código de barras o costo cero/vacío.
export async function estadoProductos(env: Env): Promise<Response> {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS productos,
            SUM(CASE WHEN codigo_barras IS NOT NULL THEN 1 ELSE 0 END) AS con_barras,
            SUM(CASE WHEN COALESCE(costo_corregido, costo, 0) = 0 THEN 1 ELSE 0 END) AS sin_costo
       FROM productos`
  ).first();
  return Response.json(r);
}

// PUT /api/productos/:codigo/costo { costo }: costo corregido por administración
// (null lo quita y vuelve a valer el de Startsoft).
export async function corregirCosto(codigo: string, request: Request, env: Env, usuario: Usuario): Promise<Response> {
  const b = await leerJson(request);
  if (b instanceof Response) return b;
  if (b.costo !== null && (!esNumero(b.costo) || b.costo < 0)) {
    return error("El costo tiene que ser un número mayor o igual a 0 (o vacío para usar el de Startsoft).", 400);
  }
  const r = await env.DB.prepare(
    `UPDATE productos SET costo_corregido = ?, costo_corregido_en = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now') END,
            costo_corregido_por = CASE WHEN ? IS NULL THEN NULL ELSE ? END
      WHERE codigo = ?
      RETURNING codigo, costo AS costo_startsoft, costo_corregido`
  ).bind(b.costo, b.costo, b.costo, usuario.id, codigo).first();
  if (!r) return error(`No existe el producto con código ${codigo}.`, 404);
  return Response.json(r);
}

// GET /api/costos?jornada_id=&solo_faltantes=1 | ?q=: productos para revisar el costo.
// Con jornada, los contados en ella (lo que va al Excel); con q, una búsqueda.
export async function listarCostos(url: URL, env: Env): Promise<Response> {
  const jornadaId = idEntero(url.searchParams.get("jornada_id"));
  const q = url.searchParams.get("q")?.trim() ?? "";
  const soloFaltantes = url.searchParams.get("solo_faltantes") === "1";
  const columnas = `p.codigo, p.nombre, p.unidad, p.costo AS costo_startsoft, p.costo_corregido, p.costo_corregido_en,
                    p.precio_venta, u.nombre AS corregido_por`;
  const faltante = "COALESCE(p.costo_corregido, p.costo, 0) = 0";
  if (jornadaId) {
    const { results } = await env.DB.prepare(
      `SELECT ${columnas}
         FROM productos p LEFT JOIN usuarios u ON u.id = p.costo_corregido_por
        WHERE p.codigo IN (SELECT c.producto_codigo FROM conteos c
                             JOIN jornada_zonas jz ON jz.jornada_id = c.jornada_id AND jz.zona_id = c.zona_id AND jz.ronda = c.ronda
                            WHERE c.jornada_id = ? AND c.anulado_en IS NULL)
          ${soloFaltantes ? `AND ${faltante}` : ""}
        ORDER BY ${faltante} DESC, p.nombre COLLATE NOCASE`
    ).bind(jornadaId).all();
    return Response.json(results);
  }
  if (q.length < 2) return error("Escribí al menos 2 letras o un código.", 400);
  const palabras = q.split(/\s+/).slice(0, 5);
  const { results } = await env.DB.prepare(
    `SELECT ${columnas}
       FROM productos p LEFT JOIN usuarios u ON u.id = p.costo_corregido_por
      WHERE ${palabras.map(() => "(p.nombre LIKE ? OR p.codigo LIKE ?)").join(" AND ")}
      ORDER BY p.codigo = ? DESC, p.nombre COLLATE NOCASE
      LIMIT 50`
  ).bind(...palabras.flatMap((w) => [`%${w}%`, `${w}%`]), q).all();
  return Response.json(results);
}

// GET /api/jornadas/:id/sin-contar: productos con stock positivo en Startsoft para la
// sucursal que no se contaron en la jornada. No van al Excel (quedan como están).
export async function sinContar(jornadaId: number, sucursalId: number, env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT e.producto_codigo AS codigo, COALESCE(p.nombre, '(no está en el catálogo)') AS nombre, p.unidad,
            e.cantidad AS sistema
       FROM existencias e
       LEFT JOIN productos p ON p.codigo = e.producto_codigo
      WHERE e.sucursal_id = ? AND e.cantidad > 0
        AND e.producto_codigo NOT IN (
          SELECT c.producto_codigo FROM conteos c
            JOIN jornada_zonas jz ON jz.jornada_id = c.jornada_id AND jz.zona_id = c.zona_id AND jz.ronda = c.ronda
           WHERE c.jornada_id = ? AND c.anulado_en IS NULL)
      ORDER BY e.cantidad DESC
      LIMIT 500`
  ).bind(sucursalId, jornadaId).all();
  return Response.json(results);
}

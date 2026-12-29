// Reporte de control de una jornada: un Excel con el detalle por zona, por empleado,
// cada conteo, las diferencias contra Startsoft, los no encontrados y lo que tenía
// stock y no se contó. Se arma en el navegador con lo que ya da la API.
import {
  obtenerNoEncontrados, obtenerRegistros, obtenerResumen, obtenerSinContar, obtenerTablero,
  type FilaResumen, type Jornada, type NoEncontrado, type Registro, type Sucursal, type ZonaTablero,
} from "./api";
import { crearXlsxVarias, descargar, type Columna } from "./excel";
import { diferencia } from "./startsoft";

const formato = new Intl.DateTimeFormat("es-PY", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const local = (utc: string | null) => (utc ? formato.format(new Date(`${utc.replace(" ", "T")}Z`)) : null);

const slug = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();

type PorEmpleado = {
  empleado: string;
  conteos: number;
  productos: Set<string>;
  zonas: Set<string>;
  noEncontrados: number;
  primero: string;
  ultimo: string;
};

export async function descargarReporteControl(jornada: Jornada, sucursal: Sucursal): Promise<void> {
  const [tablero, registros, resumen, noEncontrados] = await Promise.all([
    obtenerTablero(jornada.id),
    obtenerRegistros({ jornadaId: jornada.id }),
    obtenerResumen(jornada.id),
    obtenerNoEncontrados(jornada.id),
  ]);
  const hayExistencias = resumen.some((f) => f.sistema != null);
  const sinContar = hayExistencias ? await obtenerSinContar(jornada.id) : [];

  const empleados = new Map<string, PorEmpleado>();
  for (const r of registros) {
    const quien = r.usuario ?? "sin usuario";
    const e = empleados.get(quien) ?? {
      empleado: quien, conteos: 0, productos: new Set(), zonas: new Set(), noEncontrados: 0,
      primero: r.creado_en, ultimo: r.creado_en,
    };
    if (r.tipo === "conteo") {
      e.conteos++;
      if (r.codigo) e.productos.add(r.codigo);
    } else {
      e.noEncontrados++;
    }
    if (r.zona) e.zonas.add(r.zona);
    if (r.creado_en < e.primero) e.primero = r.creado_en;
    if (r.creado_en > e.ultimo) e.ultimo = r.creado_en;
    empleados.set(quien, e);
  }

  const porZona: Columna<ZonaTablero>[] = [
    { titulo: "ZONA", ancho: 24, valor: (z) => z.nombre },
    { titulo: "RESPONSABLE", ancho: 22, valor: (z) => z.usuario ?? "" },
    { titulo: "ESTADO", ancho: 12, valor: (z) => (z.cerrada_en ? "Cerrada" : z.conteos > 0 ? "Contando" : "Sin empezar") },
    { titulo: "RECONTEOS", ancho: 11, valor: (z) => z.ronda - 1 },
    { titulo: "CONTEOS", ancho: 10, valor: (z) => z.conteos },
    { titulo: "PRODUCTOS", ancho: 11, valor: (z) => z.productos },
    { titulo: "CONTARON", ancho: 32, valor: (z) => z.personas.join(", ") },
    { titulo: "VARIAS PERSONAS", ancho: 16, valor: (z) => (z.personas.length > 1 ? "Revisar" : "") },
    { titulo: "CERRADA", ancho: 18, valor: (z) => local(z.cerrada_en) },
    { titulo: "ULTIMO CONTEO", ancho: 18, valor: (z) => local(z.ultimo) },
  ];
  const porEmpleado: Columna<PorEmpleado>[] = [
    { titulo: "EMPLEADO", ancho: 24, valor: (e) => e.empleado },
    { titulo: "CONTEOS", ancho: 10, valor: (e) => e.conteos },
    { titulo: "PRODUCTOS", ancho: 11, valor: (e) => e.productos.size },
    { titulo: "NO ENCONTRADOS", ancho: 16, valor: (e) => e.noEncontrados },
    { titulo: "ZONAS", ancho: 32, valor: (e) => [...e.zonas].join(", ") },
    { titulo: "PRIMERO", ancho: 18, valor: (e) => local(e.primero) },
    { titulo: "ULTIMO", ancho: 18, valor: (e) => local(e.ultimo) },
  ];
  const detalle: Columna<Registro>[] = [
    { titulo: "FECHA Y HORA", ancho: 18, valor: (r) => local(r.creado_en) },
    { titulo: "ZONA", ancho: 20, valor: (r) => r.zona ?? "" },
    { titulo: "EMPLEADO", ancho: 22, valor: (r) => r.usuario ?? "" },
    { titulo: "TIPO", ancho: 15, valor: (r) => (r.tipo === "conteo" ? "Conteo" : "No encontrado") },
    { titulo: "CODIGO", ancho: 18, valor: (r) => r.codigo ?? "" },
    { titulo: "PRODUCTO", ancho: 46, valor: (r) => r.nombre },
    { titulo: "CANTIDAD", ancho: 11, valor: (r) => r.cantidad },
    { titulo: "UNIDAD", ancho: 10, valor: (r) => r.unidad ?? "" },
    { titulo: "COMENTARIO", ancho: 40, valor: (r) => r.comentario ?? "" },
  ];
  const diferencias: Columna<FilaResumen>[] = [
    { titulo: "CODIGO", ancho: 18, valor: (f) => f.codigo },
    { titulo: "PRODUCTO", ancho: 46, valor: (f) => f.nombre },
    { titulo: "UNIDAD", ancho: 10, valor: (f) => f.unidad ?? "" },
    { titulo: "CONTADO", ancho: 11, valor: (f) => f.cantidad },
    { titulo: "STARTSOFT", ancho: 11, valor: (f) => f.sistema ?? null },
    { titulo: "DIFERENCIA", ancho: 12, valor: (f) => diferencia(f) },
    { titulo: "COSTO", ancho: 11, valor: (f) => f.costo ?? null },
    { titulo: "COSTO CORREGIDO", ancho: 16, valor: (f) => (f.costo_corregido ? "Sí" : "") },
    { titulo: "VALOR DIFERENCIA", ancho: 17, valor: (f) => { const d = diferencia(f); return d === null || !f.costo ? null : Math.round(d * f.costo); } },
  ];
  const noEnc: Columna<NoEncontrado>[] = [
    { titulo: "FECHA Y HORA", ancho: 18, valor: (n) => local(n.creado_en) },
    { titulo: "ZONA", ancho: 20, valor: (n) => n.zona ?? "" },
    { titulo: "EMPLEADO", ancho: 22, valor: (n) => n.usuario ?? "" },
    { titulo: "CODIGO ETIQUETA", ancho: 18, valor: (n) => n.codigo ?? "" },
    { titulo: "DESCRIPCION", ancho: 46, valor: (n) => n.descripcion },
    { titulo: "CANTIDAD", ancho: 11, valor: (n) => n.cantidad },
  ];
  const faltan: Columna<{ codigo: string; nombre: string; unidad: string | null; sistema: number }>[] = [
    { titulo: "CODIGO", ancho: 18, valor: (p) => p.codigo },
    { titulo: "PRODUCTO", ancho: 46, valor: (p) => p.nombre },
    { titulo: "UNIDAD", ancho: 10, valor: (p) => p.unidad ?? "" },
    { titulo: "STARTSOFT", ancho: 11, valor: (p) => p.sistema },
  ];

  const ordenadas = [...resumen].sort((a, b) => Math.abs(diferencia(b) ?? 0) - Math.abs(diferencia(a) ?? 0));
  const blob = crearXlsxVarias([
    { nombre: "Por zona", columnas: porZona, filas: tablero.zonas },
    { nombre: "Por empleado", columnas: porEmpleado, filas: [...empleados.values()] },
    { nombre: "Detalle", columnas: detalle, filas: [...registros].reverse() },
    { nombre: hayExistencias ? "Diferencias" : "Contado", columnas: diferencias, filas: ordenadas },
    { nombre: "No encontrados", columnas: noEnc, filas: noEncontrados },
    ...(hayExistencias ? [{ nombre: "Sin contar", columnas: faltan, filas: sinContar }] : []),
  ]);
  descargar(blob, `control_${slug(sucursal.nombre)}_${slug(jornada.nombre)}.xlsx`);
}

import type { FilaResumen, Sucursal } from "./api";
import type { Columna } from "./excel";

// Excel de ajuste de stock que se importa en Startsoft: una fila por producto
// contado, con la existencia que tiene que quedar en esa sucursal y depósito.
export const HOJA_STARTSOFT = "Hoja1";

// Mientras no se carguen los códigos reales de Startsoft en la tabla sucursales,
// se usa el id con dos cifras ("01"). La pantalla de resumen avisa.
export function codigosStartsoft(s: Sucursal) {
  const provisorio = String(s.id).padStart(2, "0");
  return {
    sucursal: s.codigo_sucursal ?? provisorio,
    deposito: s.codigo_deposito ?? provisorio,
    provisorios: s.codigo_sucursal == null || s.codigo_deposito == null,
  };
}

// Productos sin impuesto, costo o precio de venta (o con costo 0): esas celdas quedan
// vacías o en 0 en el Excel.
export function faltanDatos(f: FilaResumen): boolean {
  return f.impuesto == null || !f.costo || f.precio_venta == null;
}

// Diferencia entre lo contado y lo que dice Startsoft (null si no se subieron existencias).
export function diferencia(f: FilaResumen): number | null {
  return f.sistema == null ? null : Math.round((f.cantidad - f.sistema) * 1000) / 1000;
}

// Diferencia que conviene revisar: al menos 2 unidades y más del 10 % de lo que dice Startsoft.
export function diferenciaGrande(f: FilaResumen): boolean {
  const d = diferencia(f);
  return d !== null && Math.abs(d) >= 2 && Math.abs(d) > 0.1 * Math.abs(f.sistema ?? 0);
}

// Los textos se escriben como texto en el Excel, así "01" no se convierte en 1.
export function columnasStartsoft(s: Sucursal): Columna<FilaResumen>[] {
  const codigos = codigosStartsoft(s);
  return [
    { titulo: "CODIGO DEL PRODUCTO", ancho: 22, valor: (f) => f.codigo },
    { titulo: "DESCRIPCION DEL PRODUCTO", ancho: 48, valor: (f) => f.nombre },
    { titulo: "IMPUESTO", ancho: 11, valor: (f) => f.impuesto ?? null },
    { titulo: "EXISTENCIA", ancho: 12, valor: (f) => f.cantidad },
    { titulo: "DEPOSITO", ancho: 11, valor: () => codigos.deposito },
    { titulo: "COSTO", ancho: 12, valor: (f) => f.costo ?? null },
    { titulo: "SUCURSAL", ancho: 11, valor: () => codigos.sucursal },
    { titulo: "PRECIO DE VENTA", ancho: 17, valor: (f) => f.precio_venta ?? null },
    { titulo: "VENCIMIENTO", ancho: 13, valor: () => 0 },
    { titulo: "LOTE", ancho: 8, valor: () => 0 },
  ];
}

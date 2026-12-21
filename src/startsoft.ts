import type { FilaResumen } from "./api";
import type { Columna } from "./excel";

// Formato del Excel de importación de Startsoft.
// PROVISORIO: todavía no tenemos el formato real. Cuando lo tengamos, ajustar
// solo esto (títulos, orden y valor de cada columna, nombre de la hoja).
export const HOJA_STARTSOFT = "Inventario";

export const COLUMNAS_STARTSOFT: Columna<FilaResumen>[] = [
  { titulo: "Código", ancho: 16, valor: (f) => f.codigo },
  { titulo: "Descripción", ancho: 48, valor: (f) => f.nombre },
  { titulo: "Unidad", ancho: 10, valor: (f) => f.unidad ?? "" },
  { titulo: "Cantidad", ancho: 12, valor: (f) => f.cantidad },
];

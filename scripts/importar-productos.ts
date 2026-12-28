// Lee el CSV de productos exportado de Startsoft y genera una migración D1
// con los INSERT en la tabla `productos`.
//
// Uso:
//   npm run importar:productos -- <archivo.csv> [opciones]
//
// Opciones (nombre exacto del encabezado en el CSV, si la detección automática falla):
//   --codigo=<col>  --nombre=<col>  --unidad=<col>  --categoria=<col>  --codigo-barras=<col>
//   --impuesto=<col>  --costo=<col>  --precio=<col>
//
// También se puede subir el CSV desde la app (Admin > Productos), sin migración.
//   --separador=<;|,|tab>   (por defecto se detecta)
//   --nombre-migracion=<texto>  (por defecto "productos_startsoft")
//
// Los códigos repetidos en la base se actualizan (ON CONFLICT ... DO UPDATE),
// así que se puede generar una migración nueva con cada exportación. Impuesto, costo
// y precio solo se pisan si el CSV trae un valor: si faltan, queda el anterior.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodificarCsv, leerCsvProductos, normalizar, type Campo } from "../src/csvProductos.ts";

const MIGRACIONES = join(import.meta.dirname, "..", "migrations");

function parsearArgs(argv: string[]) {
  const opciones: Record<string, string> = {};
  const posicionales: string[] = [];
  for (const arg of argv) {
    const m = arg.match(/^--([^=]+)=(.*)$/);
    if (m) opciones[m[1]] = m[2];
    else posicionales.push(arg);
  }
  return { opciones, posicionales };
}

function sqlTexto(v: string | null): string {
  return v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`;
}

function sqlNumero(v: number | null): string {
  return v === null ? "NULL" : String(v);
}

function siguienteNumeroMigracion(): string {
  const numeros = readdirSync(MIGRACIONES)
    .map((f) => /^(\d+)_/.exec(f)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number);
  return String(Math.max(0, ...numeros) + 1).padStart(4, "0");
}

function main() {
  const { opciones, posicionales } = parsearArgs(process.argv.slice(2));
  const ruta = posicionales[0];
  if (!ruta) {
    console.error("Uso: npm run importar:productos -- <archivo.csv> [--codigo=<col>] [--nombre=<col>] ...");
    process.exit(1);
  }

  const texto = decodificarCsv(readFileSync(ruta));
  const campos: Campo[] = ["codigo", "nombre", "unidad", "categoria", "codigo_barras", "impuesto", "costo", "precio"];
  const pedidas = Object.fromEntries(
    campos.filter((c) => opciones[c.replace("_", "-")] !== undefined).map((c) => [c, opciones[c.replace("_", "-")]]),
  );
  let r;
  try {
    r = leerCsvProductos(texto, {
      pedidas,
      separador: opciones.separador === "tab" ? "\t" : opciones.separador,
    });
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }

  console.log(`Columnas encontradas: ${r.encabezado.join(" | ")}`);
  for (const campo of campos) console.log(`  ${campo.padEnd(13)} <- ${r.columnas[campo] ?? "(sin columna)"}`);
  const productos = r.productos;
  const { sinCodigo, sinNombre, repetidos, codificacionArreglada, numerosInvalidos } = r;

  const numeroMigracion = siguienteNumeroMigracion();
  const nombreMigracion = normalizar(opciones["nombre-migracion"] ?? "productos_startsoft").replace(/ /g, "_");
  const archivo = join(MIGRACIONES, `${numeroMigracion}_${nombreMigracion}.sql`);

  const lineas = [
    `-- Migration number: ${numeroMigracion} \t ${new Date().toISOString()}`,
    `-- Generada por scripts/importar-productos.ts desde ${ruta.split(/[\\/]/).pop()}`,
    `-- ${productos.length} productos`,
    "",
    ...productos.map((p) =>
      `INSERT INTO productos (codigo, nombre, unidad, categoria, codigo_barras, impuesto, costo, precio_venta) VALUES (` +
      `${sqlTexto(p.codigo)}, ${sqlTexto(p.nombre)}, ${sqlTexto(p.unidad)}, ${sqlTexto(p.categoria)}, ` +
      `${sqlTexto(p.codigo_barras)}, ${sqlNumero(p.impuesto)}, ${sqlNumero(p.costo)}, ${sqlNumero(p.precio)}) ` +
      `ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, unidad = excluded.unidad, categoria = excluded.categoria, ` +
      `codigo_barras = COALESCE(excluded.codigo_barras, codigo_barras), ` +
      `impuesto = COALESCE(excluded.impuesto, impuesto), costo = COALESCE(excluded.costo, costo), ` +
      `precio_venta = COALESCE(excluded.precio_venta, precio_venta);`,
    ),
    "",
  ];
  writeFileSync(archivo, lineas.join("\n"), "utf-8");

  console.log(`\n${productos.length} productos -> ${archivo}`);
  if (sinCodigo) console.warn(`  Omitidas ${sinCodigo} filas sin código.`);
  if (sinNombre) console.warn(`  Omitidas ${sinNombre} filas sin nombre.`);
  if (numerosInvalidos.length) {
    console.warn(`  ${numerosInvalidos.length} valores numéricos no se entendieron y quedaron vacíos:`);
    for (const m of numerosInvalidos.slice(0, 10)) console.warn(`    ${m}`);
    if (numerosInvalidos.length > 10) console.warn("    …");
  }
  if (codificacionArreglada) console.warn(`  ${codificacionArreglada} nombres tenían los acentos mal codificados y se corrigieron.`);
  if (repetidos) console.warn(`  ${repetidos} códigos repetidos en el CSV (quedó la última fila).`);
  console.log("\nAplicala con: npx wrangler d1 migrations apply multienvase-stock-db --local");
}

main();

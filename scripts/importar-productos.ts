// Lee el CSV de productos exportado de Startsoft y genera una migración D1
// con los INSERT en la tabla `productos`.
//
// Uso:
//   npm run importar:productos -- <archivo.csv> [opciones]
//
// Opciones (nombre exacto del encabezado en el CSV, si la detección automática falla):
//   --codigo=<col>  --nombre=<col>  --unidad=<col>  --categoria=<col>
//   --separador=<;|,|tab>   (por defecto se detecta)
//   --nombre-migracion=<texto>  (por defecto "productos_startsoft")
//
// Los códigos repetidos en la base se actualizan (ON CONFLICT ... DO UPDATE),
// así que se puede generar una migración nueva con cada exportación.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MIGRACIONES = join(import.meta.dirname, "..", "migrations");

// Encabezados posibles para cada campo, ya normalizados (minúsculas, sin acentos ni signos).
const ALIAS: Record<Campo, string[]> = {
  codigo: ["codigo", "cod", "codigo articulo", "cod articulo", "codigo producto", "cod producto", "articulo", "id"],
  nombre: ["nombre", "descripcion", "descripcion articulo", "articulo descripcion", "producto", "detalle"],
  unidad: ["unidad", "unidad medida", "unidad de medida", "um", "u m", "medida", "presentacion"],
  categoria: ["categoria", "rubro", "familia", "grupo", "linea", "seccion", "subrubro"],
};

type Campo = "codigo" | "nombre" | "unidad" | "categoria";
type Producto = Record<Campo, string | null>;

function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function leerTexto(ruta: string): string {
  const bytes = readFileSync(ruta);
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Los sistemas de Windows suelen exportar en ANSI (Windows-1252).
    texto = new TextDecoder("windows-1252").decode(bytes);
  }
  return texto.replace(/^\uFEFF/, "");
}

function detectarSeparador(primeraLinea: string): string {
  const candidatos = [";", ",", "\t", "|"];
  return candidatos.reduce((mejor, c) =>
    primeraLinea.split(c).length > primeraLinea.split(mejor).length ? c : mejor,
  );
}

// Parser CSV con soporte de comillas, comillas dobles escapadas y saltos de línea dentro de campos.
function parsearCsv(texto: string, sep: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = "";
  let entreComillas = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (entreComillas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          campo += '"';
          i++;
        } else {
          entreComillas = false;
        }
      } else {
        campo += c;
      }
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === sep) {
      fila.push(campo);
      campo = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = "";
    } else {
      campo += c;
    }
  }
  if (campo !== "" || fila.length > 0) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas.filter((f) => f.some((v) => v.trim() !== ""));
}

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

  const texto = leerTexto(ruta);
  const sepOpcion = opciones.separador === "tab" ? "\t" : opciones.separador;
  const sep = sepOpcion ?? detectarSeparador(texto.split(/\r?\n/, 1)[0]);
  const [encabezado, ...filas] = parsearCsv(texto, sep);
  if (!encabezado) {
    console.error("El CSV está vacío.");
    process.exit(1);
  }
  const encabezadoNorm = encabezado.map(normalizar);

  const indices = {} as Record<Campo, number>;
  for (const campo of Object.keys(ALIAS) as Campo[]) {
    const pedido = opciones[campo];
    const idx = pedido !== undefined
      ? encabezadoNorm.indexOf(normalizar(pedido))
      : ALIAS[campo].map((a) => encabezadoNorm.indexOf(a)).find((i) => i !== -1) ?? -1;
    if (pedido !== undefined && idx === -1) {
      console.error(`No existe la columna "${pedido}" en el CSV.`);
      process.exit(1);
    }
    indices[campo] = idx;
  }

  console.log(`Columnas encontradas: ${encabezado.join(" | ")}`);
  for (const campo of Object.keys(indices) as Campo[]) {
    const i = indices[campo];
    console.log(`  ${campo.padEnd(9)} <- ${i === -1 ? "(sin columna)" : encabezado[i]}`);
  }
  if (indices.codigo === -1 || indices.nombre === -1) {
    console.error("\nNo se encontraron las columnas de código y nombre. Indicalas con --codigo=<col> y --nombre=<col>.");
    process.exit(1);
  }

  const valor = (fila: string[], campo: Campo): string | null => {
    const i = indices[campo];
    const v = i === -1 ? "" : (fila[i] ?? "").trim().replace(/\s+/g, " ");
    return v === "" ? null : v;
  };

  const productos = new Map<string, Producto>();
  let sinCodigo = 0;
  let sinNombre = 0;
  let repetidos = 0;
  for (const fila of filas) {
    const codigo = valor(fila, "codigo");
    const nombre = valor(fila, "nombre");
    if (codigo === null) { sinCodigo++; continue; }
    if (nombre === null) { sinNombre++; continue; }
    if (productos.has(codigo)) repetidos++;
    productos.set(codigo, { codigo, nombre, unidad: valor(fila, "unidad"), categoria: valor(fila, "categoria") });
  }

  if (productos.size === 0) {
    console.error("\nNo hay productos válidos para importar.");
    process.exit(1);
  }

  const numero = siguienteNumeroMigracion();
  const nombreMigracion = normalizar(opciones["nombre-migracion"] ?? "productos_startsoft").replace(/ /g, "_");
  const archivo = join(MIGRACIONES, `${numero}_${nombreMigracion}.sql`);

  const lineas = [
    `-- Migration number: ${numero} \t ${new Date().toISOString()}`,
    `-- Generada por scripts/importar-productos.ts desde ${ruta.split(/[\\/]/).pop()}`,
    `-- ${productos.size} productos`,
    "",
    ...[...productos.values()].map((p) =>
      `INSERT INTO productos (codigo, nombre, unidad, categoria) VALUES (${sqlTexto(p.codigo)}, ${sqlTexto(p.nombre)}, ${sqlTexto(p.unidad)}, ${sqlTexto(p.categoria)}) ` +
      `ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, unidad = excluded.unidad, categoria = excluded.categoria;`,
    ),
    "",
  ];
  writeFileSync(archivo, lineas.join("\n"), "utf-8");

  console.log(`\n${productos.size} productos -> ${archivo}`);
  if (sinCodigo) console.warn(`  Omitidas ${sinCodigo} filas sin código.`);
  if (sinNombre) console.warn(`  Omitidas ${sinNombre} filas sin nombre.`);
  if (repetidos) console.warn(`  ${repetidos} códigos repetidos en el CSV (quedó la última fila).`);
  console.log("\nAplicala con: npx wrangler d1 migrations apply multienvase-stock-db --local");
}

main();

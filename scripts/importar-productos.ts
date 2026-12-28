// Lee el CSV de productos exportado de Startsoft y genera una migración D1
// con los INSERT en la tabla `productos`.
//
// Uso:
//   npm run importar:productos -- <archivo.csv> [opciones]
//
// Opciones (nombre exacto del encabezado en el CSV, si la detección automática falla):
//   --codigo=<col>  --nombre=<col>  --unidad=<col>  --categoria=<col>
//   --impuesto=<col>  --costo=<col>  --precio=<col>
//   --separador=<;|,|tab>   (por defecto se detecta)
//   --nombre-migracion=<texto>  (por defecto "productos_startsoft")
//
// Los códigos repetidos en la base se actualizan (ON CONFLICT ... DO UPDATE),
// así que se puede generar una migración nueva con cada exportación. Impuesto, costo
// y precio solo se pisan si el CSV trae un valor: si faltan, queda el anterior.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MIGRACIONES = join(import.meta.dirname, "..", "migrations");

// Encabezados posibles para cada campo, ya normalizados (minúsculas, sin acentos ni signos).
const ALIAS: Record<Campo, string[]> = {
  codigo: ["codigo", "codigo del producto", "codigo de producto", "cod", "codigo articulo", "cod articulo", "codigo producto", "cod producto", "articulo", "id"],
  nombre: ["nombre", "descripcion", "descripcion del producto", "descripcion de producto", "descripcion articulo", "articulo descripcion", "producto", "detalle"],
  unidad: ["unidad", "unidad medida", "unidad de medida", "um", "u m", "medida", "presentacion"],
  categoria: ["categoria", "rubro", "familia", "grupo", "linea", "seccion", "subrubro"],
  // Startsoft trae IMPUESTO COMPRA e IMPUESTO VENTA: para el ajuste de stock vale el de venta.
  impuesto: ["impuesto venta", "impuesto de venta", "impuesto", "iva", "tasa iva", "tasa", "gravado", "tipo iva"],
  costo: ["costo", "costo unitario", "costo del producto", "precio costo", "precio de costo", "ultimo costo", "costo promedio"],
  // Startsoft trae tres listas (PRECIO ML 1, 2 y 3): se toma la 1.
  precio: ["precio de venta", "precio venta", "precio ml 1", "precio lista 1", "precio", "pvp", "precio publico", "precio de lista", "precio lista"],
};

type Campo = "codigo" | "nombre" | "unidad" | "categoria" | "impuesto" | "costo" | "precio";
type CampoNumero = "impuesto" | "costo" | "precio";
type Producto = Record<Exclude<Campo, CampoNumero>, string | null> & Record<CampoNumero, number | null>;

// Números como los exporta un sistema en Paraguay: "31.500", "31500", "1.234.567",
// "12,5", "1.234,50" o "1,234.50". Un único separador seguido de exactamente
// 3 cifras se toma como de miles (los montos en guaraníes no tienen decimales).
function leerNumero(texto: string): number | null {
  let s = texto.replace(/[^0-9.,-]/g, "");
  if (!/\d/.test(s)) return null;
  const ultimoPunto = s.lastIndexOf(".");
  const ultimaComa = s.lastIndexOf(",");
  if (ultimoPunto !== -1 && ultimaComa !== -1) {
    const decimal = ultimoPunto > ultimaComa ? "." : ",";
    s = s.split(decimal === "." ? "," : ".").join("").replace(",", ".");
  } else {
    const sep = ultimoPunto !== -1 ? "." : ultimaComa !== -1 ? "," : null;
    if (sep) {
      const partes = s.split(sep);
      s = partes.length > 2 || partes[1].length === 3 ? partes.join("") : partes.join(".");
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Códigos de UNIDAD DE MEDIDA de Startsoft.
const UNIDADES: Record<string, string> = {
  "1": "unidad", "2": "kilo", "3": "litro", "4": "gramo", "5": "caja", "6": "metros", "7": "paquete",
};

// Algunos nombres vienen con la codificación rota una o más veces ("DOÃ‘A", "CHAMPAÃƒÂ‘ERA"):
// se vuelven a leer los caracteres como bytes de Windows-1252 y se decodifican como UTF-8
// mientras el resultado sea UTF-8 válido.
const BYTE_1252 = new Map<string, number>();
{
  const decodificador = new TextDecoder("windows-1252");
  for (let b = 0; b < 256; b++) BYTE_1252.set(decodificador.decode(new Uint8Array([b])), b);
}
function arreglarCodificacion(texto: string): string {
  let actual = texto;
  for (let vuelta = 0; vuelta < 3 && /[ÃÂ]/.test(actual); vuelta++) {
    const bytes: number[] = [];
    for (const c of actual) {
      const b = BYTE_1252.get(c) ?? (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : undefined);
      if (b === undefined) return actual;
      bytes.push(b);
    }
    try {
      actual = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
    } catch {
      return actual;
    }
  }
  return actual;
}

// "10", "10%", "IVA 10", "Gravado 5%", "Exenta".
function leerImpuesto(texto: string): number | null {
  if (/exent/i.test(texto)) return 0;
  return leerNumero(texto);
}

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
    const v = i === -1 ? "" : arreglarCodificacion((fila[i] ?? "").trim().replace(/\s+/g, " "));
    return v === "" ? null : v;
  };

  const unidad = (v: string | null) => (v !== null && UNIDADES[v]) || v;

  const productos = new Map<string, Producto>();
  let sinCodigo = 0;
  let sinNombre = 0;
  let repetidos = 0;
  let codificacionArreglada = 0;
  const numerosInvalidos: string[] = [];
  const numero = (fila: string[], campo: CampoNumero, codigo: string): number | null => {
    const v = valor(fila, campo);
    if (v === null) return null;
    const n = campo === "impuesto" ? leerImpuesto(v) : leerNumero(v);
    if (n === null || n < 0) numerosInvalidos.push(`${codigo}: ${campo} "${v}"`);
    return n === null || n < 0 ? null : n;
  };
  for (const fila of filas) {
    const codigo = valor(fila, "codigo");
    const nombre = valor(fila, "nombre");
    if (codigo === null) { sinCodigo++; continue; }
    if (nombre === null) { sinNombre++; continue; }
    if (productos.has(codigo)) repetidos++;
    if (/[ÃÂ]/.test(fila[indices.nombre] ?? "")) codificacionArreglada++;
    productos.set(codigo, {
      codigo,
      nombre,
      unidad: unidad(valor(fila, "unidad")),
      categoria: valor(fila, "categoria"),
      impuesto: numero(fila, "impuesto", codigo),
      costo: numero(fila, "costo", codigo),
      precio: numero(fila, "precio", codigo),
    });
  }

  if (productos.size === 0) {
    console.error("\nNo hay productos válidos para importar.");
    process.exit(1);
  }

  const numeroMigracion = siguienteNumeroMigracion();
  const nombreMigracion = normalizar(opciones["nombre-migracion"] ?? "productos_startsoft").replace(/ /g, "_");
  const archivo = join(MIGRACIONES, `${numeroMigracion}_${nombreMigracion}.sql`);

  const lineas = [
    `-- Migration number: ${numeroMigracion} \t ${new Date().toISOString()}`,
    `-- Generada por scripts/importar-productos.ts desde ${ruta.split(/[\\/]/).pop()}`,
    `-- ${productos.size} productos`,
    "",
    ...[...productos.values()].map((p) =>
      `INSERT INTO productos (codigo, nombre, unidad, categoria, impuesto, costo, precio_venta) VALUES (` +
      `${sqlTexto(p.codigo)}, ${sqlTexto(p.nombre)}, ${sqlTexto(p.unidad)}, ${sqlTexto(p.categoria)}, ` +
      `${sqlNumero(p.impuesto)}, ${sqlNumero(p.costo)}, ${sqlNumero(p.precio)}) ` +
      `ON CONFLICT(codigo) DO UPDATE SET nombre = excluded.nombre, unidad = excluded.unidad, categoria = excluded.categoria, ` +
      `impuesto = COALESCE(excluded.impuesto, impuesto), costo = COALESCE(excluded.costo, costo), ` +
      `precio_venta = COALESCE(excluded.precio_venta, precio_venta);`,
    ),
    "",
  ];
  writeFileSync(archivo, lineas.join("\n"), "utf-8");

  console.log(`\n${productos.size} productos -> ${archivo}`);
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

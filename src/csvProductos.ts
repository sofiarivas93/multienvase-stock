// Lectura de los CSV que exporta Startsoft: la lista de productos y las existencias.
// La usan el navegador (Admin > Productos) y scripts/importar-productos.ts, así que no
// depende ni del DOM ni de Node.

export type Campo = "codigo" | "nombre" | "unidad" | "categoria" | "codigo_barras" | "impuesto" | "costo" | "precio";
type CampoNumero = "impuesto" | "costo" | "precio";

export type ProductoCsv = { codigo: string; nombre: string } & Record<
  Exclude<Campo, CampoNumero | "codigo" | "nombre">,
  string | null
> &
  Record<CampoNumero, number | null>;

// Encabezados posibles para cada campo, ya normalizados (minúsculas, sin acentos ni signos).
export const ALIAS: Record<Campo, string[]> = {
  codigo: ["codigo", "codigo del producto", "codigo de producto", "cod", "codigo articulo", "cod articulo", "codigo producto", "cod producto", "articulo", "id"],
  nombre: ["nombre", "descripcion", "descripcion del producto", "descripcion de producto", "descripcion articulo", "articulo descripcion", "producto", "detalle"],
  unidad: ["unidad", "unidad medida", "unidad de medida", "um", "u m", "medida", "presentacion"],
  categoria: ["categoria", "rubro", "familia", "grupo", "linea", "seccion", "subrubro"],
  codigo_barras: ["codigo de barras", "codigo barras", "codigo de barra", "cod barras", "cod de barras", "barras", "ean", "ean13", "gtin"],
  // Startsoft trae IMPUESTO COMPRA e IMPUESTO VENTA: para el ajuste de stock vale el de venta.
  impuesto: ["impuesto venta", "impuesto de venta", "impuesto", "iva", "tasa iva", "tasa", "gravado", "tipo iva"],
  costo: ["costo", "costo unitario", "costo del producto", "precio costo", "precio de costo", "ultimo costo", "costo promedio"],
  // Startsoft trae tres listas (PRECIO ML 1, 2 y 3): se toma la 1.
  precio: ["precio de venta", "precio venta", "precio ml 1", "precio lista 1", "precio", "pvp", "precio publico", "precio de lista", "precio lista"],
};

const ALIAS_EXISTENCIA = ["existencia", "existencias", "stock", "stock actual", "saldo", "cantidad", "existencia actual", "stock sistema"];

// Códigos de UNIDAD DE MEDIDA de Startsoft.
export const UNIDADES: Record<string, string> = {
  "1": "unidad", "2": "kilo", "3": "litro", "4": "gramo", "5": "caja", "6": "metros", "7": "paquete",
};

// Números como los exporta un sistema en Paraguay: "31.500", "31500", "1.234.567",
// "12,5", "1.234,50" o "1,234.50". Un único separador seguido de exactamente
// 3 cifras se toma como de miles (los montos en guaraníes no tienen decimales).
export function leerNumero(texto: string): number | null {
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

// "10", "10%", "IVA 10", "Gravado 5%", "Exenta".
function leerImpuesto(texto: string): number | null {
  if (/exent/i.test(texto)) return 0;
  return leerNumero(texto);
}

// Algunos nombres vienen con la codificación rota una o más veces ("DOÃ‘A", "CHAMPAÃƒÂ‘ERA"):
// se vuelven a leer los caracteres como bytes de Windows-1252 y se decodifican como UTF-8
// mientras el resultado sea UTF-8 válido.
const BYTE_1252 = new Map<string, number>();
{
  const decodificador = new TextDecoder("windows-1252");
  for (let b = 0; b < 256; b++) BYTE_1252.set(decodificador.decode(new Uint8Array([b])), b);
}
export function arreglarCodificacion(texto: string): string {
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

export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// UTF-8 si es válido; si no, Windows-1252 (ANSI), como suelen exportar los sistemas de Windows.
export function decodificarCsv(bytes: Uint8Array): string {
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    texto = new TextDecoder("windows-1252").decode(bytes);
  }
  return texto.replace(/^\uFEFF/, "");
}

export function detectarSeparador(primeraLinea: string): string {
  const candidatos = [";", ",", "\t", "|"];
  return candidatos.reduce((mejor, c) =>
    primeraLinea.split(c).length > primeraLinea.split(mejor).length ? c : mejor,
  );
}

// Parser CSV con soporte de comillas, comillas dobles escapadas y saltos de línea dentro de campos.
export function parsearCsv(texto: string, sep: string): string[][] {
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

function tabla(texto: string, separador?: string) {
  const sep = separador ?? detectarSeparador(texto.split(/\r?\n/, 1)[0]);
  const [encabezado, ...filas] = parsearCsv(texto, sep);
  if (!encabezado) throw new Error("El archivo está vacío.");
  return { encabezado, normalizado: encabezado.map(normalizar), filas };
}

const limpio = (v: string | undefined) => arreglarCodificacion((v ?? "").trim().replace(/\s+/g, " "));

export type ResultadoProductos = {
  encabezado: string[];
  columnas: Record<Campo, string | null>; // qué columna del CSV se usó para cada campo
  productos: ProductoCsv[];
  sinCodigo: number;
  sinNombre: number;
  repetidos: number;
  codificacionArreglada: number;
  numerosInvalidos: string[];
};

// Lee la lista de productos. `pedidas` fuerza el encabezado de algún campo.
export function leerCsvProductos(
  texto: string,
  opciones: { pedidas?: Partial<Record<Campo, string>>; separador?: string } = {},
): ResultadoProductos {
  const { encabezado, normalizado, filas } = tabla(texto, opciones.separador);
  const indices = {} as Record<Campo, number>;
  for (const campo of Object.keys(ALIAS) as Campo[]) {
    const pedido = opciones.pedidas?.[campo];
    const idx = pedido !== undefined
      ? normalizado.indexOf(normalizar(pedido))
      : ALIAS[campo].map((a) => normalizado.indexOf(a)).find((i) => i !== -1) ?? -1;
    if (pedido !== undefined && idx === -1) throw new Error(`No existe la columna "${pedido}" en el CSV.`);
    indices[campo] = idx;
  }
  if (indices.codigo === -1 || indices.nombre === -1) {
    throw new Error(
      `No se encontraron las columnas de código y descripción del producto. Columnas del archivo: ${encabezado.join(", ")}.`,
    );
  }

  const valor = (fila: string[], campo: Campo): string | null => {
    const i = indices[campo];
    const v = i === -1 ? "" : limpio(fila[i]);
    return v === "" ? null : v;
  };
  const r: ResultadoProductos = {
    encabezado,
    columnas: Object.fromEntries(
      (Object.keys(indices) as Campo[]).map((c) => [c, indices[c] === -1 ? null : encabezado[indices[c]]]),
    ) as Record<Campo, string | null>,
    productos: [],
    sinCodigo: 0,
    sinNombre: 0,
    repetidos: 0,
    codificacionArreglada: 0,
    numerosInvalidos: [],
  };
  const numero = (fila: string[], campo: CampoNumero, codigo: string): number | null => {
    const v = valor(fila, campo);
    if (v === null) return null;
    const n = campo === "impuesto" ? leerImpuesto(v) : leerNumero(v);
    if (n === null || n < 0) r.numerosInvalidos.push(`${codigo}: ${campo} "${v}"`);
    return n === null || n < 0 ? null : n;
  };

  const porCodigo = new Map<string, ProductoCsv>();
  for (const fila of filas) {
    const codigo = valor(fila, "codigo");
    const nombre = valor(fila, "nombre");
    if (codigo === null) { r.sinCodigo++; continue; }
    if (nombre === null) { r.sinNombre++; continue; }
    if (porCodigo.has(codigo)) r.repetidos++;
    if (/[ÃÂ]/.test(fila[indices.nombre] ?? "")) r.codificacionArreglada++;
    const unidad = valor(fila, "unidad");
    porCodigo.set(codigo, {
      codigo,
      nombre,
      unidad: (unidad !== null && UNIDADES[unidad]) || unidad,
      categoria: valor(fila, "categoria"),
      codigo_barras: valor(fila, "codigo_barras"),
      impuesto: numero(fila, "impuesto", codigo),
      costo: numero(fila, "costo", codigo),
      precio: numero(fila, "precio", codigo),
    });
  }
  r.productos = [...porCodigo.values()];
  if (r.productos.length === 0) throw new Error("No hay productos válidos en el archivo.");
  return r;
}

export type ResultadoExistencias = {
  columnas: { codigo: string; existencia: string };
  filas: { codigo: string; cantidad: number }[];
  invalidas: string[];
};

// Lee las existencias de Startsoft: código del producto y stock.
export function leerCsvExistencias(texto: string): ResultadoExistencias {
  const { encabezado, normalizado, filas } = tabla(texto);
  const iCodigo = ALIAS.codigo.map((a) => normalizado.indexOf(a)).find((i) => i !== -1) ?? -1;
  const iExistencia = ALIAS_EXISTENCIA.map((a) => normalizado.indexOf(a)).find((i) => i !== -1) ?? -1;
  if (iCodigo === -1 || iExistencia === -1) {
    throw new Error(
      `El archivo tiene que tener una columna de código y otra de existencia (o stock). Columnas del archivo: ${encabezado.join(", ")}.`,
    );
  }
  const porCodigo = new Map<string, number>();
  const invalidas: string[] = [];
  for (const fila of filas) {
    const codigo = limpio(fila[iCodigo]);
    const texto = limpio(fila[iExistencia]);
    if (!codigo) continue;
    const n = leerNumero(texto);
    if (n === null) { invalidas.push(`${codigo}: "${texto}"`); continue; }
    // Un mismo producto en varias filas (por ejemplo, por lote): se suma.
    porCodigo.set(codigo, (porCodigo.get(codigo) ?? 0) + n);
  }
  if (porCodigo.size === 0) throw new Error("No hay existencias válidas en el archivo.");
  return {
    columnas: { codigo: encabezado[iCodigo], existencia: encabezado[iExistencia] },
    filas: [...porCodigo].map(([codigo, cantidad]) => ({ codigo, cantidad })),
    invalidas,
  };
}

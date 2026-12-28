// Búsqueda de productos por código o parte del nombre, sobre el catálogo guardado
// en el celular: funciona sin conexión. El índice se arma la primera vez que se busca
// y se rehace cuando se descarga un catálogo nuevo.
import type { Producto } from "./api";
import { todosLosProductos } from "./almacen";

type Entrada = { producto: Producto; codigo: string; nombre: string; texto: string };

let indice: Promise<Entrada[]> | null = null;
let porBarras: Promise<Map<string, Producto>> | null = null;

// Minúsculas, sin acentos y sin signos: "DOÑA ÁNGELA 26X50" -> "dona angela 26x50".
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function armar(): Promise<Entrada[]> {
  indice ??= todosLosProductos().then((productos) =>
    productos.map((p) => {
      const nombre = normalizar(p.nombre);
      return { producto: p, codigo: p.codigo.toLowerCase(), nombre, texto: `${normalizar(p.codigo)} ${nombre}` };
    }),
  );
  return indice;
}

export function invalidarIndice() {
  indice = null;
  porBarras = null;
}

// Producto por su código de barras (lo que lee la cámara en la etiqueta del fabricante).
export async function buscarPorBarras(codigo: string): Promise<Producto | undefined> {
  porBarras ??= todosLosProductos().then(
    (productos) => new Map(productos.filter((p) => p.codigo_barras).map((p) => [p.codigo_barras as string, p])),
  );
  return (await porBarras).get(codigo.trim());
}

export type Resultado = { productos: Producto[]; total: number };

// Cada palabra buscada tiene que aparecer en el código o en el nombre, en cualquier
// orden: "bolsa cristal 20x30" encuentra "BOLSA CRISTAL 20X30X50". Primero van el
// código exacto, después los códigos que empiezan igual y los nombres que empiezan
// con la primera palabra.
export async function buscarProductos(consulta: string, limite = 30): Promise<Resultado> {
  const palabras = normalizar(consulta).split(" ").filter(Boolean);
  if (palabras.length === 0) return { productos: [], total: 0 };
  const exacto = consulta.trim().toLowerCase();

  const puntaje = (e: Entrada) =>
    e.codigo === exacto ? 0 : e.codigo.startsWith(exacto) ? 1 : e.nombre.startsWith(palabras[0]) ? 2 : 3;

  const encontrados = (await armar())
    .filter((e) => palabras.every((w) => e.texto.includes(w)))
    .map((e) => ({ e, puntaje: puntaje(e) }))
    .sort((a, b) => a.puntaje - b.puntaje || a.e.producto.nombre.localeCompare(b.e.producto.nombre, "es"));

  return { productos: encontrados.slice(0, limite).map((x) => x.e.producto), total: encontrados.length };
}

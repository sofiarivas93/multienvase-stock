// Código de barras Code 128 (juego B, ASCII 32 a 126) para imprimir etiquetas con el
// código interno de los productos que no traen código de barras de fábrica. Lo lee
// cualquier lector y la cámara de la app.

// Anchos de barra/espacio de cada símbolo (0 a 106). El 106 es el de parada.
const PATRONES = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const INICIO_B = 104;
const PARADA = 106;

export function sePuedeCodificar(texto: string): boolean {
  return texto.length > 0 && /^[\x20-\x7e]+$/.test(texto);
}

// Anchos de módulo alternando barra y espacio, empezando por barra.
export function code128(texto: string): number[] {
  if (!sePuedeCodificar(texto)) throw new Error(`No se puede hacer código de barras de «${texto}».`);
  const simbolos = [INICIO_B, ...[...texto].map((c) => c.charCodeAt(0) - 32)];
  const control = simbolos.reduce((suma, s, i) => suma + s * (i === 0 ? 1 : i), 0) % 103;
  return [...simbolos, control, PARADA].flatMap((s) => [...PATRONES[s]].map(Number));
}

// SVG con las barras (sin texto), con 10 módulos de margen a cada lado.
export function svgCode128(texto: string, alto = 50): string {
  const anchos = code128(texto);
  const margen = 10;
  let x = margen;
  const barras: string[] = [];
  anchos.forEach((a, i) => {
    if (i % 2 === 0) barras.push(`<rect x="${x}" y="0" width="${a}" height="${alto}"/>`);
    x += a;
  });
  const total = x + margen;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${alto}" preserveAspectRatio="none" shape-rendering="crispEdges">${barras.join("")}</svg>`;
}

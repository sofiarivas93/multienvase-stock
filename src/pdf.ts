// Escritor mínimo de PDF: solo texto y líneas, con las fuentes estándar Helvetica y
// Helvetica-Bold (todo lector de PDF las trae, así que no se incrustan). El texto va en
// WinAnsiEncoding, que cubre el español (acentos, ñ, «», ·). Lo que no entra en esa
// codificación (emojis, por ejemplo) se escribe como "?".
//
// Las coordenadas son en puntos (1/72 de pulgada) desde la esquina de ARRIBA a la izquierda;
// el escritor las da vuelta al formato del PDF, que mide desde abajo.

export type Fuente = "normal" | "negrita";

export const A4 = { ancho: 595.28, alto: 841.89 };

// Anchos de los caracteres 32 a 126 en milésimas del tamaño de letra (métricas AFM de Adobe).
const ANCHOS_NORMAL = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const ANCHOS_NEGRITA = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
  611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// Caracteres de WinAnsi entre 0x80 y 0x9F (en Latin-1 ahí no hay nada imprimible).
const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a,
  "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97,
  "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

const INVISIBLES = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

// Texto → caracteres de un byte en WinAnsi.
function aWinAnsi(s: string): string {
  let r = "";
  for (const c of s.replace(INVISIBLES, "").normalize("NFC")) {
    const n = c.codePointAt(0) ?? 63;
    if (n === 9 || n === 10 || n === 13) r += " ";
    else if ((n >= 32 && n <= 126) || (n >= 0xa0 && n <= 0xff)) r += c;
    else if (WIN_ANSI_EXTRA[c] !== undefined) r += String.fromCharCode(WIN_ANSI_EXTRA[c]);
    else r += "?";
  }
  return r;
}

// Anchos de los caracteres de WinAnsi fuera de 32-126 que no miden como una letra.
const ANCHOS_ESPECIALES: Record<number, number> = {
  0x80: 556, 0x85: 1000, 0x89: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000,
  0x99: 1000, 0xa0: 278, 0xa1: 333, 0xab: 556, 0xb0: 400, 0xb7: 278, 0xbb: 556, 0xbf: 611, 0xaa: 370, 0xba: 365,
  0xd7: 584, 0xbc: 834, 0xbd: 834, 0xbe: 834,
};

// Ancho de un carácter ya convertido a WinAnsi. Las letras con acento miden como la letra sin
// acento; lo demás que no está en la tabla, como un número.
function anchoCaracter(c: string, fuente: Fuente): number {
  const tabla = fuente === "negrita" ? ANCHOS_NEGRITA : ANCHOS_NORMAL;
  let n = c.charCodeAt(0);
  if (n < 32 || n > 126) {
    const base = c.normalize("NFD").charCodeAt(0);
    if (ANCHOS_ESPECIALES[n] !== undefined) return ANCHOS_ESPECIALES[n];
    if (base >= 32 && base <= 126 && base !== n) n = base;
    else return 556;
  }
  return tabla[n - 32];
}

function escapar(s: string): string {
  return s.replace(/[\\()]/g, (c) => `\\${c}`);
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();

export class DocumentoPdf {
  private paginas: string[][] = [];

  get cantidadPaginas(): number {
    return this.paginas.length;
  }

  nuevaPagina(): void {
    this.paginas.push([]);
  }

  // Dibuja en la página indicada (por defecto, la última).
  private agregar(op: string, pagina?: number) {
    if (this.paginas.length === 0) this.nuevaPagina();
    this.paginas[pagina ?? this.paginas.length - 1].push(op);
  }

  ancho(texto: string, tam: number, fuente: Fuente = "normal"): number {
    let total = 0;
    for (const c of aWinAnsi(texto)) total += anchoCaracter(c, fuente);
    return (total * tam) / 1000;
  }

  // x, y: punto de arriba a la izquierda de la línea de texto. alineacion "derecha": x es el borde derecho.
  texto(
    x: number,
    y: number,
    texto: string,
    tam: number,
    opciones: { fuente?: Fuente; alineacion?: "izquierda" | "derecha"; gris?: number; pagina?: number } = {},
  ): void {
    const fuente = opciones.fuente ?? "normal";
    const xReal = opciones.alineacion === "derecha" ? x - this.ancho(texto, tam, fuente) : x;
    const base = A4.alto - y - tam * 0.8; // línea de base, un poco por debajo del borde de arriba
    const color = opciones.gris !== undefined ? `${num(opciones.gris)} g ` : "0 g ";
    this.agregar(
      `BT ${color}/${fuente === "negrita" ? "F2" : "F1"} ${num(tam)} Tf ${num(xReal)} ${num(base)} Td (${escapar(aWinAnsi(texto))}) Tj ET`,
      opciones.pagina,
    );
  }

  linea(x1: number, y1: number, x2: number, y2: number, grosor = 0.5, gris = 0.6): void {
    this.agregar(
      `${num(gris)} G ${num(grosor)} w ${num(x1)} ${num(A4.alto - y1)} m ${num(x2)} ${num(A4.alto - y2)} l S`,
    );
  }

  rectangulo(x: number, y: number, ancho: number, alto: number, gris: number): void {
    this.agregar(`${num(gris)} g ${num(x)} ${num(A4.alto - y - alto)} ${num(ancho)} ${num(alto)} re f`);
  }

  // Parte el texto en líneas que entran en el ancho; una palabra más larga que el ancho se corta.
  partir(texto: string, anchoMax: number, tam: number, fuente: Fuente = "normal"): string[] {
    const lineas: string[] = [];
    let actual = "";
    for (const palabra of texto.split(/\s+/).filter(Boolean)) {
      const prueba = actual ? `${actual} ${palabra}` : palabra;
      if (this.ancho(prueba, tam, fuente) <= anchoMax) {
        actual = prueba;
        continue;
      }
      if (actual) lineas.push(actual);
      actual = palabra;
      while (this.ancho(actual, tam, fuente) > anchoMax && actual.length > 1) {
        let corte = actual.length - 1;
        while (corte > 1 && this.ancho(actual.slice(0, corte), tam, fuente) > anchoMax) corte--;
        lineas.push(actual.slice(0, corte));
        actual = actual.slice(corte);
      }
    }
    if (actual) lineas.push(actual);
    return lineas.length ? lineas : [""];
  }

  bytes(titulo: string): Uint8Array {
    if (this.paginas.length === 0) this.nuevaPagina();
    // 1 catálogo, 2 páginas, 3 y 4 fuentes, 5 información; después, página y contenido de a pares.
    const objetos: string[] = [];
    const n = this.paginas.length;
    const idPagina = (i: number) => 6 + i * 2;
    objetos[1] = "<< /Type /Catalog /Pages 2 0 R >>";
    objetos[2] = `<< /Type /Pages /Count ${n} /Kids [${this.paginas.map((_, i) => `${idPagina(i)} 0 R`).join(" ")}] >>`;
    objetos[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
    objetos[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
    objetos[5] = `<< /Title (${escapar(aWinAnsi(titulo))}) /Producer (Multienvase stock) >>`;
    this.paginas.forEach((ops, i) => {
      const contenido = ops.join("\n");
      objetos[idPagina(i)] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(A4.ancho)} ${num(A4.alto)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idPagina(i) + 1} 0 R >>`;
      // Todo el contenido es de un byte por carácter, así que el largo en bytes es el de la cadena.
      objetos[idPagina(i) + 1] = `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`;
    });

    let salida = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const posiciones: number[] = [];
    for (let id = 1; id < objetos.length; id++) {
      posiciones[id] = salida.length;
      salida += `${id} 0 obj\n${objetos[id]}\nendobj\n`;
    }
    const inicioXref = salida.length;
    salida += `xref\n0 ${objetos.length}\n0000000000 65535 f \n`;
    for (let id = 1; id < objetos.length; id++) salida += `${String(posiciones[id]).padStart(10, "0")} 00000 n \n`;
    salida += `trailer\n<< /Size ${objetos.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`;

    const bytes = new Uint8Array(salida.length);
    for (let i = 0; i < salida.length; i++) bytes[i] = salida.charCodeAt(i) & 0xff;
    return bytes;
  }
}

// Generador mínimo de .xlsx (Office Open XML): una hoja, textos en sharedStrings
// (el formato que soportan todos los lectores) y números como números.
import { strToU8, zipSync } from "fflate";

export type Columna<T> = {
  titulo: string;
  ancho?: number; // en caracteres
  valor: (fila: T) => string | number | null;
};

function xml(s: string): string {
  return s
    // Caracteres de control que XML no admite.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function letraColumna(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PR = "http://schemas.openxmlformats.org/package/2006/relationships";

export function crearXlsx<T>(hoja: string, columnas: Columna<T>[], filas: T[]): Blob {
  return crearXlsxVarias([{ nombre: hoja, columnas, filas }]);
}

// Una hoja del libro. Las columnas y filas de cada hoja pueden ser de tipos distintos.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Hoja = { nombre: string; columnas: Columna<any>[]; filas: unknown[] };

export function crearXlsxVarias(hojas: Hoja[]): Blob {
  const textos: string[] = [];
  const indiceTexto = new Map<string, number>();
  const idTexto = (s: string) => {
    let i = indiceTexto.get(s);
    if (i === undefined) {
      i = textos.length;
      textos.push(s);
      indiceTexto.set(s, i);
    }
    return i;
  };

  // Estilo 1 = encabezado en negrita.
  const celda = (ref: string, v: string | number | null, estilo = 0): string => {
    const s = estilo ? ` s="${estilo}"` : "";
    if (v === null || v === "") return "";
    if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : "";
    return `<c r="${ref}"${s} t="s"><v>${idTexto(v)}</v></c>`;
  };

  const hojasXml = hojas.map(({ columnas, filas }) => {
    const filasXml = [
      `<row r="1">${columnas.map((c, i) => celda(`${letraColumna(i)}1`, c.titulo, 1)).join("")}</row>`,
      ...filas.map((fila, f) => {
        const r = f + 2;
        return `<row r="${r}">${columnas.map((c, i) => celda(`${letraColumna(i)}${r}`, c.valor(fila))).join("")}</row>`;
      }),
    ];
    const cols = columnas
      .map((c, i) => (c.ancho ? `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"/>` : ""))
      .join("");
    return (
      `${DECL}<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      (cols ? `<cols>${cols}</cols>` : "") +
      `<sheetData>${filasXml.join("")}</sheetData></worksheet>`
    );
  });

  const n = hojas.length;
  const archivos: Record<string, string> = {
    "[Content_Types].xml":
      `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
      `</Types>`,
    "_rels/.rels":
      `${DECL}<Relationships xmlns="${NS_PR}">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
    "xl/workbook.xml":
      `${DECL}<workbook xmlns="${NS}" xmlns:r="${NS_R}"><sheets>` +
      hojas.map((h, i) => `<sheet name="${xml(h.nombre.replace(/[\\/?*:[\]]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
      `</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      `${DECL}<Relationships xmlns="${NS_PR}">` +
      hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `<Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
      `</Relationships>`,
    "xl/styles.xml":
      `${DECL}<styleSheet xmlns="${NS}">` +
      `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
      `</styleSheet>`,
  };
  hojasXml.forEach((h, i) => (archivos[`xl/worksheets/sheet${i + 1}.xml`] = h));
  // sharedStrings al final: se llena mientras se arman las hojas.
  archivos["xl/sharedStrings.xml"] =
    `${DECL}<sst xmlns="${NS}" count="${textos.length}" uniqueCount="${textos.length}">` +
    textos.map((t) => `<si><t xml:space="preserve">${xml(t)}</t></si>`).join("") +
    `</sst>`;

  const zip = zipSync(Object.fromEntries(Object.entries(archivos).map(([k, v]) => [k, strToU8(v)])));
  return new Blob([zip], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function descargar(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

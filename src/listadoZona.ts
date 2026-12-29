// Listado de una zona para descargar (PDF) o imprimir: los productos en el orden en que se
// contaron, con el total de cada uno y las observaciones de quien contó.
import { A4, DocumentoPdf } from "./pdf";
import { formatoNumero } from "./util";

export type ListadoZona = {
  sucursal: string;
  jornada: string;
  zona: string;
  cerrada_en: string | null; // UTC; null si la zona sigue abierta (solo lo ve administración)
  conteos: {
    codigo: string;
    nombre: string;
    unidad: string | null;
    cantidad: number;
    comentario: string | null;
    creado_en: string; // UTC, en el orden en que se contó
    usuario: string | null;
  }[];
  no_encontrados: {
    codigo: string | null;
    descripcion: string;
    cantidad: number;
    creado_en: string;
    usuario: string | null;
  }[];
};

export type FilaListado = {
  codigo: string;
  nombre: string;
  unidad: string | null;
  cantidad: number; // total de todos sus conteos en la zona
  conteos: number;
  observaciones: string[];
};

// Una fila por producto, en el orden en que se contó por primera vez. Si se contó más de una
// vez en la zona, las cantidades se suman (igual que en el Resumen).
export function agrupar(conteos: ListadoZona["conteos"]): FilaListado[] {
  const filas = new Map<string, FilaListado>();
  for (const c of conteos) {
    const f = filas.get(c.codigo);
    if (f) {
      f.cantidad = Math.round((f.cantidad + c.cantidad) * 1000) / 1000;
      f.conteos++;
      if (c.comentario) f.observaciones.push(c.comentario);
    } else {
      filas.set(c.codigo, {
        codigo: c.codigo,
        nombre: c.nombre,
        unidad: c.unidad,
        cantidad: c.cantidad,
        conteos: 1,
        observaciones: c.comentario ? [c.comentario] : [],
      });
    }
  }
  return [...filas.values()];
}

export function sumaCantidades(filas: { cantidad: number }[]): number {
  return Math.round(filas.reduce((s, f) => s + f.cantidad, 0) * 1000) / 1000;
}

export function personas(l: ListadoZona): string[] {
  return [...new Set([...l.conteos, ...l.no_encontrados].map((r) => r.usuario).filter((u): u is string => !!u))];
}

const formatoFecha = new Intl.DateTimeFormat("es-PY", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export function fechaLocal(utc: string): string {
  return formatoFecha.format(new Date(`${utc.replace(" ", "T")}Z`));
}

export function cantidadConUnidad(cantidad: number, unidad: string | null): string {
  return `${formatoNumero.format(cantidad)}${unidad ? ` ${unidad}` : ""}`;
}

export function nombreArchivo(l: ListadoZona): string {
  const limpio = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  return `listado-${limpio(l.sucursal)}-${limpio(l.zona)}.pdf`;
}

// PDF

const MARGEN = 40;
const ABAJO = A4.alto - 48; // donde termina el contenido (debajo va el pie de página)
const TAM = 9;
const INTERLINEA = 11.5;
const RELLENO = 4;

type Columna = { titulo: string; x: number; ancho: number; derecha?: boolean };

export function crearPdfListado(l: ListadoZona): Uint8Array {
  const pdf = new DocumentoPdf();
  const filas = agrupar(l.conteos);
  const anchoUtil = A4.ancho - MARGEN * 2;
  let y = MARGEN;

  pdf.nuevaPagina();
  pdf.texto(MARGEN, y, `Sucursal: ${l.sucursal}`, 16, { fuente: "negrita" });
  y += 22;
  pdf.texto(MARGEN, y, `Zona: ${l.zona}`, 13, { fuente: "negrita" });
  y += 20;
  const estado = l.cerrada_en ? `Zona cerrada el ${fechaLocal(l.cerrada_en)}` : "Zona abierta: listado parcial";
  for (const linea of pdf.partir(`Jornada: ${l.jornada} · ${estado}`, anchoUtil, TAM)) {
    pdf.texto(MARGEN, y, linea, TAM, { gris: 0.3 });
    y += INTERLINEA;
  }
  const quienes = personas(l);
  const generado = `Generado el ${formatoFecha.format(new Date())}`;
  for (const linea of pdf.partir(quienes.length ? `Contaron: ${quienes.join(", ")} · ${generado}` : generado, anchoUtil, TAM)) {
    pdf.texto(MARGEN, y, linea, TAM, { gris: 0.3 });
    y += INTERLINEA;
  }
  y += 10;

  // Dibuja una tabla con salto de página; repite los títulos en cada página nueva. En una celda,
  // lo que va después de un salto de línea ("\n") es una nota y se escribe en gris.
  const tabla = (columnas: Columna[], celdas: string[][]) => {
    const cabecera = () => {
      const alto = INTERLINEA + RELLENO * 2;
      pdf.rectangulo(MARGEN, y, anchoUtil, alto, 0.92);
      for (const c of columnas) {
        pdf.texto(c.derecha ? c.x + c.ancho : c.x, y + RELLENO, c.titulo, 8.5, {
          fuente: "negrita",
          alineacion: c.derecha ? "derecha" : "izquierda",
        });
      }
      y += alto;
    };
    cabecera();
    celdas.forEach((fila) => {
      const lineas = fila.map((texto, j) =>
        texto.split("\n").flatMap((parte, p) =>
          // 2 puntos de margen para que nada toque la columna de al lado.
          pdf.partir(parte, columnas[j].ancho - 2, TAM).map((t) => ({ t, nota: p > 0 })),
        ),
      );
      const alto = Math.max(...lineas.map((ls) => ls.length)) * INTERLINEA + RELLENO * 2;
      if (y + alto > ABAJO) {
        pdf.nuevaPagina();
        y = MARGEN;
        pdf.texto(MARGEN, y, `${l.sucursal} · ${l.zona} (continuación)`, TAM, { gris: 0.3 });
        y += INTERLINEA + 6;
        cabecera();
      }
      lineas.forEach((ls, j) => {
        const c = columnas[j];
        ls.forEach(({ t, nota }, k) =>
          pdf.texto(c.derecha ? c.x + c.ancho : c.x, y + RELLENO + k * INTERLINEA, t, TAM, {
            alineacion: c.derecha ? "derecha" : "izquierda",
            gris: nota ? 0.4 : undefined,
          }),
        );
      });
      y += alto;
      pdf.linea(MARGEN, y, MARGEN + anchoUtil, y, 0.4, 0.8);
    });
  };

  // Columnas: Nº | Código | Producto | Conteo | Observación
  const col = (titulo: string, x: number, ancho: number, derecha = false): Columna => ({ titulo, x, ancho, derecha });
  const productos = [
    col("Nº", MARGEN, 20),
    col("Código", MARGEN + 24, 70),
    col("Producto", MARGEN + 98, 190),
    col("Conteo", MARGEN + 292, 62, true),
    col("Observación", MARGEN + 364, anchoUtil - 364),
  ];
  if (filas.length === 0) {
    pdf.texto(MARGEN, y, "No hay productos contados en esta zona.", 10);
    y += 18;
  } else {
    tabla(
      productos,
      filas.map((f, i) => [
        String(i + 1),
        f.codigo,
        f.conteos > 1 ? `${f.nombre}\n(${f.conteos} conteos sumados)` : f.nombre,
        cantidadConUnidad(f.cantidad, f.unidad),
        f.observaciones.join(" / "),
      ]),
    );
    y += 8;
    if (y + 30 > ABAJO) {
      pdf.nuevaPagina();
      y = MARGEN;
    }
    pdf.texto(MARGEN, y, `Productos: ${filas.length}`, 10, { fuente: "negrita" });
    pdf.texto(MARGEN + anchoUtil, y, `Total contado: ${formatoNumero.format(sumaCantidades(filas))}`, 10, {
      fuente: "negrita",
      alineacion: "derecha",
    });
    y += 14;
    pdf.texto(MARGEN + anchoUtil, y, "(suma de todas las cantidades)", 8, { alineacion: "derecha", gris: 0.4 });
    y += 18;
  }

  if (l.no_encontrados.length > 0) {
    if (y + 60 > ABAJO) {
      pdf.nuevaPagina();
      y = MARGEN;
    }
    pdf.texto(MARGEN, y, "No encontrados (no están en el catálogo)", 11, { fuente: "negrita" });
    y += 18;
    tabla(
      [
        col("Nº", MARGEN, 20),
        col("Código", MARGEN + 24, 70),
        col("Descripción", MARGEN + 98, 256),
        col("Cantidad", MARGEN + 358, 62, true),
        col("Contó", MARGEN + 430, anchoUtil - 430),
      ],
      l.no_encontrados.map((n, i) => [
        String(i + 1),
        n.codigo ?? "",
        n.descripcion,
        formatoNumero.format(n.cantidad),
        n.usuario ?? "",
      ]),
    );
  }

  // Pie de página en todas las hojas.
  const total = pdf.cantidadPaginas;
  for (let p = 0; p < total; p++) {
    pdf.texto(MARGEN, A4.alto - 32, `${l.sucursal} · ${l.zona}`, 8, { gris: 0.45, pagina: p });
    pdf.texto(A4.ancho - MARGEN, A4.alto - 32, `Página ${p + 1} de ${total}`, 8, {
      gris: 0.45, alineacion: "derecha", pagina: p,
    });
  }
  return pdf.bytes(`Listado ${l.sucursal} - ${l.zona}`);
}

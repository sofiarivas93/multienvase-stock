export const formatoNumero = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 3 });

export function mensaje(e: unknown): string {
  return e instanceof Error ? e.message : "Ocurrió un error inesperado.";
}

// Fecha local de hoy en formato YYYY-MM-DD (el de <input type="date">).
export function hoy(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// "YYYY-MM-DD" -> medianoche local de ese día.
export function inicioDelDia(fecha: string): Date {
  const [a, m, d] = fecha.split("-").map(Number);
  return new Date(a, m - 1, d);
}

// Por qué no se puede anular un registro, o null si se puede. Son las mismas reglas que
// aplica el servidor (anular en worker/index.ts): con la jornada cerrada nadie anula, y con
// la zona cerrada solo administración. Que sea lo propio lo filtra cada pantalla.
export function motivoNoAnular(
  r: { estado_jornada: string | null; zona_cerrada_en: string | null },
  esAdmin: boolean,
): string | null {
  if (r.estado_jornada === "exportada") return "Jornada cerrada";
  if (r.estado_jornada === "en_revision") return "Jornada en revisión";
  if (r.zona_cerrada_en && !esAdmin) return "Zona cerrada";
  return null;
}

// Pregunta antes de anular un conteo o un no encontrado.
export function confirmarAnulacion(r: {
  tipo: "conteo" | "no_encontrado";
  nombre: string;
  cantidad: number;
  unidad: string | null;
  usuario?: string | null;
}): boolean {
  const que = r.tipo === "conteo" ? r.nombre : `no encontrado «${r.nombre}»`;
  const cuanto = `${formatoNumero.format(r.cantidad)}${r.unidad ? ` ${r.unidad}` : ""}`;
  const quien = r.usuario ? ` (cargado por ${r.usuario})` : "";
  return window.confirm(`¿Anular ${cuanto} de ${que}${quien}? Deja de sumar en el resumen y en el Excel; si hace falta, hay que volver a contarlo.`);
}

// Nombre de zona como se guarda: sin caracteres invisibles (los que suelen venir al copiar y
// pegar, como U+2060 o U+200B) y con un solo espacio entre palabras. El servidor hace lo mismo.
export function limpiarNombre(s: string): string {
  return s.replace(/[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, "").replace(/\s+/g, " ").trim();
}

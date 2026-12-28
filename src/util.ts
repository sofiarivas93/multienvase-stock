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

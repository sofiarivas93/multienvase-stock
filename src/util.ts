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

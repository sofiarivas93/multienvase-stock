// Etiqueta «Tipo de venta» del diseño (Figma): resalta si el producto se cuenta por unidad,
// kilo o paquete. Las otras unidades de Startsoft (litro, caja, metros…) van en gris.
const COLORES: Record<string, string> = {
  unidad: "pill-unidad",
  kilo: "pill-kilo",
  paquete: "pill-paquete",
};

export function PillUnidad({ unidad }: { unidad: string | null | undefined }) {
  const texto = unidad?.trim();
  if (!texto) return null;
  const clave = texto.toLowerCase();
  return (
    <span className={`pill ${COLORES[clave] ?? "pill-otra"}`}>
      {clave.charAt(0).toUpperCase() + clave.slice(1)}
    </span>
  );
}

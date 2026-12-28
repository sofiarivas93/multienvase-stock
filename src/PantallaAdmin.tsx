import { useState } from "react";
import type { Sucursal } from "./api";
import { AdminCostos } from "./AdminCostos";
import { AdminEtiquetas } from "./AdminEtiquetas";
import { AdminProductos } from "./AdminProductos";
import { AdminUsuarios } from "./AdminUsuarios";

const SECCIONES = [
  { id: "usuarios", titulo: "Usuarios" },
  { id: "productos", titulo: "Productos" },
  { id: "costos", titulo: "Costos" },
  { id: "etiquetas", titulo: "Etiquetas" },
] as const;

type Seccion = (typeof SECCIONES)[number]["id"];

// Administración: usuarios, productos y existencias de Startsoft, costos y etiquetas.
export function PantallaAdmin({ sucursal, sucursales }: { sucursal: Sucursal; sucursales: Sucursal[] }) {
  const [seccion, setSeccion] = useState<Seccion>("usuarios");

  return (
    <main className="contenido">
      <nav className="segmentos" aria-label="Secciones de administración">
        {SECCIONES.map((s) => (
          <button
            key={s.id}
            type="button"
            className="segmento"
            aria-pressed={seccion === s.id}
            onClick={() => setSeccion(s.id)}
          >
            {s.titulo}
          </button>
        ))}
      </nav>
      {seccion === "usuarios" && <AdminUsuarios sucursales={sucursales} />}
      {seccion === "productos" && <AdminProductos sucursal={sucursal} />}
      {seccion === "costos" && <AdminCostos sucursal={sucursal} />}
      {seccion === "etiquetas" && <AdminEtiquetas />}
    </main>
  );
}

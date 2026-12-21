import { useEffect, useState } from "react";
import { obtenerSucursales, type Sucursal } from "./api";
import { EstadoConexion } from "./EstadoConexion";
import { PantallaConteo } from "./PantallaConteo";
import { PantallaResumen } from "./PantallaResumen";
import { iniciarSincronizacion } from "./sincronizacion";
import { mensaje } from "./util";
import "./App.css";

const CLAVE_SUCURSAL = "sucursal_id";
const CLAVE_SUCURSALES = "sucursales";

// Última lista de sucursales recibida, para poder elegir sucursal sin conexión.
function sucursalesGuardadas(): Sucursal[] {
  try {
    const lista = JSON.parse(localStorage.getItem(CLAVE_SUCURSALES) ?? "[]");
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

type Vista = "contar" | "resumen";

// La pantalla actual va en el hash (#resumen) para que el botón "atrás" del celular funcione.
function vistaDelHash(): Vista {
  return location.hash === "#resumen" ? "resumen" : "contar";
}

export default function App() {
  const [sucursales, setSucursales] = useState<Sucursal[]>(sucursalesGuardadas);
  const [errorSucursales, setErrorSucursales] = useState<string | null>(null);
  const [sucursalId, setSucursalId] = useState<number | null>(() => {
    const guardada = Number(localStorage.getItem(CLAVE_SUCURSAL));
    return guardada > 0 ? guardada : null;
  });
  const [vista, setVista] = useState<Vista>(vistaDelHash);

  useEffect(() => {
    iniciarSincronizacion();
    obtenerSucursales()
      .then((lista) => {
        localStorage.setItem(CLAVE_SUCURSALES, JSON.stringify(lista));
        setSucursales(lista);
        setSucursalId((actual) => (lista.some((s) => s.id === actual) ? actual : null));
      })
      .catch((e) => {
        // Sin conexión alcanza con la lista guardada; solo se avisa si no hay ninguna.
        if (sucursalesGuardadas().length === 0) setErrorSucursales(mensaje(e));
      });
  }, []);

  useEffect(() => {
    const alCambiar = () => setVista(vistaDelHash());
    window.addEventListener("hashchange", alCambiar);
    return () => window.removeEventListener("hashchange", alCambiar);
  }, []);

  function elegirSucursal(id: number | null) {
    setSucursalId(id);
    if (id) localStorage.setItem(CLAVE_SUCURSAL, String(id));
    else localStorage.removeItem(CLAVE_SUCURSAL);
  }

  const sucursal = sucursales.find((s) => s.id === sucursalId);

  return (
    <div className="app">
      <header className="cabecera">
        <h1>Conteo de stock</h1>
        <label className="campo">
          <span className="etiqueta">Sucursal</span>
          <select
            className="control"
            value={sucursalId ?? ""}
            onChange={(e) => elegirSucursal(e.target.value ? Number(e.target.value) : null)}
            disabled={sucursales.length === 0}
          >
            <option value="">{sucursales.length ? "Elegí la sucursal…" : "Cargando…"}</option>
            {sucursales.map((s) => (
              <option key={s.id} value={s.id}>{s.nombre}</option>
            ))}
          </select>
        </label>
        {errorSucursales && <p className="aviso aviso-error">{errorSucursales}</p>}
        <EstadoConexion />
        {sucursal && (
          <nav className="pestanas">
            <a href="#" className="pestana" aria-current={vista === "contar" ? "page" : undefined}>Contar</a>
            <a href="#resumen" className="pestana" aria-current={vista === "resumen" ? "page" : undefined}>Resumen</a>
          </nav>
        )}
      </header>

      {!sucursal ? (
        <main className="contenido">
          <p className="vacio">Elegí la sucursal donde estás contando para empezar.</p>
        </main>
      ) : vista === "contar" ? (
        <PantallaConteo key={sucursal.id} sucursalId={sucursal.id} />
      ) : (
        <PantallaResumen key={sucursal.id} sucursal={sucursal} />
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { cerrarSesionServidor, obtenerSucursales, obtenerUsuarioActual, type Sucursal } from "./api";
import { EstadoConexion } from "./EstadoConexion";
import { PantallaConteo } from "./PantallaConteo";
import { PantallaIngreso } from "./PantallaIngreso";
import { PantallaResumen } from "./PantallaResumen";
import { actualizarUsuario, olvidarSesion, useUsuario } from "./sesion";
import { iniciarSincronizacion, sePuedeEnviar, useSincronizacion } from "./sincronizacion";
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
  const usuario = useUsuario();
  const { pendientes } = useSincronizacion();
  const [sucursales, setSucursales] = useState<Sucursal[]>(sucursalesGuardadas);
  const [errorSucursales, setErrorSucursales] = useState<string | null>(null);
  const [sucursalElegida, setSucursalElegida] = useState<number | null>(() => {
    const guardada = Number(localStorage.getItem(CLAVE_SUCURSAL));
    return guardada > 0 ? guardada : null;
  });
  const [vista, setVista] = useState<Vista>(vistaDelHash);

  useEffect(() => {
    iniciarSincronizacion();
  }, []);

  // Con sesión: se confirma que siga vigente (y se toman cambios de nombre o rol)
  // y se bajan las sucursales. Sin conexión alcanza con lo guardado.
  const usuarioId = usuario?.id;
  useEffect(() => {
    if (usuarioId === undefined) return;
    obtenerUsuarioActual().then(actualizarUsuario).catch(() => {});
    obtenerSucursales()
      .then((lista) => {
        localStorage.setItem(CLAVE_SUCURSALES, JSON.stringify(lista));
        setSucursales(lista);
        setErrorSucursales(null);
      })
      .catch((e) => {
        if (sucursalesGuardadas().length === 0) setErrorSucursales(mensaje(e));
      });
  }, [usuarioId]);

  useEffect(() => {
    const alCambiar = () => setVista(vistaDelHash());
    window.addEventListener("hashchange", alCambiar);
    return () => window.removeEventListener("hashchange", alCambiar);
  }, []);

  if (!usuario) return <PantallaIngreso />;

  // Si todavía no eligió sucursal en este celular, se propone la habitual del usuario.
  const sucursalId = sucursalElegida ?? usuario.sucursal_id;
  const sucursal = sucursales.find((s) => s.id === sucursalId);
  const esAdmin = usuario.rol === "admin";
  const vistaActual: Vista = esAdmin ? vista : "contar";

  function elegirSucursal(id: number | null) {
    setSucursalElegida(id);
    if (id) localStorage.setItem(CLAVE_SUCURSAL, String(id));
    else localStorage.removeItem(CLAVE_SUCURSAL);
  }

  async function salir() {
    const propios = pendientes.filter(sePuedeEnviar).length;
    const aviso =
      propios > 0
        ? `Tenés ${propios} ${propios === 1 ? "registro" : "registros"} sin enviar. Quedan guardados en el celular y se envían cuando vuelvas a entrar. ¿Salir igual?`
        : "¿Salir? Para volver a contar vas a necesitar tu usuario y PIN, y conexión a internet.";
    if (!window.confirm(aviso)) return;
    await cerrarSesionServidor();
    olvidarSesion();
  }

  return (
    <div className="app">
      <header className="cabecera">
        <div className="cabecera-fila">
          <h1>Conteo de stock</h1>
          <span className="usuario">
            {usuario.nombre}
            <button type="button" className="enlace" onClick={() => void salir()}>Salir</button>
          </span>
        </div>
        <label className="campo">
          <span className="etiqueta">Sucursal</span>
          <select
            className="control"
            value={sucursal ? sucursal.id : ""}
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
        {sucursal && esAdmin && (
          <nav className="pestanas">
            <a href="#" className="pestana" aria-current={vistaActual === "contar" ? "page" : undefined}>Contar</a>
            <a href="#resumen" className="pestana" aria-current={vistaActual === "resumen" ? "page" : undefined}>Resumen</a>
          </nav>
        )}
      </header>

      {!sucursal ? (
        <main className="contenido">
          <p className="vacio">Elegí la sucursal donde estás contando para empezar.</p>
        </main>
      ) : vistaActual === "contar" ? (
        <PantallaConteo key={sucursal.id} sucursalId={sucursal.id} />
      ) : (
        <PantallaResumen key={sucursal.id} sucursal={sucursal} />
      )}
    </div>
  );
}

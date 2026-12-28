import { useEffect, useState } from "react";
import { corregirCosto, obtenerCostos, obtenerJornadas, type CostoProducto, type Jornada, type Sucursal } from "./api";
import { leerNumero } from "./csvProductos";
import { formatoNumero, mensaje } from "./util";

// Costos: revisar y corregir el costo de lo contado antes de exportar. El corregido
// va al Excel en lugar del de Startsoft; vaciarlo vuelve al de Startsoft.
export function AdminCostos({ sucursal }: { sucursal: Sucursal }) {
  const [jornada, setJornada] = useState<Jornada | null | undefined>(undefined);
  const [soloFaltantes, setSoloFaltantes] = useState(true);
  const [busqueda, setBusqueda] = useState("");
  const [consulta, setConsulta] = useState<string | null>(null);
  const [productos, setProductos] = useState<{ clave: string; lista: CostoProducto[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;
    obtenerJornadas(sucursal.id)
      .then((js) => vigente && setJornada(js.find((j) => j.estado !== "exportada") ?? js[0] ?? null))
      .catch((e) => vigente && setError(mensaje(e)));
    return () => {
      vigente = false;
    };
  }, [sucursal.id]);

  const clave = `${jornada?.id}|${soloFaltantes}|${consulta}|${recarga}`;
  useEffect(() => {
    if (jornada === undefined) return;
    if (!consulta && !jornada) return;
    let vigente = true;
    obtenerCostos(consulta ? { q: consulta } : { jornadaId: (jornada as Jornada).id, soloFaltantes })
      .then((lista) => vigente && setProductos({ clave, lista }))
      .catch((e) => vigente && setError(mensaje(e)));
    return () => {
      vigente = false;
    };
  }, [jornada, soloFaltantes, consulta, clave]);

  const lista = productos?.lista ?? [];
  return (
    <>
      <p className="detalle">
        El Excel lleva el costo de Startsoft salvo que lo corrijas acá. Corregilo cuando en Startsoft está en 0, vacío o
        mal (el costeo es PPP: confirmalo con contabilidad).
      </p>
      <form
        className="fila"
        onSubmit={(e) => {
          e.preventDefault();
          setConsulta(busqueda.trim() || null);
        }}
      >
        <input
          className="control"
          type="search"
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
            if (!e.target.value.trim()) setConsulta(null);
          }}
          placeholder="Buscar cualquier producto…"
        />
        <button type="submit" className="boton boton-chico" disabled={busqueda.trim().length < 2}>Buscar</button>
      </form>
      {!consulta && jornada && (
        <label className="check">
          <input type="checkbox" checked={soloFaltantes} onChange={(e) => setSoloFaltantes(e.target.checked)} />
          <span>Solo los contados en «{jornada.nombre}» con costo 0 o vacío</span>
        </label>
      )}
      {!consulta && jornada === null && <p className="vacio">No hay jornadas en esta sucursal: buscá el producto.</p>}
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      {productos?.clave !== clave && (consulta || jornada) ? (
        <p className="vacio">Cargando…</p>
      ) : lista.length === 0 ? (
        (consulta || jornada) && (
          <p className="vacio">
            {consulta ? "No hay productos con esa búsqueda." : soloFaltantes ? "Ningún producto contado tiene costo 0 o vacío." : "Todavía no hay conteos en la jornada."}
          </p>
        )
      ) : (
        <ul className="lista">
          {lista.map((p) => (
            <FilaCosto key={p.codigo} p={p} onGuardado={() => setRecarga((k) => k + 1)} onError={setError} />
          ))}
        </ul>
      )}
    </>
  );
}

function FilaCosto({ p, onGuardado, onError }: { p: CostoProducto; onGuardado: () => void; onError: (e: string) => void }) {
  const [valor, setValor] = useState(p.costo_corregido !== null ? String(p.costo_corregido) : "");
  const [guardando, setGuardando] = useState(false);
  const numero = valor.trim() === "" ? null : leerNumero(valor);
  const invalido = valor.trim() !== "" && (numero === null || numero < 0);
  const cambio = numero !== p.costo_corregido && !invalido;

  async function guardar(costo: number | null) {
    setGuardando(true);
    try {
      await corregirCosto(p.codigo, costo);
      onGuardado();
    } catch (e) {
      onError(mensaje(e));
    } finally {
      setGuardando(false);
    }
  }

  const vale = p.costo_corregido ?? p.costo_startsoft;
  return (
    <li className="zona">
      <div className="zona-cabecera">
        <span className="item-nombre">{p.nombre}</span>
        <span className={`chip ${vale ? "chip-ok" : "chip-pendiente"}`}>{vale ? formatoNumero.format(vale) : "Sin costo"}</span>
      </div>
      <p className="item-detalle">
        <span className="codigo">{p.codigo}</span> · Startsoft: {p.costo_startsoft ? formatoNumero.format(p.costo_startsoft) : "0"}
        {p.precio_venta ? <> · precio {formatoNumero.format(p.precio_venta)}</> : null}
        {p.costo_corregido !== null && <> · corregido{p.corregido_por ? ` por ${p.corregido_por}` : ""}</>}
      </p>
      <form
        className="fila"
        onSubmit={(e) => {
          e.preventDefault();
          if (cambio) void guardar(numero);
        }}
      >
        <input
          className="control"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          inputMode="decimal"
          placeholder="Costo corregido"
          aria-invalid={invalido}
          aria-label={`Costo corregido de ${p.nombre}`}
        />
        <button type="submit" className="boton boton-chico" disabled={!cambio || guardando}>
          {guardando ? "…" : valor.trim() === "" && p.costo_corregido !== null ? "Quitar" : "Guardar"}
        </button>
      </form>
    </li>
  );
}

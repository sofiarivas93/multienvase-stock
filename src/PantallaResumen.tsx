import { useEffect, useState } from "react";
import { obtenerNoEncontrados, obtenerResumen, type FilaResumen, type NoEncontrado, type Sucursal } from "./api";
import { crearXlsx, descargar } from "./excel";
import { useSincronizacion } from "./sincronizacion";
import { codigosStartsoft, columnasStartsoft, faltanDatos, HOJA_STARTSOFT } from "./startsoft";
import { formatoNumero, hoy, inicioDelDia, mensaje } from "./util";

const formatoHora = new Intl.DateTimeFormat("es-PY", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

// creado_en viene en UTC sin zona: "YYYY-MM-DD HH:MM:SS".
function horaLocal(utc: string): string {
  return formatoHora.format(new Date(`${utc.replace(" ", "T")}Z`));
}

function nombreArchivo(sucursal: Sucursal, desde: string, hasta: string): string {
  const slug = sucursal.nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();
  return `ajuste_stock_${slug}_${desde === hasta ? desde : `${desde}_a_${hasta}`}.xlsx`;
}

type Respuesta =
  | { clave: string; tipo: "error"; mensaje: string }
  | { clave: string; tipo: "listo"; filas: FilaResumen[]; noEncontrados: NoEncontrado[] };

export function PantallaResumen({ sucursal }: { sucursal: Sucursal }) {
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hoy);
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const [recarga, setRecarga] = useState(0);

  const sinEnviar = useSincronizacion().pendientes.filter((p) => p.sucursal_id === sucursal.id).length;
  const rangoValido = desde !== "" && hasta !== "" && desde <= hasta;
  // Mientras no llegue la respuesta de la consulta actual, se muestra "Cargando…".
  const clave = `${sucursal.id}|${desde}|${hasta}|${recarga}`;
  const estado = respuesta?.clave === clave ? respuesta : { tipo: "cargando" as const };

  useEffect(() => {
    if (!rangoValido) return;
    let vigente = true;
    const fin = inicioDelDia(hasta);
    fin.setDate(fin.getDate() + 1);
    Promise.all([
      obtenerResumen(sucursal.id, inicioDelDia(desde), fin),
      obtenerNoEncontrados(sucursal.id, inicioDelDia(desde), fin),
    ])
      .then(([filas, noEncontrados]) => vigente && setRespuesta({ clave, tipo: "listo", filas, noEncontrados }))
      .catch((e) => vigente && setRespuesta({ clave, tipo: "error", mensaje: mensaje(e) }));
    return () => {
      vigente = false;
    };
  }, [sucursal.id, desde, hasta, rangoValido, clave]);

  const filas = estado.tipo === "listo" ? estado.filas : [];
  const noEncontrados = estado.tipo === "listo" ? estado.noEncontrados : [];
  const totalConteos = filas.reduce((s, f) => s + f.conteos, 0);
  const codigos = codigosStartsoft(sucursal);
  const incompletos = filas.filter(faltanDatos).length;

  function bajarExcel() {
    descargar(crearXlsx(HOJA_STARTSOFT, columnasStartsoft(sucursal), filas), nombreArchivo(sucursal, desde, hasta));
  }

  return (
    <>
      <main className="contenido">
        <div className="fila">
          <label className="campo campo-fecha">
            <span className="etiqueta">Desde</span>
            <input type="date" className="control" value={desde} max={hasta || undefined}
              onChange={(e) => setDesde(e.target.value)} />
          </label>
          <label className="campo campo-fecha">
            <span className="etiqueta">Hasta</span>
            <input type="date" className="control" value={hasta} min={desde || undefined}
              onChange={(e) => setHasta(e.target.value)} />
          </label>
        </div>

        {sinEnviar > 0 && (
          <p className="aviso aviso-pendiente">
            Hay {sinEnviar} {sinEnviar === 1 ? "registro" : "registros"} de esta sucursal guardados en el celular que
            todavía no se enviaron: no aparecen en el resumen ni en el Excel.
          </p>
        )}

        {!rangoValido ? (
          <p className="aviso aviso-error">Elegí un rango válido: "Desde" no puede ser posterior a "Hasta".</p>
        ) : estado.tipo === "cargando" ? (
          <p className="vacio">Cargando…</p>
        ) : estado.tipo === "error" ? (
          <div className="aviso aviso-error" role="alert">
            {estado.mensaje}{" "}
            <button type="button" className="enlace" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button>
          </div>
        ) : filas.length === 0 && noEncontrados.length === 0 ? (
          <p className="vacio">No hay conteos en {sucursal.nombre} para estas fechas.</p>
        ) : (
          <>
            {codigos.provisorios && (
              <p className="aviso aviso-pendiente">
                Faltan los códigos de Startsoft de esta sucursal. El Excel sale con sucursal {codigos.sucursal} y
                depósito {codigos.deposito}: revisalos antes de importarlo.
              </p>
            )}
            {incompletos > 0 && (
              <p className="aviso aviso-pendiente">
                {incompletos === 1 ? "1 producto no tiene" : `${incompletos} productos no tienen`} impuesto, costo o
                precio de venta cargado: en el Excel esas celdas quedan vacías.
              </p>
            )}
            {filas.length === 0 && <p className="vacio">No hay conteos de productos del catálogo para estas fechas.</p>}
            {filas.length > 0 && (
              <p className="totales">
                <strong>{filas.length}</strong> {filas.length === 1 ? "producto" : "productos"} ·{" "}
                {totalConteos} {totalConteos === 1 ? "conteo" : "conteos"}
              </p>
            )}
            {filas.length > 0 && (
              <ul className="lista">
                {filas.map((f) => (
                  <li key={f.codigo} className="item">
                    <div className="item-texto">
                      <p className="item-nombre">{f.nombre}</p>
                      <p className="item-detalle">
                        <span className="codigo">{f.codigo}</span>
                        {" · "}
                        {f.conteos > 1 ? `${f.conteos} conteos, último ` : ""}
                        {horaLocal(f.ultimo)}
                      </p>
                    </div>
                    <p className="item-cantidad">
                      {formatoNumero.format(f.cantidad)}
                      {f.unidad && <span className="item-unidad"> {f.unidad}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {noEncontrados.length > 0 && (
              <section className="seccion">
                <h2 className="seccion-titulo">
                  Productos no encontrados ({noEncontrados.length})
                </h2>
                <p className="detalle">
                  No están en el catálogo de Startsoft y no van en el Excel: hay que darlos de alta y cargar su stock
                  aparte.
                </p>
                <ul className="lista">
                  {noEncontrados.map((n) => (
                    <li key={n.id} className="item">
                      <div className="item-texto">
                        <p className="item-nombre">{n.descripcion}</p>
                        <p className="item-detalle">
                          {n.codigo && <><span className="codigo">{n.codigo}</span>{" · "}</>}
                          {n.usuario ?? "sin usuario"} · {horaLocal(n.creado_en)}
                        </p>
                      </div>
                      <p className="item-cantidad">{formatoNumero.format(n.cantidad)}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </main>

      <footer className="barra-inferior">
        <button type="button" className="boton" onClick={bajarExcel} disabled={filas.length === 0 || !rangoValido}>
          Descargar Excel
        </button>
      </footer>
    </>
  );
}

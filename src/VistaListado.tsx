import { useEffect, useState } from "react";
import { obtenerListadoZona } from "./api";
import { descargar } from "./excel";
import {
  agrupar, cantidadConUnidad, crearPdfListado, fechaLocal, nombreArchivo, personas, sumaCantidades, type ListadoZona,
} from "./listadoZona";
import { formatoNumero, mensaje } from "./util";

// Listado de una zona: los productos en el orden en que se contaron, con su total y las
// observaciones. Se descarga como PDF o se imprime (window.print, con los estilos @media print
// que muestran solo .hoja-listado). Lo usan el empleado (zona cerrada) y administración.
export function VistaListado({ jornadaId, zonaId, sinEnviar = 0, onVolver }: {
  jornadaId: number;
  zonaId: number;
  sinEnviar?: number; // conteos de esta zona que siguen en el celular: el listado no los trae
  onVolver: () => void;
}) {
  const clave = `${jornadaId}|${zonaId}`;
  const [respuesta, setRespuesta] = useState<{ clave: string; listado: ListadoZona } | { clave: string; error: string } | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [errorPdf, setErrorPdf] = useState<string | null>(null);

  useEffect(() => {
    let vigente = true;
    obtenerListadoZona(jornadaId, zonaId)
      .then((listado) => vigente && setRespuesta({ clave, listado }))
      .catch((e) => vigente && setRespuesta({ clave, error: mensaje(e) }));
    return () => {
      vigente = false;
    };
  }, [jornadaId, zonaId, clave, recarga]);

  const actual = respuesta?.clave === clave ? respuesta : null;
  const volver = (
    <button type="button" className="enlace enlace-volver" onClick={onVolver}>
      ← Volver
    </button>
  );

  if (!actual) {
    return (
      <main className="contenido">
        {volver}
        <p className="vacio">Cargando el listado…</p>
      </main>
    );
  }
  if ("error" in actual) {
    return (
      <main className="contenido">
        {volver}
        <div className="aviso aviso-error" role="alert">
          {actual.error} Para ver el listado hace falta conexión.{" "}
          <button type="button" className="enlace" onClick={() => setRecarga((k) => k + 1)}>Reintentar</button>
        </div>
      </main>
    );
  }

  const l = actual.listado;
  const filas = agrupar(l.conteos);
  const quienes = personas(l);

  function descargarPdf() {
    setErrorPdf(null);
    try {
      descargar(new Blob([crearPdfListado(l) as BlobPart], { type: "application/pdf" }), nombreArchivo(l));
    } catch (e) {
      setErrorPdf(mensaje(e));
    }
  }

  return (
    <>
      <main className="contenido">
        {volver}
        {sinEnviar > 0 && (
          <p className="aviso aviso-pendiente">
            Hay {sinEnviar} {sinEnviar === 1 ? "conteo" : "conteos"} de esta zona sin enviar en el celular: el listado
            todavía no {sinEnviar === 1 ? "lo incluye" : "los incluye"}. Conectate y esperá a que se envíen.
          </p>
        )}
        {errorPdf && <p className="aviso aviso-error" role="alert">{errorPdf}</p>}

        <section className="hoja-listado">
          <h2 className="listado-sucursal">Sucursal: {l.sucursal}</h2>
          <h3 className="listado-zona">Zona: {l.zona}</h3>
          <p className="detalle">
            Jornada: {l.jornada} · {l.cerrada_en ? `Zona cerrada el ${fechaLocal(l.cerrada_en)}` : "Zona abierta: listado parcial"}
          </p>
          {quienes.length > 0 && <p className="detalle">Contaron: {quienes.join(", ")}</p>}

          {filas.length === 0 ? (
            <p className="vacio">No hay productos contados en esta zona.</p>
          ) : (
            <>
              {/* En pantalla: lista para el celular. */}
              <ol className="lista listado-lista solo-pantalla">
                {filas.map((f, i) => (
                  <li key={f.codigo} className="item">
                    <span className="listado-numero">{i + 1}</span>
                    <div className="item-texto">
                      <p className="item-nombre">{f.nombre}</p>
                      <p className="item-detalle">
                        <span className="codigo">{f.codigo}</span>
                        {f.conteos > 1 && <> · {f.conteos} conteos sumados</>}
                      </p>
                      {f.observaciones.length > 0 && <p className="comentario">«{f.observaciones.join(" / ")}»</p>}
                    </div>
                    <p className="item-cantidad">
                      {formatoNumero.format(f.cantidad)}
                      {f.unidad && <span className="item-unidad"> {f.unidad}</span>}
                    </p>
                  </li>
                ))}
              </ol>

              {/* Al imprimir: tabla como la del PDF. */}
              <table className="tabla-listado solo-impresion">
                <thead>
                  <tr>
                    <th>Nº</th>
                    <th>Código</th>
                    <th>Producto</th>
                    <th className="numero">Conteo</th>
                    <th>Observación</th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f, i) => (
                    <tr key={f.codigo}>
                      <td>{i + 1}</td>
                      <td>{f.codigo}</td>
                      <td>
                        {f.nombre}
                        {f.conteos > 1 && <span className="tabla-nota"> ({f.conteos} conteos sumados)</span>}
                      </td>
                      <td className="numero">{cantidadConUnidad(f.cantidad, f.unidad)}</td>
                      <td>{f.observaciones.join(" / ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <p className="listado-total">
                <span>Productos: <strong>{filas.length}</strong></span>
                <span>Total contado: <strong>{formatoNumero.format(sumaCantidades(filas))}</strong></span>
              </p>
            </>
          )}

          {l.no_encontrados.length > 0 && (
            <>
              <h3 className="seccion-titulo">No encontrados (no están en el catálogo)</h3>
              <ol className="lista listado-lista">
                {l.no_encontrados.map((n, i) => (
                  <li key={i} className="item">
                    <span className="listado-numero">{i + 1}</span>
                    <div className="item-texto">
                      <p className="item-nombre">{n.descripcion}</p>
                      <p className="item-detalle">
                        {n.codigo && <><span className="codigo">{n.codigo}</span> · </>}
                        {n.usuario ?? ""}
                      </p>
                    </div>
                    <p className="item-cantidad">{formatoNumero.format(n.cantidad)}</p>
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      </main>

      <footer className="barra-inferior barra-dos">
        <button type="button" className="boton boton-claro" onClick={() => window.print()}>
          Imprimir
        </button>
        <button type="button" className="boton" onClick={descargarPdf}>
          Descargar PDF
        </button>
      </footer>
    </>
  );
}

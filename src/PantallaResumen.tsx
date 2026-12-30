import { useEffect, useState } from "react";
import {
  cambiarEstadoJornada, obtenerJornadas, obtenerNoEncontrados, obtenerResumen, obtenerSinContar,
  obtenerRegistros, type FilaResumen, type Jornada, type NoEncontrado, type Registro, type Sucursal,
} from "./api";
import { Confirmar, TextoCerrarDefinitivamente } from "./Confirmar";
import { crearXlsx, descargar } from "./excel";
import { DetalleProducto } from "./DetalleProducto";
import { anularRegistro, useSincronizacion } from "./sincronizacion";
import {
  codigosStartsoft, columnasStartsoft, diferencia, diferenciaGrande, faltanDatos, HOJA_STARTSOFT,
} from "./startsoft";
import { actualizarJornada } from "./jornada";
import { descargarReporteControl } from "./reporteControl";
import { confirmarAnulacion, formatoNumero, mensaje } from "./util";

// El reporte de control (src/reporteControl.ts) está oculto por ahora: poner en true para mostrarlo.
const MOSTRAR_REPORTE_CONTROL = false;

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

function slug(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();
}

const ESTADOS: Record<Jornada["estado"], string> = {
  abierta: "abierta",
  en_revision: "en revisión",
  exportada: "cerrada definitivamente", // el estado se llama «exportada» en la base
};

type Respuesta =
  | { clave: string; tipo: "error"; mensaje: string }
  | { clave: string; tipo: "listo"; filas: FilaResumen[]; noEncontrados: NoEncontrado[]; anulados: Registro[] };

// Resumen y Excel de una jornada: suma lo que vale (ronda actual de cada zona, sin
// anulados). Descargar el Excel no cambia la jornada; cerrarla definitivamente es otro botón.
export function PantallaResumen({ sucursal }: { sucursal: Sucursal }) {
  const [jornadas, setJornadas] = useState<Jornada[] | null>(null);
  const [errorJornadas, setErrorJornadas] = useState<string | null>(null);
  const [jornadaElegida, setJornadaElegida] = useState<number | null>(null);
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const [recarga, setRecarga] = useState(0);
  // Producto desplegado para ver cada conteo y anular el que esté mal.
  const [abierto, setAbierto] = useState<string | null>(null);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [errorAnular, setErrorAnular] = useState<string | null>(null);

  const sinEnviar = useSincronizacion().pendientes.filter((p) => p.sucursal_id === sucursal.id).length;
  const [cerrando, setCerrando] = useState(false);
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  const [soloDiferencias, setSoloDiferencias] = useState(false);
  const [soloComentarios, setSoloComentarios] = useState(false);
  const [verAnulados, setVerAnulados] = useState(false);
  const [armandoReporte, setArmandoReporte] = useState(false);
  const [sinContar, setSinContar] = useState<{ jornada: number; lista: Awaited<ReturnType<typeof obtenerSinContar>> } | null>(null);

  useEffect(() => {
    let vigente = true;
    obtenerJornadas(sucursal.id)
      .then((lista) => vigente && setJornadas(lista))
      .catch((e) => vigente && setErrorJornadas(mensaje(e)));
    return () => {
      vigente = false;
    };
  }, [sucursal.id, recarga]);

  // Por defecto, la jornada activa (o la última).
  const jornada =
    jornadas?.find((j) => j.id === jornadaElegida) ?? jornadas?.find((j) => j.estado !== "exportada") ?? jornadas?.[0] ?? null;

  // Mientras no llegue la respuesta de la consulta actual, se muestra "Cargando…";
  // si solo se recarga (por ejemplo, después de anular), queda la lista anterior.
  const base = `${jornada?.id}|`;
  const clave = `${base}${recarga}`;
  const estado = respuesta?.clave.startsWith(base) ? respuesta : { tipo: "cargando" as const };

  const jornadaId = jornada?.id;
  useEffect(() => {
    if (jornadaId === undefined) return;
    let vigente = true;
    Promise.all([
      obtenerResumen(jornadaId),
      obtenerNoEncontrados(jornadaId),
      obtenerRegistros({ jornadaId }, { anulados: "solo" }),
    ])
      .then(([filas, noEncontrados, anulados]) =>
        vigente && setRespuesta({ clave, tipo: "listo", filas, noEncontrados, anulados }))
      .catch((e) => vigente && setRespuesta({ clave, tipo: "error", mensaje: mensaje(e) }));
    return () => {
      vigente = false;
    };
  }, [jornadaId, clave]);

  const filas = estado.tipo === "listo" ? estado.filas : [];
  const conSistema = filas.filter((f) => f.sistema != null);
  const grandes = filas.filter(diferenciaGrande);
  const conComentario = filas.filter((f) => f.comentarios > 0);
  const visibles = filas.filter((f) => (!soloDiferencias || diferenciaGrande(f)) && (!soloComentarios || f.comentarios > 0));
  const noEncontrados = estado.tipo === "listo" ? estado.noEncontrados : [];
  const anulados = estado.tipo === "listo" ? estado.anulados : [];
  const totalConteos = filas.reduce((s, f) => s + f.conteos, 0);
  const codigos = codigosStartsoft(sucursal);
  const incompletos = filas.filter(faltanDatos).length;
  const sinCosto = filas.filter((f) => !f.costo).length;

  async function anularNoEncontrado(n: NoEncontrado) {
    if (anulando) return;
    if (!confirmarAnulacion({ tipo: "no_encontrado", nombre: n.descripcion, cantidad: n.cantidad, unidad: null, usuario: n.usuario })) {
      return;
    }
    setAnulando(n.uuid);
    setErrorAnular(null);
    try {
      await anularRegistro({
        tipo: "no_encontrado", uuid: n.uuid, sucursal_id: sucursal.id, codigo: n.codigo,
        nombre: n.descripcion, unidad: null, cantidad: n.cantidad,
      });
      setRecarga((k) => k + 1);
    } catch (e) {
      setErrorAnular(mensaje(e));
    } finally {
      setAnulando(null);
    }
  }

  async function bajarExcel() {
    if (!jornada) return;
    if (
      jornada.estado === "abierta" &&
      !window.confirm(
        "La jornada sigue abierta: todavía pueden entrar conteos. ¿Descargar igual un borrador? Para el Excel final, pasala a revisión en la pestaña Jornada.",
      )
    ) {
      return;
    }
    descargar(
      crearXlsx(HOJA_STARTSOFT, columnasStartsoft(sucursal), filas),
      `ajuste_stock_${slug(sucursal.nombre)}_${slug(jornada.nombre)}.xlsx`,
    );
  }

  // Cierre definitivo (estado «exportada»): ya no se puede reabrir ni modificar.
  async function cerrarDefinitivamente() {
    if (!jornada || cerrando) return;
    setCerrando(true);
    try {
      await cambiarEstadoJornada(jornada.id, "exportada");
      await actualizarJornada(sucursal.id);
      setRecarga((k) => k + 1);
    } catch (e) {
      setErrorAnular(mensaje(e));
    } finally {
      setCerrando(false);
    }
  }

  if (errorJornadas) {
    return (
      <main className="contenido">
        <p className="aviso aviso-error" role="alert">{errorJornadas}</p>
      </main>
    );
  }
  if (!jornadas) {
    return <main className="contenido"><p className="vacio">Cargando…</p></main>;
  }
  if (!jornada) {
    return (
      <main className="contenido">
        <p className="vacio">Todavía no hay jornadas en {sucursal.nombre}. Abrí una en la pestaña Jornada.</p>
      </main>
    );
  }

  return (
    <>
      <main className="contenido">
        <label className="campo">
          <span className="etiqueta">Jornada</span>
          <select className="control" value={jornada.id} onChange={(e) => setJornadaElegida(Number(e.target.value))}>
            {jornadas.map((j) => (
              <option key={j.id} value={j.id}>{j.nombre} · {ESTADOS[j.estado]}</option>
            ))}
          </select>
        </label>
        {jornada.estado === "abierta" && (
          <p className="aviso aviso-pendiente">
            La jornada sigue abierta: el resumen puede cambiar. Pasala a revisión en la pestaña Jornada antes de
            exportar.
          </p>
        )}
        {jornada.estado === "exportada" && jornada.exportada_en && (
          <p className="aviso aviso-neutro">Cerrada definitivamente el {horaLocal(jornada.exportada_en)}</p>
        )}
        {MOSTRAR_REPORTE_CONTROL && (
          <button
            type="button"
            className="boton boton-claro"
            disabled={armandoReporte}
            onClick={() => {
              setArmandoReporte(true);
              descargarReporteControl(jornada, sucursal)
                .catch((e) => setErrorAnular(mensaje(e)))
                .finally(() => setArmandoReporte(false));
            }}
          >
            {armandoReporte ? "Armando el reporte…" : "Reporte de control (por zona y empleado)"}
          </button>
        )}

        {sinEnviar > 0 && (
          <p className="aviso aviso-pendiente">
            Hay {sinEnviar} {sinEnviar === 1 ? "registro" : "registros"} de esta sucursal guardados en el celular que
            todavía no se enviaron: no aparecen en el resumen ni en el Excel.
          </p>
        )}

        {estado.tipo === "cargando" ? (
          <p className="vacio">Cargando…</p>
        ) : estado.tipo === "error" ? (
          <div className="aviso aviso-error" role="alert">
            {estado.mensaje}{" "}
            <button type="button" className="enlace" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button>
          </div>
        ) : filas.length === 0 && noEncontrados.length === 0 && anulados.length === 0 ? (
          <p className="vacio">Todavía no hay conteos en esta jornada.</p>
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
                {incompletos === 1 ? "1 producto no tiene" : `${incompletos} productos no tienen`} impuesto, costo (o
                tienen costo 0) o precio de venta: en el Excel esas celdas quedan vacías o en 0.
                {sinCosto > 0
                  ? ` ${sinCosto === 1 ? "Uno no tiene" : `${sinCosto} no tienen`} costo: corregilo en Admin > Costos.`
                  : " Impuesto y precio se actualizan subiendo de nuevo la lista de productos (Admin > Productos)."}
              </p>
            )}
            {errorAnular && <p className="aviso aviso-error" role="alert">{errorAnular}</p>}
            {filas.length > 0 && (
              <p className="detalle">
                {jornada.estado === "abierta"
                  ? "Tocá un producto para ver cada conteo y anular el que esté mal."
                  : jornada.estado === "en_revision"
                    ? "Tocá un producto para ver cada conteo. La jornada está en revisión: para anular algo, volvé a abrirla en la pestaña Jornada."
                    : "Tocá un producto para ver cada conteo. La jornada está cerrada definitivamente: no se puede modificar."}
              </p>
            )}
            {filas.length === 0 && <p className="vacio">No hay conteos de productos del catálogo en esta jornada.</p>}
            {filas.length > 0 && (
              <p className="totales">
                <strong>{filas.length}</strong> {filas.length === 1 ? "producto" : "productos"} ·{" "}
                {totalConteos} {totalConteos === 1 ? "conteo" : "conteos"}
                {conSistema.length > 0 && (
                  <> · contra Startsoft: {conSistema.length - grandes.length} sin diferencia importante, <strong>{grandes.length}</strong> para revisar</>
                )}
              </p>
            )}
            {conSistema.length === 0 && filas.length > 0 && (
              <p className="detalle">Para comparar con el stock de Startsoft, subí las existencias en Admin &gt; Productos.</p>
            )}
            {grandes.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={soloDiferencias} onChange={(e) => setSoloDiferencias(e.target.checked)} />
                <span>Ver solo las diferencias para revisar ({grandes.length})</span>
              </label>
            )}
            {conComentario.length > 0 && (
              <label className="check">
                <input type="checkbox" checked={soloComentarios} onChange={(e) => setSoloComentarios(e.target.checked)} />
                <span>Ver solo los que tienen comentarios ({conComentario.length})</span>
              </label>
            )}
            {filas.length > 0 && (
              <ul className="lista">
                {visibles.map((f) => (
                  <li key={f.codigo}>
                    <button
                      type="button"
                      className="item item-boton"
                      aria-expanded={abierto === f.codigo}
                      onClick={() => setAbierto((a) => (a === f.codigo ? null : f.codigo))}
                    >
                      <span className="item-texto">
                        <span className="item-nombre">{f.nombre}</span>
                        <span className="item-detalle">
                          <span className="codigo">{f.codigo}</span>
                          {" · "}
                          {f.zonas > 1 ? `${f.zonas} zonas · ` : ""}
                          {f.conteos > 1 ? `${f.conteos} conteos, último ` : ""}
                          {horaLocal(f.ultimo)}
                          {f.comentarios > 0 && (
                            <>
                              {" · "}
                              <span className="con-comentario">
                                {f.comentarios === 1 ? "1 comentario" : `${f.comentarios} comentarios`}
                              </span>
                            </>
                          )}
                        </span>
                        {f.sistema != null && (
                          <span className={`item-detalle ${diferenciaGrande(f) ? "diferencia-grande" : ""}`}>
                            Startsoft: {formatoNumero.format(f.sistema)} · diferencia{" "}
                            {(diferencia(f) ?? 0) > 0 ? "+" : ""}
                            {formatoNumero.format(diferencia(f) ?? 0)}
                          </span>
                        )}
                      </span>
                      <span className="item-cantidad">
                        {formatoNumero.format(f.cantidad)}
                        {f.unidad && <span className="item-unidad"> {f.unidad}</span>}
                      </span>
                    </button>
                    {abierto === f.codigo && (
                      <DetalleProducto
                        key={recarga}
                        sucursalId={sucursal.id}
                        jornadaId={jornada.id}
                        codigo={f.codigo}
                        soloLectura={jornada.estado !== "abierta"}
                        onAnulado={() => setRecarga((k) => k + 1)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}

            {conSistema.length > 0 && (
              <section className="seccion">
                <h2 className="seccion-titulo">Con stock en Startsoft y sin contar</h2>
                {sinContar?.jornada === jornada.id ? (
                  sinContar.lista.length === 0 ? (
                    <p className="detalle">Se contó todo lo que tiene stock en Startsoft.</p>
                  ) : (
                    <>
                      <p className="detalle">
                        {sinContar.lista.length >= 500 ? "500 o más" : sinContar.lista.length} productos. No van en el
                        Excel: en Startsoft quedan como están. Si están en la sucursal, contalos; si no, revisá el stock.
                      </p>
                      <ul className="lista">
                        {sinContar.lista.slice(0, 100).map((p) => (
                          <li key={p.codigo} className="item">
                            <div className="item-texto">
                              <p className="item-nombre">{p.nombre}</p>
                              <p className="item-detalle"><span className="codigo">{p.codigo}</span></p>
                            </div>
                            <p className="item-cantidad">
                              {formatoNumero.format(p.sistema)}
                              {p.unidad && <span className="item-unidad"> {p.unidad}</span>}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </>
                  )
                ) : (
                  <button
                    type="button"
                    className="boton boton-claro"
                    onClick={() => {
                      const id = jornada.id;
                      obtenerSinContar(id)
                        .then((lista) => setSinContar({ jornada: id, lista }))
                        .catch((e) => setErrorAnular(mensaje(e)));
                    }}
                  >
                    Ver los que faltan contar
                  </button>
                )}
              </section>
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
                          {n.zona && <>{n.zona} · </>}
                          {n.usuario ?? "sin usuario"} · {horaLocal(n.creado_en)}
                        </p>
                      </div>
                      <div className="item-derecha">
                        <p className="item-cantidad">{formatoNumero.format(n.cantidad)}</p>
                        {jornada.estado === "abierta" && <button
                          type="button"
                          className="enlace enlace-peligro"
                          onClick={() => void anularNoEncontrado(n)}
                          disabled={anulando !== null}
                        >
                          {anulando === n.uuid ? "Anulando…" : "Anular"}
                        </button>}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {anulados.length > 0 && (
              <section className="seccion">
                <h2 className="seccion-titulo">Anulados ({anulados.length})</h2>
                <p className="detalle">
                  Historial: lo anulado no suma ni va al Excel, pero queda registrado quién lo cargó y quién lo anuló.
                </p>
                {!verAnulados ? (
                  <button type="button" className="enlace" onClick={() => setVerAnulados(true)}>
                    Ver el historial de anulados
                  </button>
                ) : (
                  <ul className="lista">
                    {anulados.map((r) => (
                      <li key={`${r.tipo}-${r.id}`} className="item item-anulado">
                        <div className="item-texto">
                          <p className="item-nombre">
                            {r.tipo === "no_encontrado" && <span className="etiqueta-tipo">No encontrado</span>}
                            {r.nombre}
                          </p>
                          <p className="item-detalle">
                            {r.codigo && <><span className="codigo">{r.codigo}</span>{" · "}</>}
                            {r.zona && <>{r.zona} · </>}
                            cargó {r.usuario ?? "sin usuario"} {horaLocal(r.creado_en)}
                          </p>
                          <p className="item-detalle">
                            Anuló {r.anulado_por ?? "?"} {r.anulado_en && horaLocal(r.anulado_en)}
                          </p>
                        </div>
                        <div className="item-derecha">
                          <p className="item-cantidad">
                            {formatoNumero.format(r.cantidad)}
                            {r.unidad && <span className="item-unidad"> {r.unidad}</span>}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {confirmarCierre && (
        <Confirmar
          estado="Jornada en revisión"
          titulo="¿Cerrar la jornada definitivamente?"
          subtitulo={jornada.nombre}
          texto={<TextoCerrarDefinitivamente />}
          accion="Cerrar definitivamente"
          tono="alerta"
          onCancelar={() => setConfirmarCierre(false)}
          onConfirmar={() => {
            setConfirmarCierre(false);
            void cerrarDefinitivamente();
          }}
        />
      )}
      <footer className="barra-inferior barra-resumen">
        <button type="button" className="boton" onClick={() => void bajarExcel()} disabled={filas.length === 0}>
          Descargar Excel
        </button>
        {jornada.estado === "en_revision" && (
          <button
            type="button"
            className="boton boton-alerta boton-accion"
            onClick={() => setConfirmarCierre(true)}
            disabled={cerrando}
          >
            {cerrando ? "Cerrando…" : "Cerrar jornada definitivamente"}
          </button>
        )}
      </footer>
    </>
  );
}

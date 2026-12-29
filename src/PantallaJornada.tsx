import { useEffect, useState } from "react";
import {
  accionZona, agregarZonaAJornada, cambiarEstadoJornada, crearJornada, crearZona, obtenerJornadaActiva,
  obtenerTablero, obtenerUsuarios, obtenerZonas, renombrarZona, responsablesDe, type AccionZona, type Jornada, type Sucursal, type Zona,
  type ZonaTablero,
} from "./api";
import { normalizar } from "./busqueda";
import { actualizarJornada } from "./jornada";
import type { Usuario } from "./sesion";
import { limpiarNombre, mensaje } from "./util";
import { VistaListado } from "./VistaListado";

const formatoHora = new Intl.DateTimeFormat("es-PY", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function horaLocal(utc: string): string {
  return formatoHora.format(new Date(`${utc.replace(" ", "T")}Z`));
}

type Datos = {
  jornada: Jornada | null;
  zonasJornada: ZonaTablero[];
  noEncontrados: number;
  zonas: Zona[]; // todas las de la sucursal
  usuarios: Usuario[];
};

// Jornada (administración): abrir una jornada con sus zonas y responsables, y seguir el
// avance por zona: cerrar, reabrir y pasar a revisión.
export function PantallaJornada({ sucursal }: { sucursal: Sucursal }) {
  const [datos, setDatos] = useState<{ clave: string; d: Datos } | { clave: string; error: string } | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [errorAccion, setErrorAccion] = useState<string | null>(null);
  const [listado, setListado] = useState<{ jornadaId: number; zonaId: number } | null>(null); // listado que se está viendo

  const clave = `${sucursal.id}|${recarga}`;
  useEffect(() => {
    let vigente = true;
    (async () => {
      const [activa, zonas, usuarios] = await Promise.all([
        obtenerJornadaActiva(sucursal.id), obtenerZonas(sucursal.id), obtenerUsuarios(),
      ]);
      const tablero = activa.jornada ? await obtenerTablero(activa.jornada.id) : null;
      return {
        jornada: tablero?.jornada ?? null,
        zonasJornada: tablero?.zonas ?? [],
        noEncontrados: tablero?.no_encontrados ?? 0,
        zonas,
        usuarios,
      };
    })()
      .then((d) => vigente && setDatos({ clave, d }))
      .catch((e) => vigente && setDatos({ clave, error: mensaje(e) }));
    return () => {
      vigente = false;
    };
  }, [sucursal.id, clave]);

  // Se actualiza solo cada 30 s mientras se mira el tablero.
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") setRecarga((k) => k + 1);
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  async function hacer(accion: () => Promise<unknown>) {
    if (ocupado) return;
    setOcupado(true);
    setErrorAccion(null);
    try {
      await accion();
      await actualizarJornada(sucursal.id);
      setRecarga((k) => k + 1);
    } catch (e) {
      setErrorAccion(mensaje(e));
    } finally {
      setOcupado(false);
    }
  }

  if (!datos) return <main className="contenido"><p className="vacio">Cargando…</p></main>;
  if ("error" in datos) {
    return (
      <main className="contenido">
        <div className="aviso aviso-error" role="alert">
          {datos.error}{" "}
          <button type="button" className="enlace" onClick={() => setRecarga((k) => k + 1)}>Reintentar</button>
        </div>
      </main>
    );
  }
  const d = datos.d;
  if (listado && d.jornada?.id === listado.jornadaId) {
    return <VistaListado jornadaId={listado.jornadaId} zonaId={listado.zonaId} onVolver={() => setListado(null)} />;
  }

  return (
    <main className="contenido">
      {errorAccion && (
        // Se muestra arriba: se desplaza hasta el aviso para que se vea aunque el botón esté más abajo.
        <p
          key={errorAccion}
          ref={(el) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" })}
          className="aviso aviso-error"
          role="alert"
        >
          {errorAccion}
        </p>
      )}
      {d.jornada ? (
        <Tablero
          d={d}
          jornada={d.jornada}
          ocupado={ocupado}
          hacer={hacer}
          sucursal={sucursal}
          verListado={(zonaId) => d.jornada && setListado({ jornadaId: d.jornada.id, zonaId })}
        />
      ) : (
        <NuevaJornada d={d} ocupado={ocupado} hacer={hacer} sucursal={sucursal} />
      )}
    </main>
  );
}

const NOMBRE_REPETIDO = "Nombre repetido. Hay otra zona con el mismo nombre.";

// Otra zona de la sucursal con el mismo nombre, sin contar mayúsculas, acentos ni signos.
// El servidor hace la misma comprobación; acá es para avisar sin esperar la respuesta.
function repetido(zonas: Zona[], nombre: string, salvoId: number | null = null): boolean {
  const clave = normalizar(nombre);
  return zonas.some((z) => z.id !== salvoId && normalizar(z.nombre) === clave);
}

// Pide el nombre nuevo de una zona y lo guarda. Sin cambios o con «Cancelar» no hace nada.
function cambiarNombre(hacer: Props["hacer"], zonas: Zona[], id: number, actual: string) {
  const escrito = window.prompt("Nuevo nombre de la zona:", actual);
  const nuevo = escrito === null ? null : limpiarNombre(escrito);
  if (!nuevo || nuevo === actual) return;
  void hacer(async () => {
    if (repetido(zonas, nuevo, id)) throw new Error(NOMBRE_REPETIDO);
    await renombrarZona(id, nuevo);
  });
}

function BotonCambiarNombre({ hacer, ocupado, zonas, id, nombre }: Pick<Props, "hacer" | "ocupado"> & {
  zonas: Zona[];
  id: number;
  nombre: string;
}) {
  return (
    <button type="button" className="enlace" disabled={ocupado} onClick={() => cambiarNombre(hacer, zonas, id, nombre)}>
      Cambiar nombre
    </button>
  );
}

type Props = {
  d: Datos;
  ocupado: boolean;
  hacer: (accion: () => Promise<unknown>) => Promise<void>;
  sucursal: Sucursal;
};

function AgregarZona({ sucursal, ocupado, hacer, zonas, alCrear }: Omit<Props, "d"> & {
  zonas: Zona[];
  alCrear?: (z: Zona) => Promise<unknown>;
}) {
  const [nombre, setNombre] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <>
      <form
        className="campo"
        onSubmit={(e) => {
          e.preventDefault();
          const n = limpiarNombre(nombre);
          if (!n) return;
          if (repetido(zonas, n)) {
            setAviso(NOMBRE_REPETIDO);
            return;
          }
          void hacer(async () => {
            const z = await crearZona(sucursal.id, n);
            await alCrear?.(z);
            setNombre("");
          });
        }}
      >
        <label className="etiqueta" htmlFor="zona-nueva">Nombre de la zona nueva</label>
        <div className="fila">
          <input
            id="zona-nueva"
            className="control"
            value={nombre}
            onChange={(e) => {
              setNombre(e.target.value);
              setAviso(null);
            }}
            placeholder="Ej.: Pasillo 3"
            maxLength={60}
            aria-invalid={aviso ? true : undefined}
          />
          <button type="submit" className="boton boton-chico" disabled={!nombre.trim() || ocupado}>Agregar</button>
        </div>
      </form>
      {aviso && <p className="aviso aviso-error" role="alert">{aviso}</p>}
    </>
  );
}

function nombresDe(usuarios: Usuario[], ids: number[]): string {
  return usuarios.filter((u) => ids.includes(u.id)).map((u) => u.nombre).join(", ");
}

// Cuadro para elegir una o varias personas para una zona (<dialog> modal con casillas).
function ElegirUsuarios({ usuarios, elegidos, zona, onGuardar, onCancelar }: {
  usuarios: Usuario[];
  elegidos: number[];
  zona: string;
  onGuardar: (ids: number[]) => void;
  onCancelar: () => void;
}) {
  const [marcados, setMarcados] = useState(() => new Set(elegidos));
  const cambiar = (id: number, si: boolean) => {
    const m = new Set(marcados);
    if (si) m.add(id);
    else m.delete(id);
    setMarcados(m);
  };
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className="dialogo dialogo-reabrir"
      aria-labelledby="usuarios-titulo"
      onCancel={(e) => {
        e.preventDefault();
        onCancelar();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancelar();
      }}
    >
      <div className="dialogo-cuerpo">
        <p className="dialogo-estado">{zona}</p>
        <h2 id="usuarios-titulo" className="dialogo-titulo">Usuarios asignados</h2>
        <p className="dialogo-zona">Elegí una o más personas.</p>
        <ul className="lista lista-usuarios">
          {usuarios.map((u) => (
            <li key={u.id}>
              <label className="fila-usuario">
                <input type="checkbox" checked={marcados.has(u.id)} onChange={(e) => cambiar(u.id, e.target.checked)} />
                <span>{u.nombre}</span>
              </label>
            </li>
          ))}
        </ul>
        <p className="dialogo-texto">
          {marcados.size === 0 ? "Sin asignar" : `${marcados.size} ${marcados.size === 1 ? "persona elegida" : "personas elegidas"}`}
        </p>
        <div className="dialogo-botones">
          <button type="button" className="boton boton-chico dialogo-cancelar" onClick={onCancelar}>
            Cancelar
          </button>
          <button
            type="button"
            className="boton boton-chico dialogo-confirmar"
            onClick={() => onGuardar(usuarios.filter((u) => marcados.has(u.id)).map((u) => u.id))}
          >
            Guardar
          </button>
        </div>
      </div>
    </dialog>
  );
}

function NuevaJornada({ d, ocupado, hacer, sucursal }: Props) {
  const [nombre, setNombre] = useState(
    () => `Inventario ${new Intl.DateTimeFormat("es-PY", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date())}`,
  );
  // Zonas elegidas para la jornada y quiénes cuentan cada una. Por defecto, todas sin asignar.
  const [elegidas, setElegidas] = useState<Map<number, number[]> | null>(null);
  const seleccion = elegidas ?? new Map(d.zonas.map((z) => [z.id, [] as number[]]));
  const [asignando, setAsignando] = useState<Zona | null>(null); // zona con el cuadro de personas abierto

  function cambiar(zonaId: number, incluida: boolean, usuarios: number[] = []) {
    const m = new Map(seleccion);
    if (incluida) m.set(zonaId, usuarios);
    else m.delete(zonaId);
    setElegidas(m);
  }

  return (
    <>
      {asignando && (
        <ElegirUsuarios
          usuarios={d.usuarios}
          elegidos={seleccion.get(asignando.id) ?? []}
          zona={asignando.nombre}
          onCancelar={() => setAsignando(null)}
          onGuardar={(ids) => {
            cambiar(asignando.id, true, ids);
            setAsignando(null);
          }}
        />
      )}
      <p className="vacio">No hay una jornada abierta en {sucursal.nombre}.</p>
      <section className="seccion">
        <h2 className="seccion-titulo">Abrir una jornada de conteo</h2>
        <label className="campo">
          <span className="etiqueta">Nombre</span>
          <input className="control" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} />
        </label>
        <span className="etiqueta">Zonas (pasillos o estantes) y quién cuenta cada una</span>
        {d.zonas.length === 0 ? (
          <p className="detalle">Esta sucursal todavía no tiene zonas: agregá al menos una.</p>
        ) : (
          <ul className="lista">
            {d.zonas.map((z) => (
              <li key={z.id} className="item">
                <label className="item-texto check">
                  <input
                    type="checkbox"
                    checked={seleccion.has(z.id)}
                    onChange={(e) => cambiar(z.id, e.target.checked)}
                  />
                  <span className="item-nombre">{z.nombre}</span>
                </label>
                <BotonCambiarNombre hacer={hacer} ocupado={ocupado} zonas={d.zonas} id={z.id} nombre={z.nombre} />
                {seleccion.has(z.id) && (
                  <button type="button" className="enlace enlace-asignar" onClick={() => setAsignando(z)}>
                    {nombresDe(d.usuarios, seleccion.get(z.id) ?? []) || "Asignar personas"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <AgregarZona
          sucursal={sucursal}
          zonas={d.zonas}
          ocupado={ocupado}
          hacer={hacer}
          alCrear={async (z) => {
            if (elegidas) cambiar(z.id, true);
          }}
        />
      </section>
      <button
        type="button"
        className="boton"
        disabled={ocupado || seleccion.size === 0 || !nombre.trim()}
        onClick={() =>
          void hacer(() =>
            crearJornada({
              sucursal_id: sucursal.id,
              nombre: nombre.trim(),
              zonas: [...seleccion].map(([zona_id, usuario_ids]) => ({ zona_id, usuario_ids })),
            }),
          )
        }
      >
        Abrir jornada
      </button>
    </>
  );
}

// Cuadro de confirmación (<dialog> modal): Esc, «Cancelar» o tocar fuera lo cierran.
function Confirmar({ estado, titulo, subtitulo, texto, accion, tono, onCancelar, onConfirmar }: {
  estado: string; // etiqueta chica de arriba, por ejemplo «Zona cerrada»
  titulo: string;
  subtitulo?: string;
  texto: string;
  accion: string; // texto del botón que confirma
  tono: "alerta" | "marca";
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className={`dialogo ${tono === "alerta" ? "dialogo-cerrar" : "dialogo-reabrir"}`}
      aria-labelledby="dialogo-titulo"
      onCancel={(e) => {
        e.preventDefault();
        onCancelar();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancelar(); // toque fuera del cuadro
      }}
    >
      <div className="dialogo-cuerpo">
        <p className="dialogo-estado">{estado}</p>
        <h2 id="dialogo-titulo" className="dialogo-titulo">{titulo}</h2>
        {subtitulo && <p className="dialogo-zona">{subtitulo}</p>}
        <p className="dialogo-texto">{texto}</p>
        <div className="dialogo-botones">
          <button type="button" className="boton boton-chico dialogo-cancelar" onClick={onCancelar}>
            Cancelar
          </button>
          <button type="button" className="boton boton-chico dialogo-confirmar" onClick={onConfirmar}>
            {accion}
          </button>
        </div>
      </div>
    </dialog>
  );
}

type EstadoZona = { texto: "Cerrada" | "En curso" | "Sin empezar"; clase: string };

function estadoDeZona(z: ZonaTablero): EstadoZona {
  if (z.cerrada_en) return { texto: "Cerrada", clase: "chip-ok" };
  if (z.conteos > 0) return { texto: "En curso", clase: "chip-curso" };
  return { texto: "Sin empezar", clase: "chip-neutro" };
}

// Avisa si contó más de una persona en una zona que no tenía a varias asignadas
// (puede haber productos contados dos veces).
function variosSinAsignar(z: ZonaTablero): boolean {
  return z.personas.length > 1 && responsablesDe(z).length <= 1;
}

function textoCerrar(z: ZonaTablero): string {
  return z.conteos > 0
    ? `La zona se marcará como cerrada y ya no se podrán registrar conteos. Los ${z.conteos} conteos registrados se conservan.`
    : "La zona se marcará como cerrada sin registrar conteos.";
}

type Pedido =
  | { tipo: "zona"; z: ZonaTablero; accion: "cerrar" | "reabrir" }
  | { tipo: "revision"; faltan: number };

function Tablero({ d, jornada, ocupado, hacer, sucursal, verListado }: Props & {
  jornada: Jornada;
  verListado: (zonaId: number) => void;
}) {
  const abierta = jornada.estado === "abierta";
  const total = d.zonasJornada.length;
  const cerradas = d.zonasJornada.filter((z) => z.cerrada_en).length;
  const sinEmpezar = d.zonasJornada.filter((z) => !z.cerrada_en && z.conteos === 0).length;
  const totalConteos = d.zonasJornada.reduce((s, z) => s + z.conteos, 0);
  const porcentaje = total ? Math.round((cerradas / total) * 100) : 0;
  const fuera = d.zonas.filter((z) => !d.zonasJornada.some((zj) => zj.zona_id === z.id));
  const [zonaNueva, setZonaNueva] = useState("");
  const [agregando, setAgregando] = useState(false);
  const [detalle, setDetalle] = useState<number | null>(null); // zona abierta en detalle
  const [pedido, setPedido] = useState<Pedido | null>(null);

  const zona = (z: ZonaTablero, accion: AccionZona, usuarioIds?: number[]) =>
    hacer(() => accionZona(jornada.id, z.zona_id, accion, usuarioIds));

  const dialogo = pedido && (
    pedido.tipo === "zona" ? (
      <Confirmar
        estado={pedido.accion === "cerrar" ? (pedido.z.conteos > 0 ? "Zona en curso" : "Zona sin empezar") : "Zona cerrada"}
        titulo={pedido.accion === "cerrar" ? "¿Cerrar conteo?" : "¿Reabrir conteo?"}
        subtitulo={pedido.z.nombre}
        texto={
          pedido.accion === "cerrar"
            ? textoCerrar(pedido.z)
            : "La zona volverá a estar disponible para contar. Los conteos registrados se conservan."
        }
        accion={pedido.accion === "cerrar" ? "Cerrar conteo" : "Reabrir conteo"}
        tono={pedido.accion === "cerrar" ? "alerta" : "marca"}
        onCancelar={() => setPedido(null)}
        onConfirmar={() => {
          setPedido(null);
          void zona(pedido.z, pedido.accion);
        }}
      />
    ) : (
      <Confirmar
        estado={pedido.faltan > 0 ? `${pedido.faltan} ${pedido.faltan === 1 ? "zona sin cerrar" : "zonas sin cerrar"}` : "Todas las zonas cerradas"}
        titulo="¿Pasar a revisión?"
        subtitulo={jornada.nombre}
        texto={
          (pedido.faltan > 0
            ? "Las zonas que no se cerraron dejan de recibir conteos igual. "
            : "") + "Desde ese momento no entran conteos nuevos; si falta algo, se puede volver a abrir la jornada."
        }
        accion="Pasar a revisión"
        tono={pedido.faltan > 0 ? "alerta" : "marca"}
        onCancelar={() => setPedido(null)}
        onConfirmar={() => {
          setPedido(null);
          void hacer(() => cambiarEstadoJornada(jornada.id, "en_revision"));
        }}
      />
    )
  );

  const enDetalle = detalle === null ? null : d.zonasJornada.find((z) => z.zona_id === detalle) ?? null;
  if (enDetalle) {
    return (
      <>
        {dialogo}
        <DetalleZona
          z={enDetalle}
          d={d}
          jornada={jornada}
          ocupado={ocupado}
          hacer={hacer}
          onVolver={() => setDetalle(null)}
          onAsignar={(ids) => void zona(enDetalle, "asignar", ids)}
          onAccion={(accion) => setPedido({ tipo: "zona", z: enDetalle, accion })}
          verListado={() => verListado(enDetalle.zona_id)}
        />
      </>
    );
  }

  return (
    <>
      {dialogo}
      <section className="tarjeta tarjeta-progreso" aria-label="Progreso de la jornada">
        <div className="tarjeta-cabecera">
          <span className={`chip ${abierta ? "chip-ok" : "chip-alerta"}`}>{abierta ? "Jornada abierta" : "Jornada en revisión"}</span>
          <button type="button" className="enlace" onClick={() => void hacer(async () => {})} disabled={ocupado}>
            Actualizar
          </button>
        </div>
        <h2 className="progreso-titulo">{jornada.nombre}</h2>
        <div className="progreso-fila">
          <span>{cerradas} de {total} zonas cerradas</span>
          <span className="progreso-porcentaje">{porcentaje} %</span>
        </div>
        <div
          className="barra-progreso"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={porcentaje}
          aria-label="Zonas cerradas"
        >
          <span style={{ width: `${porcentaje}%` }} />
        </div>
        <div className="metricas">
          <div className="metrica">
            <strong>{totalConteos}</strong>
            <span>Conteos</span>
          </div>
          <div className={`metrica${d.noEncontrados > 0 ? " metrica-alerta" : ""}`}>
            <strong>{d.noEncontrados}</strong>
            <span>Sin encontrar</span>
          </div>
        </div>
        {jornada.cerrada_en && <p className="detalle">Corte: {horaLocal(jornada.cerrada_en)}</p>}
      </section>

      {!abierta && (
        <p className="aviso aviso-pendiente">
          En revisión ya no entran conteos nuevos (sí los hechos antes del corte que lleguen tarde por falta de señal).
          Revisá el Resumen y descargá el Excel desde ahí.
        </p>
      )}

      <section className="zonas" aria-labelledby="zonas-titulo">
        <div className="zonas-cabecera">
          <h2 id="zonas-titulo" className="zonas-titulo">Zonas ({total})</h2>
          {abierta && (
            <button
              type="button"
              className="boton boton-claro boton-compacto"
              aria-expanded={agregando}
              onClick={() => setAgregando((a) => !a)}
            >
              {agregando ? "Listo" : "+ Agregar zona"}
            </button>
          )}
        </div>

        {abierta && agregando && (
          <div className="tarjeta alta-zona">
            {fuera.length > 0 && (
              <label className="campo">
                <span className="etiqueta">Zona que ya existe en la sucursal</span>
                <div className="fila">
                  <select className="control" value={zonaNueva} onChange={(e) => setZonaNueva(e.target.value)}>
                    <option value="">Elegí una zona…</option>
                    {fuera.map((z) => (
                      <option key={z.id} value={z.id}>{z.nombre}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="boton boton-chico"
                    disabled={!zonaNueva || ocupado}
                    onClick={() => void hacer(async () => {
                      await agregarZonaAJornada(jornada.id, Number(zonaNueva));
                      setZonaNueva("");
                    })}
                  >
                    Agregar
                  </button>
                </div>
              </label>
            )}
            <AgregarZona
              sucursal={sucursal}
              zonas={d.zonas}
              ocupado={ocupado}
              hacer={hacer}
              alCrear={(z) => agregarZonaAJornada(jornada.id, z.id)}
            />
          </div>
        )}

        {total === 0 ? (
          <p className="vacio">Esta jornada todavía no tiene zonas.</p>
        ) : (
          <ul className="lista lista-zonas">
            {d.zonasJornada.map((z) => {
              const estado = estadoDeZona(z);
              // Las personas asignadas; si no hay, quienes contaron.
              const asignados = responsablesDe(z).map((r) => r.nombre);
              const quien = (asignados.length ? asignados : z.personas).join(", ");
              return (
                <li key={z.zona_id}>
                  <button type="button" className="fila-zona" onClick={() => setDetalle(z.zona_id)}>
                    <span className="fila-zona-texto">
                      <span className="fila-zona-nombre">{z.nombre}</span>
                      <span className="fila-zona-detalle">
                        {quien && <>{quien} · </>}
                        {z.conteos} conteos · {z.productos} productos
                      </span>
                      {z.ultimo && <span className="fila-zona-detalle">Último conteo: {horaLocal(z.ultimo)}</span>}
                      {variosSinAsignar(z) && (
                        <span className="fila-zona-alerta">Contaron {z.personas.length} personas</span>
                      )}
                    </span>
                    <span className={`chip ${estado.clase}`}>{estado.texto}</span>
                    <span className="flecha" aria-hidden="true">›</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="barra-accion">
        {abierta ? (
          <>
            {sinEmpezar > 0 ? (
              <p className="barra-accion-aviso">
                {sinEmpezar === 1 ? "Queda 1 zona sin empezar" : `Quedan ${sinEmpezar} zonas sin empezar`}
              </p>
            ) : total - cerradas > 0 ? (
              <p className="barra-accion-aviso">
                {total - cerradas === 1 ? "Queda 1 zona sin cerrar" : `Quedan ${total - cerradas} zonas sin cerrar`}
              </p>
            ) : (
              <p className="barra-accion-nota">Todas las zonas están cerradas</p>
            )}
            <button
              type="button"
              className="boton boton-accion"
              disabled={ocupado}
              onClick={() => setPedido({ tipo: "revision", faltan: total - cerradas })}
            >
              Pasar a revisión
            </button>
          </>
        ) : (
          <>
            <p className="barra-accion-nota">Si falta contar algo, volvé a abrirla.</p>
            <button
              type="button"
              className="boton boton-claro boton-accion"
              disabled={ocupado}
              onClick={() => void hacer(() => cambiarEstadoJornada(jornada.id, "abierta"))}
            >
              Volver a abrir la jornada
            </button>
          </>
        )}
      </div>
    </>
  );
}

// Detalle de una zona (administración): nombre, responsable, actividad, listado y cierre.
function DetalleZona({ z, d, jornada, ocupado, hacer, onVolver, onAsignar, onAccion, verListado }: {
  z: ZonaTablero;
  d: Datos;
  jornada: Jornada;
  ocupado: boolean;
  hacer: Props["hacer"];
  onVolver: () => void;
  onAsignar: (usuarioIds: number[]) => void;
  onAccion: (accion: "cerrar" | "reabrir") => void;
  verListado: () => void;
}) {
  const estado = estadoDeZona(z);
  const abierta = jornada.estado === "abierta";
  const asignados = responsablesDe(z);
  const [asignando, setAsignando] = useState(false);

  return (
    <>
      {asignando && (
        <ElegirUsuarios
          usuarios={d.usuarios}
          elegidos={asignados.map((r) => r.id)}
          zona={z.nombre}
          onCancelar={() => setAsignando(false)}
          onGuardar={(ids) => {
            setAsignando(false);
            onAsignar(ids);
          }}
        />
      )}
      <button type="button" className="volver" onClick={onVolver}>
        <span aria-hidden="true">‹</span> Volver a Jornada
      </button>

      <div className="zona-contexto">
        <div className="zona-contexto-fila">
          <span className="zona-jornada">{jornada.nombre}</span>
          <span className={`chip ${estado.clase}`}>{estado.texto}</span>
        </div>
        <h2 className="zona-titulo">{z.nombre}</h2>
      </div>

      <section className="bloque" aria-labelledby="config-titulo">
        <h3 id="config-titulo" className="bloque-titulo">Configuración</h3>
        <div className="campos">
          <button
            type="button"
            className="campo-fila"
            disabled={ocupado}
            onClick={() => cambiarNombre(hacer, d.zonas, z.zona_id, z.nombre)}
          >
            <span className="campo-fila-texto">
              <span className="campo-fila-etiqueta">Nombre de la zona</span>
              <span className="campo-fila-valor">{z.nombre}</span>
            </span>
            <span className="campo-fila-accion">Editar</span>
            <span className="flecha flecha-marca" aria-hidden="true">›</span>
          </button>
          <button type="button" className="campo-fila" disabled={ocupado} onClick={() => setAsignando(true)}>
            <span className="campo-fila-texto">
              <span className="campo-fila-etiqueta">
                {asignados.length > 1 ? `Usuarios asignados (${asignados.length})` : "Usuario asignado"}
              </span>
              <span className="campo-fila-valor">
                {asignados.length ? asignados.map((r) => r.nombre).join(", ") : "Sin asignar"}
              </span>
            </span>
            <span className="campo-fila-accion">Cambiar</span>
            <span className="flecha flecha-marca" aria-hidden="true">›</span>
          </button>
        </div>
      </section>

      <section className="bloque" aria-labelledby="actividad-titulo">
        <h3 id="actividad-titulo" className="bloque-titulo">Actividad del conteo</h3>
        <div className="tarjeta actividad">
          <div className="metricas">
            <div className="metrica">
              <strong>{z.conteos}</strong>
              <span>Conteos</span>
            </div>
            <div className="metrica">
              <strong>{z.productos}</strong>
              <span>Productos</span>
            </div>
          </div>
          <div className="actividad-notas">
            <p className="detalle">
              {z.ultimo ? `Último conteo: ${horaLocal(z.ultimo)}` : "Todavía no hay conteos registrados."}
            </p>
            {z.personas.length > 0 && <p className="detalle">Contaron: {z.personas.join(", ")}</p>}
            {z.ronda > 1 && <p className="detalle">Reconteo {z.ronda - 1}</p>}
          </div>
          {variosSinAsignar(z) && (
            <p className="aviso aviso-pendiente">
              Contaron {z.personas.length} personas en esta zona: revisá en el Resumen que no hayan contado lo mismo dos
              veces.
            </p>
          )}
          {(z.conteos > 0 || z.cerrada_en) && (
            <button type="button" className="enlace enlace-fila" onClick={verListado}>
              Ver listado para descargar o imprimir <span aria-hidden="true">›</span>
            </button>
          )}
        </div>
      </section>

      <div className="barra-accion">
        {z.cerrada_en ? (
          <>
            <p className="barra-accion-nota">La zona está cerrada para nuevos conteos.</p>
            <button
              type="button"
              className="boton boton-marca boton-accion"
              disabled={ocupado}
              onClick={() => onAccion("reabrir")}
            >
              Reabrir conteo
            </button>
          </>
        ) : abierta ? (
          <>
            <p className="barra-accion-nota">
              {z.conteos > 0 ? `La zona tiene ${z.conteos} conteos.` : "La zona todavía no tiene conteos."}
            </p>
            <button
              type="button"
              className="boton boton-alerta boton-accion"
              disabled={ocupado}
              onClick={() => onAccion("cerrar")}
            >
              Cerrar conteo
            </button>
          </>
        ) : (
          <p className="barra-accion-nota">La jornada está en revisión: ya no entran conteos nuevos.</p>
        )}
      </div>
    </>
  );
}

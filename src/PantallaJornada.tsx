import { useEffect, useState } from "react";
import {
  accionZona, agregarZonaAJornada, cambiarEstadoJornada, crearJornada, crearZona, obtenerJornadaActiva,
  obtenerTablero, obtenerUsuarios, obtenerZonas, renombrarZona, type AccionZona, type Jornada, type Sucursal, type Zona,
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
        className="fila"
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
        <input
          className="control"
          value={nombre}
          onChange={(e) => {
            setNombre(e.target.value);
            setAviso(null);
          }}
          placeholder="Nueva zona, ej.: Pasillo 3"
          maxLength={60}
          aria-invalid={aviso ? true : undefined}
        />
        <button type="submit" className="boton boton-chico" disabled={!nombre.trim() || ocupado}>Agregar</button>
      </form>
      {aviso && <p className="aviso aviso-error" role="alert">{aviso}</p>}
    </>
  );
}

function ElegirResponsable(props: {
  usuarios: Usuario[];
  valor: number | null;
  onCambiar: (id: number | null) => void;
  disabled?: boolean;
}) {
  return (
    <select
      className="control control-chico"
      value={props.valor ?? ""}
      onChange={(e) => props.onCambiar(e.target.value ? Number(e.target.value) : null)}
      disabled={props.disabled}
      aria-label="Responsable"
    >
      <option value="">Sin responsable</option>
      {props.usuarios.map((u) => (
        <option key={u.id} value={u.id}>{u.nombre}</option>
      ))}
    </select>
  );
}

function NuevaJornada({ d, ocupado, hacer, sucursal }: Props) {
  const [nombre, setNombre] = useState(
    () => `Inventario ${new Intl.DateTimeFormat("es-PY", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date())}`,
  );
  // Zonas elegidas para la jornada y su responsable. Por defecto, todas.
  const [elegidas, setElegidas] = useState<Map<number, number | null> | null>(null);
  const seleccion = elegidas ?? new Map(d.zonas.map((z) => [z.id, null]));

  function cambiar(zonaId: number, incluida: boolean, responsable: number | null = null) {
    const m = new Map(seleccion);
    if (incluida) m.set(zonaId, responsable);
    else m.delete(zonaId);
    setElegidas(m);
  }

  return (
    <>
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
                  <ElegirResponsable
                    usuarios={d.usuarios}
                    valor={seleccion.get(z.id) ?? null}
                    onCambiar={(u) => cambiar(z.id, true, u)}
                  />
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
              zonas: [...seleccion].map(([zona_id, usuario_id]) => ({ zona_id, usuario_id })),
            }),
          )
        }
      >
        Abrir jornada
      </button>
    </>
  );
}

// Pregunta antes de cerrar o reabrir una zona. Es un <dialog> modal: Esc o «Cancelar» lo cierran.
function ConfirmarZona({ z, accion, onCancelar, onConfirmar }: {
  z: ZonaTablero;
  accion: "cerrar" | "reabrir";
  onCancelar: () => void;
  onConfirmar: () => void;
}) {
  const cerrar = accion === "cerrar";
  const estado = cerrar ? (z.conteos > 0 ? "Zona en conteo" : "Zona sin empezar") : "Zona cerrada";
  const texto = !cerrar
    ? "La zona volverá a estar disponible para contar. Los conteos registrados se conservan."
    : z.conteos > 0
      ? `La zona se marcará como cerrada y ya no se podrán registrar conteos. Los ${z.conteos} conteos registrados se conservan.`
      : "La zona se marcará como cerrada sin registrar conteos.";
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className={`dialogo ${cerrar ? "dialogo-cerrar" : "dialogo-reabrir"}`}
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
        <h2 id="dialogo-titulo" className="dialogo-titulo">{cerrar ? "¿Cerrar conteo?" : "¿Reabrir conteo?"}</h2>
        <p className="dialogo-zona">{z.nombre}</p>
        <p className="dialogo-texto">{texto}</p>
        <div className="dialogo-botones">
          <button type="button" className="boton boton-chico dialogo-cancelar" onClick={onCancelar}>
            Cancelar
          </button>
          <button type="button" className="boton boton-chico dialogo-confirmar" onClick={onConfirmar}>
            {cerrar ? "Cerrar conteo" : "Reabrir conteo"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

function Tablero({ d, jornada, ocupado, hacer, sucursal, verListado }: Props & {
  jornada: Jornada;
  verListado: (zonaId: number) => void;
}) {
  const abierta = jornada.estado === "abierta";
  const cerradas = d.zonasJornada.filter((z) => z.cerrada_en).length;
  const totalConteos = d.zonasJornada.reduce((s, z) => s + z.conteos, 0);
  const fuera = d.zonas.filter((z) => !d.zonasJornada.some((zj) => zj.zona_id === z.id));
  const [zonaNueva, setZonaNueva] = useState("");
  const [confirmar, setConfirmar] = useState<{ z: ZonaTablero; accion: "cerrar" | "reabrir" } | null>(null);

  const zona = (z: ZonaTablero, accion: AccionZona, usuarioId?: number | null) =>
    hacer(() => accionZona(jornada.id, z.zona_id, accion, usuarioId));

  return (
    <>
      {confirmar && (
        <ConfirmarZona
          {...confirmar}
          onCancelar={() => setConfirmar(null)}
          onConfirmar={() => {
            setConfirmar(null);
            void zona(confirmar.z, confirmar.accion);
          }}
        />
      )}
      <div className="tarjeta">
        <div className="tarjeta-cabecera">
          <span className="etiqueta">{abierta ? "Jornada abierta" : "Jornada en revisión"}</span>
          <button type="button" className="enlace" onClick={() => void hacer(async () => {})} disabled={ocupado}>
            Actualizar
          </button>
        </div>
        <p className="nombre">{jornada.nombre}</p>
        <p className="detalle">
          Zonas cerradas: <strong>{cerradas} de {d.zonasJornada.length}</strong> · {totalConteos} conteos ·{" "}
          {d.noEncontrados} no encontrados
          {jornada.cerrada_en && <> · Corte: {horaLocal(jornada.cerrada_en)}</>}
        </p>
      </div>

      {!abierta && (
        <p className="aviso aviso-pendiente">
          En revisión ya no entran conteos nuevos (sí los hechos antes del corte que lleguen tarde por falta de señal).
          Revisá el Resumen y descargá el Excel desde ahí.
        </p>
      )}

      <ul className="lista">
        {d.zonasJornada.map((z) => {
          const estadoZona = z.cerrada_en ? "Cerrada" : z.conteos > 0 ? "Contando" : "Sin empezar";
          return (
            <li key={z.zona_id} className="zona">
              <div className="zona-cabecera">
                <span className="item-nombre">{z.nombre}</span>
                <span className={`chip chip-${estadoZona === "Cerrada" ? "ok" : estadoZona === "Contando" ? "pendiente" : "neutro"}`}>
                  {estadoZona}
                </span>
              </div>
              <p className="item-detalle">
                {z.ronda > 1 && <>Reconteo {z.ronda - 1} · </>}
                {z.conteos} conteos · {z.productos} productos
                {z.personas.length > 0 && <> · {z.personas.join(", ")}</>}
                {z.ultimo && <> · último {horaLocal(z.ultimo)}</>}
              </p>
              {z.personas.length > 1 && (
                <p className="aviso aviso-pendiente">
                  Contaron {z.personas.length} personas en esta zona: revisá en el Resumen que no hayan contado lo mismo
                  dos veces.
                </p>
              )}
              <div className="zona-acciones">
                <ElegirResponsable
                  usuarios={d.usuarios}
                  valor={z.usuario_id}
                  onCambiar={(u) => void zona(z, "asignar", u)}
                  disabled={ocupado}
                />
                <BotonCambiarNombre hacer={hacer} ocupado={ocupado} zonas={d.zonas} id={z.zona_id} nombre={z.nombre} />
                {(z.conteos > 0 || z.cerrada_en) && (
                  <button type="button" className="enlace" onClick={() => verListado(z.zona_id)}>
                    Listado
                  </button>
                )}
                {abierta && !z.cerrada_en && (
                  <button type="button" className="enlace" disabled={ocupado} onClick={() => setConfirmar({ z, accion: "cerrar" })}>
                    Cerrar conteo
                  </button>
                )}
                {z.cerrada_en && (
                  <button type="button" className="enlace" disabled={ocupado} onClick={() => setConfirmar({ z, accion: "reabrir" })}>
                    Reabrir conteo
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {abierta && (
        <section className="seccion">
          <h2 className="seccion-titulo">Agregar una zona a la jornada</h2>
          {fuera.length > 0 && (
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
                  await agregarZonaAJornada(jornada.id, Number(zonaNueva), null);
                  setZonaNueva("");
                })}
              >
                Agregar
              </button>
            </div>
          )}
          <AgregarZona
            sucursal={sucursal}
            zonas={d.zonas}
            ocupado={ocupado}
            hacer={hacer}
            alCrear={(z) => agregarZonaAJornada(jornada.id, z.id, null)}
          />
        </section>
      )}

      {abierta ? (
        <button
          type="button"
          className="boton"
          disabled={ocupado}
          onClick={() => {
            const faltan = d.zonasJornada.length - cerradas;
            if (
              window.confirm(
                `${faltan > 0 ? `Quedan ${faltan} zonas sin cerrar. ` : ""}¿Pasar la jornada a revisión? Desde ese momento no entran conteos nuevos.`,
              )
            ) {
              void hacer(() => cambiarEstadoJornada(jornada.id, "en_revision"));
            }
          }}
        >
          Pasar a revisión
        </button>
      ) : (
        <button
          type="button"
          className="boton boton-claro"
          disabled={ocupado}
          onClick={() => void hacer(() => cambiarEstadoJornada(jornada.id, "abierta"))}
        >
          Volver a abrir la jornada
        </button>
      )}
    </>
  );
}

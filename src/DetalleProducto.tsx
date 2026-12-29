import { useEffect, useState } from "react";
import { obtenerRegistros, type Registro } from "./api";
import { anularRegistro } from "./sincronizacion";
import { confirmarAnulacion, formatoNumero, mensaje } from "./util";

const formatoHora = new Intl.DateTimeFormat("es-PY", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function horaLocal(utc: string): string {
  return formatoHora.format(new Date(`${utc.replace(" ", "T")}Z`));
}

type Respuesta = { tipo: "error"; mensaje: string } | { tipo: "listo"; registros: Registro[] };

// Cada conteo de un producto en la jornada (ronda actual de cada zona), con quién y
// dónde, para revisar y anular el que esté mal (administración).
export function DetalleProducto(props: {
  sucursalId: number;
  jornadaId: number;
  codigo: string;
  soloLectura: boolean; // jornada cerrada (en revisión o exportada): ya no se anula
  onAnulado: () => void;
}) {
  const { sucursalId, jornadaId, codigo, soloLectura, onAnulado } = props;
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [errorAnular, setErrorAnular] = useState<string | null>(null);

  useEffect(() => {
    let vigente = true;
    obtenerRegistros({ jornadaId }, { productoCodigo: codigo, anulados: "incluir" })
      .then((registros) => vigente && setRespuesta({ tipo: "listo", registros }))
      .catch((e) => vigente && setRespuesta({ tipo: "error", mensaje: mensaje(e) }));
    return () => {
      vigente = false;
    };
  }, [jornadaId, codigo]);

  async function anular(r: Registro) {
    if (!r.uuid || anulando || !confirmarAnulacion(r)) return;
    setAnulando(r.uuid);
    setErrorAnular(null);
    try {
      await anularRegistro({
        tipo: r.tipo, uuid: r.uuid, sucursal_id: sucursalId, codigo: r.codigo,
        nombre: r.nombre, unidad: r.unidad, cantidad: r.cantidad,
      });
      onAnulado();
    } catch (e) {
      setErrorAnular(mensaje(e));
    } finally {
      setAnulando(null);
    }
  }

  if (!respuesta) return <p className="detalle-producto vacio">Cargando…</p>;
  if (respuesta.tipo === "error") return <p className="detalle-producto aviso aviso-error">{respuesta.mensaje}</p>;

  // Dos o más personas contaron el mismo producto en la misma zona: puede que lo hayan
  // contado dos veces. En zonas distintas es normal (está en dos lugares) y se suma.
  const porZona = new Map<string, Set<unknown>>();
  const vigentes = respuesta.registros.filter((r) => !r.anulado_en);
  for (const r of vigentes) {
    const z = r.zona ?? "sin zona";
    porZona.set(z, (porZona.get(z) ?? new Set()).add(r.usuario_id ?? r.usuario));
  }
  const dudosas = [...porZona].filter(([, personas]) => personas.size > 1).map(([z]) => z);

  return (
    <div className="detalle-producto">
      {dudosas.length > 0 && (
        <p className="aviso aviso-pendiente">
          En {dudosas.map((z) => `«${z}»`).join(", ")} lo contaron dos o más personas y se suma todo. Revisá que no lo
          hayan contado dos veces.
        </p>
      )}
      {errorAnular && <p className="aviso aviso-error" role="alert">{errorAnular}</p>}
      <ul className="sublista">
        {respuesta.registros.map((r) => (
          <li key={r.uuid ?? `id-${r.id}`} className={r.anulado_en ? "subitem subitem-anulado" : "subitem"}>
            <span className="subitem-texto">
              {r.zona && <>{r.zona} · </>}
              {r.usuario ?? "sin usuario"} · {horaLocal(r.creado_en)}
              {r.comentario && <span className="comentario">«{r.comentario}»</span>}
              {r.anulado_en && (
                <span className="subitem-nota">
                  Anulado por {r.anulado_por ?? "?"} · {horaLocal(r.anulado_en)}
                </span>
              )}
            </span>
            <span className="subitem-cantidad">{formatoNumero.format(r.cantidad)}</span>
            {r.uuid && !r.anulado_en && !soloLectura && (
              <button
                type="button"
                className="enlace enlace-peligro"
                onClick={() => void anular(r)}
                disabled={anulando !== null}
              >
                {anulando === r.uuid ? "Anulando…" : "Anular"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

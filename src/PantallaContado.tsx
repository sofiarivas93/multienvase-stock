import { useEffect, useState } from "react";
import { obtenerRegistros, type Registro } from "./api";
import { elegirZona, useJornada } from "./jornada";
import { pedirRecarga } from "./recarga";
import { useUsuario } from "./sesion";
import { anularRegistro, esAnulacion, useSincronizacion } from "./sincronizacion";
import { confirmarAnulacion, formatoNumero, hoy, inicioDelDia, mensaje, motivoNoAnular } from "./util";

const formatoHora = new Intl.DateTimeFormat("es-PY", { hour: "2-digit", minute: "2-digit" });

function horaLocal(utc: string): string {
  return formatoHora.format(new Date(`${utc.replace(" ", "T")}Z`));
}

type Fila = Registro & { sinEnviar: boolean };

type Respuesta =
  | { clave: string; tipo: "error"; mensaje: string; registros: Registro[] }
  | { clave: string; tipo: "listo"; registros: Registro[] };

// Última lista recibida por sucursal y día: sin conexión se sigue mostrando.
const ultimas = new Map<string, Registro[]>();

// Lo que contó el usuario hoy en esta sucursal, con lo que todavía está en el celular
// sin enviar. Desde acá se anula un conteo equivocado (después se vuelve a contar).
export function PantallaContado({ sucursalId }: { sucursalId: number }) {
  const usuario = useUsuario();
  const { pendientes, enLinea } = useSincronizacion();
  const activa = useJornada(sucursalId);
  const esAdmin = usuario?.rol === "admin";
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [errorAnular, setErrorAnular] = useState<string | null>(null);
  // Lo último anulado desde acá, para ofrecer volver a cargarlo.
  const [recienAnulado, setRecienAnulado] = useState<Fila | null>(null);
  // Anulados desde esta pantalla: no se muestran aunque la lista del servidor todavía
  // no se haya actualizado.
  const [anulados, setAnulados] = useState<ReadonlySet<string>>(new Set());

  // Cuando algo se termina de enviar, se vuelve a pedir la lista al servidor.
  const enCelular = pendientes.length;
  const dia = hoy();
  // También al volver la conexión.
  const clave = `${sucursalId}|${dia}|${recarga}|${enCelular}|${enLinea}`;
  const claveLista = `${usuario?.id}|${sucursalId}|${dia}`;
  // Mientras llega la lista nueva se sigue mostrando la anterior, para que no parpadee.
  const estado = respuesta ?? { tipo: "cargando" as const };

  useEffect(() => {
    let vigente = true;
    const fin = inicioDelDia(dia);
    fin.setDate(fin.getDate() + 1);
    obtenerRegistros({ sucursalId, desde: inicioDelDia(dia), hasta: fin }, { soloMios: true })
      .then((registros) => {
        ultimas.set(claveLista, registros);
        if (vigente) setRespuesta({ clave, tipo: "listo", registros });
      })
      .catch((e) => {
        if (vigente) setRespuesta({ clave, tipo: "error", mensaje: mensaje(e), registros: ultimas.get(claveLista) ?? [] });
      });
    return () => {
      vigente = false;
    };
  }, [sucursalId, dia, clave, claveLista]);

  const mios = pendientes.filter(
    (p) => p.sucursal_id === sucursalId && !p.error && (p.usuario_id === undefined || p.usuario_id === usuario?.id),
  );
  const anulandose = new Set(mios.filter(esAnulacion).map((p) => p.objetivo));
  const locales: Fila[] = mios
    .filter((p) => !esAnulacion(p))
    .map((p): Fila => ({
      tipo: p.tipo === "no_encontrado" ? "no_encontrado" : "conteo",
      id: 0,
      uuid: p.uuid,
      codigo: p.producto_codigo || null,
      nombre: p.producto_nombre,
      unidad: p.unidad,
      cantidad: p.cantidad,
      comentario: p.comentario ?? null,
      creado_en: p.creado_en,
      usuario_id: p.usuario_id ?? null,
      usuario: p.usuario_nombre ?? null,
      zona: p.zona_nombre ?? null,
      zona_id: p.zona_id ?? null,
      anulado_en: null,
      anulado_por: null,
      // Lo que no se envió todavía toma el estado de la jornada guardada en el celular: si su
      // jornada ya no es la activa, se cerró.
      estado_jornada:
        p.jornada_id == null || !activa ? null
        : activa.jornada?.id === p.jornada_id ? activa.jornada.estado
        : "exportada",
      zona_cerrada_en:
        activa?.jornada?.id === p.jornada_id
          ? (activa?.zonas.find((z) => z.zona_id === p.zona_id)?.cerrada_en ?? null)
          : null,
      sinEnviar: true,
    }))
    .reverse();
  const uuidsLocales = new Set(locales.map((f) => f.uuid));
  const delServidor: Fila[] = (estado.tipo === "cargando" ? (ultimas.get(claveLista) ?? []) : estado.registros)
    .filter((r) => !(r.uuid && (uuidsLocales.has(r.uuid) || anulandose.has(r.uuid) || anulados.has(r.uuid))))
    .map((r) => ({ ...r, sinEnviar: false }));
  const filas = [...locales, ...delServidor];

  async function anular(f: Fila) {
    if (!f.uuid || anulando) return;
    if (!confirmarAnulacion({ ...f, usuario: null })) return;
    setAnulando(f.uuid);
    setErrorAnular(null);
    setRecienAnulado(null);
    try {
      await anularRegistro({
        tipo: f.tipo, uuid: f.uuid, sucursal_id: sucursalId, codigo: f.codigo,
        nombre: f.nombre, unidad: f.unidad, cantidad: f.cantidad,
      });
      setAnulados((s) => new Set(s).add(f.uuid as string));
      setRecienAnulado(f);
      setRecarga((n) => n + 1);
    } catch (e) {
      setErrorAnular(mensaje(e));
    } finally {
      setAnulando(null);
    }
  }

  // Abre Contar con ese producto (y su zona) para cargar la cantidad correcta.
  function volverACargar(f: Fila) {
    if (f.zona_id !== null) elegirZona(sucursalId, f.zona_id);
    pedirRecarga({ sucursal_id: sucursalId, zona_id: f.zona_id, tipo: f.tipo, codigo: f.codigo, nombre: f.nombre });
    location.hash = "";
  }

  return (
    <main className="contenido">
      {errorAnular && <p className="aviso aviso-error" role="alert">{errorAnular}</p>}
      {recienAnulado && (
        <div className="aviso aviso-neutro aviso-con-accion" role="status">
          <span>
            Anulado: {formatoNumero.format(recienAnulado.cantidad)}
            {recienAnulado.unidad ? ` ${recienAnulado.unidad}` : ""} de {recienAnulado.nombre}. Queda en el historial.
          </span>
          {!recienAnulado.zona_cerrada_en && recienAnulado.estado_jornada !== "exportada" && (
            <button type="button" className="enlace" onClick={() => volverACargar(recienAnulado)}>
              Volver a cargar
            </button>
          )}
        </div>
      )}
      {estado.tipo === "error" && (
        <div className="aviso aviso-pendiente" role="status">
          {ultimas.has(claveLista)
            ? "Sin conexión: lo ya enviado puede no estar al día."
            : locales.length > 0
              ? "No se pudo traer lo ya enviado: se muestra solo lo que está en el celular."
              : estado.mensaje}{" "}
          <button type="button" className="enlace" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button>
        </div>
      )}

      {estado.tipo === "cargando" && filas.length === 0 ? (
        <p className="vacio">Cargando…</p>
      ) : filas.length === 0 ? (
        estado.tipo === "listo" && <p className="vacio">Todavía no contaste nada hoy en esta sucursal.</p>
      ) : (
        <>
          <p className="totales">
            Hoy: <strong>{filas.length}</strong> {filas.length === 1 ? "registro" : "registros"}. Si cargaste algo mal,
            anulalo y volvé a contarlo mientras la zona siga abierta; después, pedíselo a administración.
          </p>
          <ul className="lista">
            {filas.map((f) => (
              <li key={f.uuid ?? `id-${f.id}`} className="item">
                <div className="item-texto">
                  <p className="item-nombre">
                    {f.tipo === "no_encontrado" && <span className="etiqueta-tipo">No encontrado</span>}
                    {f.nombre}
                  </p>
                  <p className="item-detalle">
                    {f.codigo && <><span className="codigo">{f.codigo}</span>{" · "}</>}
                    {f.zona && <>{f.zona} · </>}
                    {horaLocal(f.creado_en)}
                    {f.sinEnviar && <> · <span className="sin-enviar">sin enviar</span></>}
                  </p>
                  {f.comentario && <p className="comentario">«{f.comentario}»</p>}
                </div>
                <div className="item-derecha">
                  <p className="item-cantidad">
                    {formatoNumero.format(f.cantidad)}
                    {f.unidad && <span className="item-unidad"> {f.unidad}</span>}
                  </p>
                  {f.uuid && motivoNoAnular(f, esAdmin) && (
                    <span className="item-unidad">{motivoNoAnular(f, esAdmin)}</span>
                  )}
                  {f.uuid && !motivoNoAnular(f, esAdmin) && (
                    <button
                      type="button"
                      className="enlace enlace-peligro"
                      onClick={() => void anular(f)}
                      disabled={anulando !== null}
                    >
                      {anulando === f.uuid ? "Anulando…" : "Anular"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

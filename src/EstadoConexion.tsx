import { descartarPendiente, sePuedeEnviar, sincronizar, useSincronizacion } from "./sincronizacion";
import { formatoNumero } from "./util";

// Franja con el estado de la conexión y de los conteos guardados en el celular.
// No muestra nada cuando hay conexión y todo está enviado.
export function EstadoConexion() {
  const { pendientes, enviando, enLinea } = useSincronizacion();
  const porEnviar = pendientes.filter(sePuedeEnviar);
  const rechazados = pendientes.filter((p) => p.error);
  // Cargados en este celular por otro usuario: se envían cuando esa persona vuelva a entrar.
  const deOtros = new Map<string, number>();
  for (const p of pendientes) {
    if (!p.error && !sePuedeEnviar(p)) {
      const quien = p.usuario_nombre ?? "otro usuario";
      deOtros.set(quien, (deOtros.get(quien) ?? 0) + 1);
    }
  }
  const n = porEnviar.length;
  const conteos = (k: number) => `${k} ${k === 1 ? "conteo" : "conteos"}`;

  if (enLinea && n === 0 && rechazados.length === 0 && deOtros.size === 0) return null;

  return (
    <div className="estado-conexion">
      {(!enLinea || n > 0) && (
        <div className={`estado ${enLinea ? "estado-pendiente" : "estado-sin-conexion"}`} role="status">
          <span>
            {!enLinea ? (
              <>
                <strong>Sin conexión.</strong>{" "}
                {n > 0 ? `${conteos(n)} guardados en el celular.` : "Podés seguir contando: se guarda en el celular."}
              </>
            ) : enviando ? (
              `Enviando ${conteos(n)}…`
            ) : (
              `${conteos(n)} sin enviar.`
            )}
          </span>
          {enLinea && n > 0 && !enviando && (
            <button type="button" className="enlace" onClick={() => void sincronizar()}>Reintentar</button>
          )}
        </div>
      )}

      {[...deOtros].map(([quien, k]) => (
        <div key={quien} className="estado estado-pendiente" role="status">
          <span>
            {conteos(k)} de <strong>{quien}</strong> sin enviar: se envían cuando esa persona vuelva a entrar en este
            celular.
          </span>
        </div>
      ))}

      {rechazados.map((p) => (
        <div key={p.uuid} className="estado estado-error" role="alert">
          <span>
            <strong>No se pudo guardar</strong> {formatoNumero.format(p.cantidad)} {p.unidad ?? ""} ·{" "}
            {p.tipo === "no_encontrado"
              ? `No encontrado: ${p.producto_nombre}`
              : p.tipo === "anular_conteo" || p.tipo === "anular_no_encontrado"
                ? `Anular: ${p.producto_nombre}`
                : p.producto_nombre}:{" "}
            {p.error}
          </span>
          <button type="button" className="enlace" onClick={() => void descartarPendiente(p.uuid)}>Descartar</button>
        </div>
      ))}
    </div>
  );
}

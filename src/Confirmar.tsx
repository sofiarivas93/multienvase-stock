import type { ReactNode } from "react";

// Cuadro de confirmación (<dialog> modal): Esc, «Cancelar» o tocar fuera lo cierran.
export function Confirmar({ estado, titulo, subtitulo, texto, accion, tono, onCancelar, onConfirmar }: {
  estado: string; // etiqueta chica de arriba, por ejemplo «Zona cerrada»
  titulo: string;
  subtitulo?: string;
  texto: ReactNode;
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
        <div className="dialogo-texto">{texto}</div>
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

// Lo que implica cerrar una jornada definitivamente (estado «exportada»), para el cuadro de confirmación.
export function TextoCerrarDefinitivamente() {
  return (
    <>
      <p>Al cerrarla definitivamente:</p>
      <ul className="dialogo-lista">
        <li>No se pueden agregar ni anular conteos, ni reabrir zonas.</li>
        <li>No se puede volver a abrir: si falta contar algo, hay que abrir una jornada nueva.</li>
        <li>Se libera la sucursal para abrir la próxima jornada.</li>
        <li>El resumen y el Excel para Startsoft se pueden seguir viendo y descargando.</li>
      </ul>
      <p>Hacelo cuando el ajuste ya esté cargado en Startsoft.</p>
    </>
  );
}

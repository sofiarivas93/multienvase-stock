import { useEffect, useState, type FormEvent } from "react";
import { crearUsuario, editarUsuario, obtenerUsuarios, type Sucursal, type UsuarioAdmin } from "./api";
import { useUsuario } from "./sesion";
import { mensaje } from "./util";

type Rol = "empleado" | "admin";

function ElegirSucursal(props: { sucursales: Sucursal[]; valor: number | null; onCambiar: (v: number | null) => void }) {
  return (
    <select
      className="control"
      value={props.valor ?? ""}
      onChange={(e) => props.onCambiar(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="">Cualquiera (elige al entrar)</option>
      {props.sucursales.map((s) => (
        <option key={s.id} value={s.id}>{s.nombre}</option>
      ))}
    </select>
  );
}

// Usuarios: alta, cambio de PIN, desbloqueo, rol, sucursal habitual y baja.
export function AdminUsuarios({ sucursales }: { sucursales: Sucursal[] }) {
  const yo = useUsuario();
  const [usuarios, setUsuarios] = useState<UsuarioAdmin[] | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<number | "nuevo" | null>(null);

  useEffect(() => {
    let vigente = true;
    obtenerUsuarios(true)
      .then((u) => vigente && setUsuarios(u))
      .catch((e) => vigente && setError(mensaje(e)));
    return () => {
      vigente = false;
    };
  }, [recarga]);

  const listo = (texto: string) => {
    setAviso(texto);
    setError(null);
    setAbierto(null);
    setRecarga((k) => k + 1);
  };
  const nombreSucursal = (id: number | null) => sucursales.find((s) => s.id === id)?.nombre ?? "cualquier sucursal";

  return (
    <>
      {aviso && <p className="aviso aviso-ok" role="status">{aviso}</p>}
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}

      {abierto === "nuevo" ? (
        <FormNuevo
          sucursales={sucursales}
          onCancelar={() => setAbierto(null)}
          onCreado={(u) => listo(`Listo: ${u.nombre} ya puede entrar como «${u.usuario}» con el PIN que le diste.`)}
        />
      ) : (
        <button type="button" className="boton boton-claro" onClick={() => { setAbierto("nuevo"); setAviso(null); }}>
          Nuevo usuario
        </button>
      )}

      {!usuarios ? (
        <p className="vacio">Cargando…</p>
      ) : (
        <ul className="lista">
          {usuarios.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                className="item item-boton"
                aria-expanded={abierto === u.id}
                onClick={() => { setAbierto(abierto === u.id ? null : u.id); setAviso(null); }}
              >
                <span className="item-texto">
                  <span className="item-nombre">
                    {u.nombre}
                    {!u.activo && <span className="etiqueta-tipo">De baja</span>}
                    {u.bloqueado_hasta && <span className="etiqueta-tipo">Bloqueado</span>}
                  </span>
                  <span className="item-detalle">
                    {u.usuario} · {u.rol === "admin" ? "administración" : "empleado"} · {nombreSucursal(u.sucursal_id)}
                  </span>
                </span>
              </button>
              {abierto === u.id && (
                <FormEditar
                  u={u}
                  esYo={u.id === yo?.id}
                  sucursales={sucursales}
                  onListo={listo}
                  onError={setError}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FormNuevo(props: { sucursales: Sucursal[]; onCancelar: () => void; onCreado: (u: UsuarioAdmin) => void }) {
  const [usuario, setUsuario] = useState("");
  const [nombre, setNombre] = useState("");
  const [pin, setPin] = useState("");
  const [rol, setRol] = useState<Rol>("empleado");
  const [sucursal, setSucursal] = useState<number | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      props.onCreado(await crearUsuario({ usuario: usuario.trim().toLowerCase(), nombre, pin, rol, sucursal_id: sucursal }));
    } catch (err) {
      setError(mensaje(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form className="tarjeta formulario" onSubmit={guardar}>
      <div className="tarjeta-cabecera">
        <span className="etiqueta">Nuevo usuario</span>
        <button type="button" className="enlace" onClick={props.onCancelar}>Cancelar</button>
      </div>
      <label className="campo">
        <span className="etiqueta">Nombre</span>
        <input className="control" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} />
      </label>
      <label className="campo">
        <span className="etiqueta">Usuario (para entrar)</span>
        <input
          className="control"
          value={usuario}
          onChange={(e) => setUsuario(e.target.value.toLowerCase().replace(/\s/g, ""))}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="ej.: maria"
        />
      </label>
      <label className="campo">
        <span className="etiqueta">PIN (4 a 6 números)</span>
        <input
          className="control"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
        />
      </label>
      <label className="campo">
        <span className="etiqueta">Rol</span>
        <select className="control" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
          <option value="empleado">Empleado (cuenta)</option>
          <option value="admin">Administración</option>
        </select>
      </label>
      <label className="campo">
        <span className="etiqueta">Sucursal habitual</span>
        <ElegirSucursal sucursales={props.sucursales} valor={sucursal} onCambiar={setSucursal} />
      </label>
      {error && <p className="aviso aviso-error" role="alert">{error}</p>}
      <button type="submit" className="boton" disabled={enviando || !nombre.trim() || !usuario || !/^\d{4,6}$/.test(pin)}>
        {enviando ? "Guardando…" : "Crear usuario"}
      </button>
    </form>
  );
}

function FormEditar(props: {
  u: UsuarioAdmin;
  esYo: boolean;
  sucursales: Sucursal[];
  onListo: (texto: string) => void;
  onError: (texto: string) => void;
}) {
  const { u } = props;
  const [nombre, setNombre] = useState(u.nombre);
  const [rol, setRol] = useState<Rol>(u.rol);
  const [sucursal, setSucursal] = useState<number | null>(u.sucursal_id);
  const [pin, setPin] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function hacer(cambios: Parameters<typeof editarUsuario>[1], texto: string) {
    setEnviando(true);
    try {
      await editarUsuario(u.id, cambios);
      props.onListo(texto);
    } catch (e) {
      props.onError(mensaje(e));
    } finally {
      setEnviando(false);
    }
  }

  const cambios = {
    ...(nombre.trim() !== u.nombre ? { nombre } : {}),
    ...(rol !== u.rol ? { rol } : {}),
    ...(sucursal !== u.sucursal_id ? { sucursal_id: sucursal } : {}),
    ...(pin ? { pin } : {}),
  };
  const hayCambios = Object.keys(cambios).length > 0;

  return (
    <form
      className="detalle-producto formulario"
      onSubmit={(e) => {
        e.preventDefault();
        void hacer(cambios, `Guardado: ${nombre.trim()}.${pin ? " El PIN nuevo ya vale (y se cerraron sus sesiones abiertas)." : ""}`);
      }}
    >
      {u.activo ? (
        <>
          <label className="campo">
            <span className="etiqueta">Nombre</span>
            <input className="control" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} />
          </label>
          <label className="campo">
            <span className="etiqueta">Rol</span>
            <select className="control" value={rol} onChange={(e) => setRol(e.target.value as Rol)} disabled={props.esYo}>
              <option value="empleado">Empleado (cuenta)</option>
              <option value="admin">Administración</option>
            </select>
          </label>
          <label className="campo">
            <span className="etiqueta">Sucursal habitual</span>
            <ElegirSucursal sucursales={props.sucursales} valor={sucursal} onCambiar={setSucursal} />
          </label>
          <label className="campo">
            <span className="etiqueta">PIN nuevo (dejalo vacío para no cambiarlo)</span>
            <input
              className="control"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
            />
          </label>
          <button type="submit" className="boton" disabled={enviando || !hayCambios || (pin !== "" && !/^\d{4,6}$/.test(pin))}>
            Guardar cambios
          </button>
          <div className="zona-acciones">
            {u.bloqueado_hasta && (
              <button type="button" className="enlace" disabled={enviando}
                onClick={() => void hacer({ desbloquear: true }, `${u.nombre} ya puede volver a entrar.`)}>
                Desbloquear
              </button>
            )}
            {!props.esYo && (
              <button type="button" className="enlace enlace-peligro" disabled={enviando}
                onClick={() => {
                  if (window.confirm(`¿Dar de baja a ${u.nombre}? No va a poder entrar; lo que contó queda guardado.`)) {
                    void hacer({ activo: false }, `${u.nombre} quedó dado de baja.`);
                  }
                }}>
                Dar de baja
              </button>
            )}
          </div>
        </>
      ) : (
        <button type="button" className="boton boton-claro" disabled={enviando}
          onClick={() => void hacer({ activo: true }, `${u.nombre} está activo de nuevo.`)}>
          Reactivar
        </button>
      )}
    </form>
  );
}

import { useState, type FormEvent } from "react";
import { iniciarSesion } from "./api";
import { guardarSesion } from "./sesion";
import { alIniciarSesion } from "./sincronizacion";
import { mensaje } from "./util";

const CLAVE_ULTIMO_USUARIO = "ultimo_usuario";

// Ingreso con usuario y PIN. Necesita conexión; después la sesión queda guardada
// en el celular y se puede contar sin señal.
export function PantallaIngreso() {
  const [usuario, setUsuario] = useState(() => localStorage.getItem(CLAVE_ULTIMO_USUARIO) ?? "");
  const [pin, setPin] = useState("");
  const [entrando, setEntrando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pinValido = /^\d{4,6}$/.test(pin);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    if (!usuario.trim() || !pinValido || entrando) return;
    setEntrando(true);
    setError(null);
    try {
      const sesion = await iniciarSesion(usuario.trim(), pin);
      localStorage.setItem(CLAVE_ULTIMO_USUARIO, sesion.usuario.usuario);
      guardarSesion(sesion.token, sesion.usuario);
      alIniciarSesion();
    } catch (e) {
      setError(mensaje(e));
      setPin("");
    } finally {
      setEntrando(false);
    }
  }

  return (
    <div className="app">
      <header className="cabecera">
        <h1>Conteo de stock</h1>
      </header>
      <main className="contenido">
        <form id="form-ingreso" className="producto" onSubmit={entrar}>
          <label className="campo">
            <span className="etiqueta">Usuario</span>
            <input
              className="control"
              value={usuario}
              onChange={(e) => setUsuario(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              autoFocus={!usuario}
            />
          </label>
          <label className="campo">
            <span className="etiqueta">PIN</span>
            <input
              className="control control-pin"
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="current-password"
              enterKeyHint="go"
              placeholder="4 a 6 números"
              autoFocus={!!usuario}
            />
          </label>
          {error && <p className="aviso aviso-error" role="alert">{error}</p>}
          <p className="detalle">Si no tenés usuario o te olvidaste el PIN, pedíselo a administración.</p>
        </form>
      </main>
      <footer className="barra-inferior">
        <button type="submit" form="form-ingreso" className="boton" disabled={!usuario.trim() || !pinValido || entrando}>
          {entrando ? "Entrando…" : "Entrar"}
        </button>
      </footer>
    </div>
  );
}

// Sesión del usuario, guardada en el celular. El token dura 30 días: así se puede
// seguir contando sin señal y los conteos se envían cuando vuelve la conexión.
import { useSyncExternalStore } from "react";

export type Usuario = {
  id: number;
  usuario: string;
  nombre: string;
  rol: "empleado" | "admin";
  sucursal_id: number | null;
};

const CLAVE = "sesion";

type Sesion = { token: string; usuario: Usuario };

function leer(): Sesion | null {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE) ?? "null");
    return s && typeof s.token === "string" && s.usuario ? s : null;
  } catch {
    return null;
  }
}

let actual = leer();
const oyentes = new Set<() => void>();

function emitir() {
  oyentes.forEach((f) => f());
}

export function tokenSesion(): string | null {
  return actual?.token ?? null;
}

export function usuarioSesion(): Usuario | null {
  return actual?.usuario ?? null;
}

export function guardarSesion(token: string, usuario: Usuario) {
  actual = { token, usuario };
  localStorage.setItem(CLAVE, JSON.stringify(actual));
  emitir();
}

// Actualiza los datos del usuario (nombre, rol) sin cambiar el token.
export function actualizarUsuario(usuario: Usuario) {
  if (!actual) return;
  guardarSesion(actual.token, usuario);
}

export function olvidarSesion() {
  if (!actual) return;
  actual = null;
  localStorage.removeItem(CLAVE);
  emitir();
}

export function useUsuario(): Usuario | null {
  return useSyncExternalStore(
    (f) => {
      oyentes.add(f);
      return () => oyentes.delete(f);
    },
    usuarioSesion,
  );
}

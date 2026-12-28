// Jornada activa de cada sucursal y zona elegida, guardadas en el celular para poder
// contar sin conexión. Se actualizan al abrir la app, al volver la señal y cada minuto
// (administración puede cerrar, reabrir o mandar a recontar una zona).
import { useSyncExternalStore } from "react";
import { obtenerJornadaActiva, type Jornada, type ZonaDeJornada } from "./api";

export type JornadaActiva = { jornada: Jornada | null; zonas: ZonaDeJornada[] };

const cache = new Map<number, JornadaActiva | null>();
const oyentes = new Set<() => void>();

function emitir() {
  oyentes.forEach((f) => f());
}

function guardada(sucursalId: number): JornadaActiva | null {
  if (!cache.has(sucursalId)) {
    let valor: JornadaActiva | null = null;
    try {
      valor = JSON.parse(localStorage.getItem(`jornada_${sucursalId}`) ?? "null");
    } catch {
      valor = null;
    }
    cache.set(sucursalId, valor);
  }
  return cache.get(sucursalId) ?? null;
}

// Pide la jornada al servidor. Sin conexión se sigue con la guardada.
export async function actualizarJornada(sucursalId: number): Promise<void> {
  try {
    const activa = await obtenerJornadaActiva(sucursalId);
    localStorage.setItem(`jornada_${sucursalId}`, JSON.stringify(activa));
    cache.set(sucursalId, activa);
    emitir();
  } catch {
    // Sin conexión o sesión vencida: queda lo guardado.
  }
}

function suscribir(f: () => void) {
  oyentes.add(f);
  return () => oyentes.delete(f);
}

// null: todavía no se sabe (nunca se descargó en este celular).
export function useJornada(sucursalId: number): JornadaActiva | null {
  return useSyncExternalStore(suscribir, () => guardada(sucursalId));
}

// Zona elegida en esta sucursal.

const zonas = new Map<number, number | null>();

function zonaGuardada(sucursalId: number): number | null {
  if (!zonas.has(sucursalId)) {
    const n = Number(localStorage.getItem(`zona_${sucursalId}`));
    zonas.set(sucursalId, n > 0 ? n : null);
  }
  return zonas.get(sucursalId) ?? null;
}

export function elegirZona(sucursalId: number, zonaId: number | null) {
  zonas.set(sucursalId, zonaId);
  if (zonaId) localStorage.setItem(`zona_${sucursalId}`, String(zonaId));
  else localStorage.removeItem(`zona_${sucursalId}`);
  emitir();
}

export function useZonaElegida(sucursalId: number): number | null {
  return useSyncExternalStore(suscribir, () => zonaGuardada(sucursalId));
}

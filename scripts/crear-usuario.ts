// Crea o actualiza un usuario de la app (mientras no exista el panel de administración).
//
// Uso:
//   npm run crear:usuario -- --usuario=maria --nombre="María López" --pin=1234 [--rol=admin] [--sucursal=1] [--remote | --qa]
//   npm run crear:usuario -- --usuario=maria --desactivar [--remote | --qa]
//
// Si el usuario ya existe, se actualizan nombre, PIN, rol y sucursal, y queda activo y
// desbloqueado: sirve también para cambiar un PIN olvidado. Sin --remote trabaja sobre la
// base local de desarrollo; --remote es la base de producción y --qa, la base de QA en
// Cloudflare (multienvase-stock-db-qa).
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aleatorioHex, hashPin, PIN_VALIDO } from "../worker/pin.ts";

function salir(mensaje: string): never {
  console.error(mensaje);
  process.exit(1);
}

const opciones: Record<string, string> = {};
for (const arg of process.argv.slice(2)) {
  const m = arg.match(/^--([^=]+)(?:=(.*))?$/);
  if (!m) salir(`Argumento no reconocido: ${arg}`);
  opciones[m[1]] = m[2] ?? "";
}

const texto = (v: string) => `'${v.replace(/'/g, "''")}'`;
const usuario = opciones.usuario?.trim().toLowerCase();
if (!usuario || !/^[a-z0-9._-]{2,40}$/.test(usuario)) {
  salir("Indicá --usuario=<nombre de usuario>: letras sin acentos, números, punto, guion; sin espacios.");
}

let sql: string;
if ("desactivar" in opciones) {
  sql =
    `UPDATE usuarios SET activo = 0 WHERE usuario = ${texto(usuario)};\n` +
    `DELETE FROM sesiones WHERE usuario_id IN (SELECT id FROM usuarios WHERE usuario = ${texto(usuario)});`;
} else {
  const nombre = opciones.nombre?.trim();
  const pin = opciones.pin?.trim() ?? "";
  const rol = opciones.rol ?? "empleado";
  const sucursal = opciones.sucursal;
  if (!nombre) salir('Indicá --nombre="Nombre para mostrar".');
  if (!PIN_VALIDO.test(pin)) salir("Indicá --pin=<4 a 6 números>.");
  if (rol !== "empleado" && rol !== "admin") salir("--rol tiene que ser empleado o admin.");
  if (sucursal !== undefined && !/^\d+$/.test(sucursal)) salir("--sucursal tiene que ser el número de la sucursal (1 a 4).");

  const sal = aleatorioHex(16);
  const hash = await hashPin(pin, sal);
  const suc = sucursal ?? "NULL";
  sql =
    `INSERT INTO usuarios (usuario, nombre, pin_hash, pin_sal, rol, sucursal_id) ` +
    `VALUES (${texto(usuario)}, ${texto(nombre)}, '${hash}', '${sal}', '${rol}', ${suc}) ` +
    `ON CONFLICT(usuario) DO UPDATE SET nombre = excluded.nombre, pin_hash = excluded.pin_hash, ` +
    `pin_sal = excluded.pin_sal, rol = excluded.rol, sucursal_id = excluded.sucursal_id, ` +
    `activo = 1, intentos_fallidos = 0, bloqueado_hasta = NULL;\n` +
    // Con PIN nuevo, se cierran las sesiones abiertas con el anterior.
    `DELETE FROM sesiones WHERE usuario_id IN (SELECT id FROM usuarios WHERE usuario = ${texto(usuario)});`;
}

if ("remote" in opciones && "qa" in opciones) salir("Usá --remote (producción) o --qa, no los dos.");

const carpeta = mkdtempSync(join(tmpdir(), "crear-usuario-"));
const archivo = join(carpeta, "usuario.sql");
writeFileSync(archivo, sql, "utf-8");
try {
  const qa = "qa" in opciones;
  const base = qa ? "multienvase-stock-db-qa --env qa" : "multienvase-stock-db";
  const destino = qa || "remote" in opciones ? "--remote" : "--local";
  // Para pruebas, --persist-to apunta a una base local en otra carpeta.
  const persistir = opciones["persist-to"] ? ` --persist-to "${opciones["persist-to"]}"` : "";
  execSync(`npx wrangler d1 execute ${base} ${destino} --file "${archivo}"${persistir}`, {
    stdio: "inherit",
    env: { ...process.env, CI: "true" },
  });
  console.log(`\nListo: usuario "${usuario}" ${"desactivar" in opciones ? "desactivado" : "guardado"} (${qa ? "QA" : destino === "--remote" ? "producción" : "local"}).`);
} finally {
  rmSync(carpeta, { recursive: true, force: true });
}

// Hash del PIN y de los tokens de sesión. Solo usa WebCrypto, así sirve igual en el
// Worker y en scripts/crear-usuario.ts (Node).
//
// Un PIN de 4 a 6 cifras se adivina rápido si alguien se lleva la base, haga lo que haga
// el hash: la protección real es el bloqueo tras varios intentos fallidos. Por eso pocas
// iteraciones, que alcanzan y no gastan el tiempo de CPU del Worker.
const ITERACIONES = 2_000;

export const PIN_VALIDO = /^\d{4,6}$/;

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function deHex(texto: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(texto.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(texto.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function aleatorioHex(bytes: number): string {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hashPin(pin: string, salHex: string): Promise<string> {
  const clave = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: deHex(salHex), iterations: ITERACIONES },
    clave,
    256,
  );
  return hex(bits);
}

export async function sha256(texto: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
}

// Comparación de tiempo constante, para no dar pistas por la demora.
export function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}

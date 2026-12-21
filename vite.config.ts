import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { cloudflare } from "@cloudflare/vite-plugin";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

// Genera /sw.js a partir de service-worker/sw.js con la lista de todos los
// archivos del build (incluidos los que se cargan bajo demanda, como el lector
// de códigos), para que la app entera quede guardada y funcione sin conexión.
function serviceWorker(): Plugin {
  return {
    name: "multienvase:service-worker",
    apply: "build",
    applyToEnvironment: (entorno) => entorno.name === "client",
    generateBundle(_, bundle) {
      const publicos = readdirSync("public");
      const archivos = [...Object.keys(bundle), ...publicos]
        .filter((f) => f !== "index.html" && f !== "sw.js" && !f.startsWith(".") && !f.endsWith(".map"))
        .map((f) => `/${f}`);
      const precache = ["/", ...archivos.sort()];

      // La versión cambia si cambia cualquier archivo: así el celular descarga la nueva.
      const hash = createHash("sha256");
      for (const salida of Object.values(bundle)) {
        hash.update(salida.fileName);
        hash.update(salida.type === "chunk" ? salida.code : salida.source);
      }
      for (const f of publicos) hash.update(f).update(readFileSync(`public/${f}`));

      const codigo = readFileSync("service-worker/sw.js", "utf-8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__PRECACHE__", JSON.stringify(precache));
      this.emitFile({ type: "asset", fileName: "sw.js", source: codigo });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cloudflare(), serviceWorker()],
});

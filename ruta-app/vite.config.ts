import { defineConfig } from "vite";

export default defineConfig({
  // El proceso auxiliar de MapLibre es un módulo.
  worker: { format: "es" },
  build: { chunkSizeWarningLimit: 1500, rollupOptions: { input: ["index.html", "comprobacion.html"] } },
  // La guía usa las reglas de Gestivo (src/lib/ruta).
  server: { fs: { allow: [".."] } },
});

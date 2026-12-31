/**
 * Gestivo Ruta: arma lo que hay que llevar a producción para tener allá las
 * mismas rutas que en desarrollo. Solo lee la base; escribe en
 * ruta-app/produccion/ (no va en git):
 *
 *   rutas.sql   guías, puntos, avisos y publicaciones, para el SQL Editor
 *   archivos/   lo que se sube antes al bucket `ruta-paquetes`, con sus carpetas
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/ruta/exportar-produccion.mts
 *
 * No lleva fotos ni voces grabadas: si hay alguna, se detiene.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createAdminClient } from "@/lib/supabase/admin";

const SALIDA = "ruta-app/produccion";
const db = createAdminClient();
type Fila = Record<string, unknown>;

async function leer(tabla: string, orden: string, vigente = false): Promise<Fila[]> {
  const q = db.from(tabla).select("*").order(orden).limit(1000);
  const { data, error } = await (vigente ? q.eq("vigente", true) : q);
  if (error) throw new Error(`${tabla}: ${error.message}`);
  if (data.length === 1000) throw new Error(`${tabla}: hay más de 1000 filas, falta paginar.`);
  return data;
}

const [kml, guias, puntos, avisos, anclas, fotos, base, publicaciones] = await Promise.all([
  leer("operativo_rutas_kml", "ruta", true), leer("ruta_guias", "ruta"), leer("ruta_puntos_marcacion", "id"), leer("ruta_avisos", "id"),
  leer("ruta_avisos_anclas", "id"), leer("ruta_fotos", "id"), leer("ruta_base", "version", true), leer("ruta_publicaciones", "ruta", true),
]);
if (fotos.length || avisos.some((a) => a.voz_audio)) throw new Error("Hay fotos o voces grabadas: este script todavía no las lleva.");
const trazados = kml.filter((k) => guias.some((g) => g.ruta === k.ruta));
for (const g of guias) if (g.kml_id !== trazados.find((k) => k.ruta === g.ruta)?.id) throw new Error(`${g.ruta}: la guía no es del trazado vigente.`);

// ── Archivos ──
const archivos = [
  ...base.flatMap((b) => [[b.mapa_archivo, b.mapa_sha256], [b.red_archivo, b.red_sha256]]),
  ...publicaciones.map((p) => [p.archivo, p.sha256]),
] as [string, string][];
for (const [archivo, sha256] of archivos) {
  const { data, error } = await db.storage.from("ruta-paquetes").download(archivo);
  if (error || !data) throw new Error(`${archivo}: ${error?.message ?? "vacío"}`);
  const b = Buffer.from(await data.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== sha256) throw new Error(`${archivo}: llegó dañado`);
  const destino = path.join(SALIDA, "archivos", archivo);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, b);
}

// ── SQL ──
/** El id del trazado puede ser otro en producción: va una marca y allá se cambia. */
const marcar = (x: unknown): unknown =>
  Array.isArray(x) ? x.map(marcar)
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "kml_id" && v != null ? "@KML@" : marcar(v)]))
      : x;
const json = (filas: unknown) => {
  const t = JSON.stringify(filas);
  if (t.includes("$datos$")) throw new Error("Los datos chocan con las comillas del SQL.");
  return `$datos$${t}$datos$`;
};
const sql = `-- Gestivo Ruta: lleva a producción las rutas armadas en desarrollo.
-- Generado con scripts/ruta/exportar-produccion.mts el ${new Date().toISOString().slice(0, 10)}. No es una migración.
--
-- Rutas: ${guias.map((g) => g.ruta).join("; ")}.
--
-- Antes: las seis migraciones «gestivo_ruta» (20261228162150 a 20261231201142)
-- y los archivos de la carpeta archivos/ en el bucket ruta-paquetes.
--
-- Corre entera o no cambia nada, y se puede repetir. Una ruta que ya tenga guía
-- o puntos en producción no se toca. Sin los archivos deja las guías y no publica.

BEGIN;

CREATE TEMP TABLE _trazados ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(${json(trazados.map((k) => ({ ruta: k.ruta, archivo_ruta: k.archivo_ruta, num_puntos: k.num_puntos, longitud_km: k.longitud_km })))}::jsonb)
  AS t(ruta TEXT, archivo_ruta TEXT, num_puntos INTEGER, longitud_km NUMERIC);

DO $$
DECLARE falta TEXT;
BEGIN
  SELECT string_agg(t, ', ') INTO falta
  FROM unnest(ARRAY['ruta_guias', 'ruta_puntos_marcacion', 'ruta_fotos', 'ruta_avisos', 'ruta_avisos_anclas', 'ruta_base', 'ruta_publicaciones', 'ruta_tabletas']) t
  WHERE to_regclass('public.' || t) IS NULL;
  IF falta IS NOT NULL THEN RAISE EXCEPTION 'Faltan migraciones de Gestivo Ruta. No existen: %', falta; END IF;
  SELECT string_agg(t.ruta, ', ') INTO falta FROM _trazados t
  WHERE NOT EXISTS (SELECT 1 FROM operativo_rutas_kml k
    WHERE k.ruta = t.ruta AND k.vigente AND k.archivo_ruta = t.archivo_ruta AND k.num_puntos = t.num_puntos AND k.longitud_km = t.longitud_km);
  IF falta IS NOT NULL THEN RAISE EXCEPTION 'El trazado vigente de producción no es el mismo de desarrollo en: %', falta; END IF;
END $$;

-- Solo las rutas que producción todavía no tiene armadas.
CREATE TEMP TABLE _nuevas ON COMMIT DROP AS
SELECT t.ruta, k.id AS kml_id FROM _trazados t
JOIN operativo_rutas_kml k ON k.ruta = t.ruta AND k.vigente
WHERE NOT EXISTS (SELECT 1 FROM ruta_guias g WHERE g.ruta = t.ruta)
  AND NOT EXISTS (SELECT 1 FROM ruta_puntos_marcacion p WHERE p.ruta = t.ruta);

INSERT INTO ruta_guias
SELECT r.* FROM jsonb_array_elements(${json(marcar(guias))}::jsonb) x
JOIN _nuevas n ON n.ruta = x->>'ruta'
CROSS JOIN LATERAL jsonb_populate_record(NULL::ruta_guias, replace(x::text, '"@KML@"', n.kml_id::text)::jsonb) r;

INSERT INTO ruta_puntos_marcacion
SELECT r.* FROM jsonb_populate_recordset(NULL::ruta_puntos_marcacion, ${json(puntos)}::jsonb) r
WHERE r.ruta IN (SELECT ruta FROM _nuevas);

CREATE TEMP TABLE _avisos ON COMMIT DROP AS
SELECT * FROM jsonb_populate_recordset(NULL::ruta_avisos, ${json(avisos)}::jsonb);
CREATE TEMP TABLE _anclas ON COMMIT DROP AS
SELECT * FROM jsonb_populate_recordset(NULL::ruta_avisos_anclas, ${json(anclas)}::jsonb) a
WHERE a.ruta IN (SELECT ruta FROM _nuevas);

INSERT INTO ruta_avisos
SELECT * FROM _avisos a WHERE a.id IN (SELECT aviso_id FROM _anclas)
ON CONFLICT DO NOTHING;

-- Un aviso del mapa puede existir ya en producción con otro id.
INSERT INTO ruta_avisos_anclas (id, aviso_id, ruta, avance_m, avance_fin_m, kml_id, por_revisar, created_at)
SELECT c.id, coalesce(p.id, m.id), c.ruta, c.avance_m, c.avance_fin_m, n.kml_id, c.por_revisar, c.created_at
FROM _anclas c
JOIN _nuevas n ON n.ruta = c.ruta
JOIN _avisos a ON a.id = c.aviso_id
LEFT JOIN ruta_avisos p ON p.id = a.id
LEFT JOIN ruta_avisos m ON m.fuente = a.fuente AND m.fuente_ref = a.fuente_ref;

-- El mapa y la red de calles, si los archivos ya están.
INSERT INTO ruta_base
SELECT b.* FROM jsonb_populate_recordset(NULL::ruta_base, ${json(base)}::jsonb) b
WHERE NOT EXISTS (SELECT 1 FROM ruta_base)
  AND (SELECT count(*) FROM storage.objects o WHERE o.bucket_id = 'ruta-paquetes' AND o.name IN (b.mapa_archivo, b.red_archivo)) = 2;

-- Publica las rutas con el mismo trazado, mapa y guía de desarrollo cuyo
-- archivo ya está. Las demás se publican desde Guía de rutas.
INSERT INTO ruta_publicaciones
SELECT p.* FROM jsonb_populate_recordset(NULL::ruta_publicaciones, ${json(publicaciones)}::jsonb) p
WHERE NOT EXISTS (SELECT 1 FROM ruta_publicaciones x WHERE x.ruta = p.ruta)
  AND EXISTS (SELECT 1 FROM ruta_base b WHERE b.vigente AND b.version = p.base_version AND b.red_sha256 IN (${base.map((b) => `'${b.red_sha256}'`).join(", ")}))
  AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'ruta-paquetes' AND o.name = p.archivo)
  AND EXISTS (
    SELECT 1 FROM ruta_guias g
    JOIN jsonb_to_recordset(${json(guias.map((g) => ({ ruta: g.ruta, updated_at: g.updated_at })))}::jsonb) AS v(ruta TEXT, updated_at TIMESTAMPTZ) ON v.ruta = g.ruta AND v.updated_at = g.updated_at
    WHERE g.ruta = p.ruta AND g.kml_id = p.kml_id);

COMMIT;

-- ── Comprobación: cómo quedó cada ruta ──────────────────────────────────────
SELECT g.ruta,
  jsonb_array_length(g.giros) AS giros,
  (SELECT count(*) FROM ruta_puntos_marcacion p WHERE p.ruta = g.ruta) AS puntos,
  (SELECT count(DISTINCT a.aviso_id) FROM ruta_avisos_anclas a WHERE a.ruta = g.ruta) AS avisos,
  coalesce((SELECT 'publicada v' || p.version FROM ruta_publicaciones p WHERE p.ruta = g.ruta AND p.vigente), 'sin publicar') AS estado
FROM ruta_guias g ORDER BY g.ruta;
`;
fs.writeFileSync(path.join(SALIDA, "rutas.sql"), sql);
console.log(`${guias.length} guías, ${puntos.length} puntos, ${avisos.length} avisos, ${anclas.length} anclas, ${publicaciones.length} publicadas; ${archivos.length} archivos; SQL de ${Math.round(sql.length / 1024)} KB`);

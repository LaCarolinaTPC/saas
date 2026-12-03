-- operativo novedades direccion estructurada y ciudad
--
-- Contexto: el «Lugar o vía» de las novedades era texto libre. Operativo pidió
-- (3-dic-2026) que la dirección se escriba como en el generador de direcciones
-- de la DIAN (tipo de vía, número, «#» la vía que cruza, «-» la placa) y que
-- lleve la ciudad. `lugar` sigue guardando el texto legible (lo que se lee y se
-- busca); aquí se agregan la ciudad, la codificación DIAN («CL 74 B 26 C 7») y
-- las partes de la dirección para poder corregirla después campo por campo.
--
-- Requiere 20261130205244 (crea operativo_novedades). Idempotente; las
-- columnas nuevas quedan cubiertas por el GRANT que ya tiene la tabla.

ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS ciudad TEXT;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS direccion_dian TEXT;
ALTER TABLE operativo_novedades ADD COLUMN IF NOT EXISTS direccion JSONB;

COMMENT ON COLUMN operativo_novedades.ciudad IS 'Ciudad del lugar de la novedad (Barranquilla, Soledad…).';
COMMENT ON COLUMN operativo_novedades.direccion_dian IS 'Dirección con la codificación de la DIAN, p. ej. «CL 74 B 26 C 7».';
COMMENT ON COLUMN operativo_novedades.direccion IS 'Partes de la dirección (src/lib/direccion-colombia.ts) para corregirla campo por campo.';

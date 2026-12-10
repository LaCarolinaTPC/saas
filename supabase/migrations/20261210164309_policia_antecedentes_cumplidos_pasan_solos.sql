-- Policía: los antecedentes ya cumplidos pasan solos
--
-- Contexto: el certificado de la Policía de quien tuvo antecedentes y ya los
-- cumplió dice «ACTUALMENTE NO ES REQUERIDO POR AUTORIDAD JUDICIAL ALGUNA»
-- (a quien nunca tuvo le dice «no tiene asuntos pendientes»). Croma lo marca
-- como hallazgo y la frase está en las palabras de revisión, así que iba a
-- Gestión Humana. El 10-dic-2026 GH decidió que esos casos pasen solos. Queda
-- como una regla propia en Selección › Antecedentes › Policía para poder
-- cambiarla; con «Pasa solo», la frase deja de contar como palabra de revisión
-- (las demás palabras siguen contando).
--
-- Sin tabla nueva. Idempotente: si el ajuste ya existe, no lo toca.

INSERT INTO seleccion_ajustes (clave, grupo, nombre, orden, valor, valor_sugerido, unidad, origen, entrega)
VALUES
  ('ant_policia_cumplidos_accion', 'regla',
   '¿Qué pasa si registra antecedentes ya cumplidos («actualmente no es requerido», Policía)?', 300,
   '"tolera"'::jsonb, '"tolera"'::jsonb, 'opcion', 'Decisión de Gestión Humana, 10-dic-2026', 3)
ON CONFLICT (clave) DO NOTHING;

SELECT clave, valor FROM seleccion_ajustes WHERE clave IN ('ant_policia_accion', 'ant_policia_cumplidos_accion');

-- corregir correo de gestion humana en alertas
--
-- Contexto: las migraciones 20261124191635 (alertas de servicios caídos) y
-- 20261124233106 (reporte diario) sembraron «drrhumanos@», con dos erres. La
-- dirección correcta es «drhumanos@» (confirmada el 15-dic-2026). El reporte
-- diario ya se corrigió a mano en producción, pero las alertas de servicios
-- seguían saliendo a la dirección equivocada, y el valor sugerido de los dos
-- ajustes la volvería a poner.
--
-- Idempotente: solo toca los ajustes que todavía la tienen y conserva los demás
-- correos de la lista. No crea tablas (no hace falta GRANT).

UPDATE seleccion_ajustes
SET valor = replace(valor::text, 'drrhumanos@lacarolina.com.co', 'drhumanos@lacarolina.com.co')::jsonb
WHERE clave IN ('alerta_servicios_correos', 'reporte_diario_correos') AND valor::text LIKE '%drrhumanos@lacarolina.com.co%';

UPDATE seleccion_ajustes
SET valor_sugerido = replace(valor_sugerido::text, 'drrhumanos@lacarolina.com.co', 'drhumanos@lacarolina.com.co')::jsonb
WHERE clave IN ('alerta_servicios_correos', 'reporte_diario_correos') AND valor_sugerido::text LIKE '%drrhumanos@lacarolina.com.co%';

SELECT clave, valor, valor_sugerido FROM seleccion_ajustes WHERE clave IN ('alerta_servicios_correos', 'reporte_diario_correos');

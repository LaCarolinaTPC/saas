import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CURSOR_INICIAL,
  POR_DOCUMENTO,
  POR_RANGO,
  cursorValido,
  faltaEnDesarrollo,
  filasDelRango,
  filtroCompleta,
  partesDelRango,
  partesPorDocumento,
  porRevisar,
  problemaDelRango,
  rangoPorDefecto,
  seVacia,
  tipoDeCopia,
} from "./plan";
import { basesDeCopia } from "./servidor";

test("no se copia nada que saque a la gente de desarrollo ni llaves de producción", () => {
  for (const t of [
    "profiles", "roles", "rol_permisos", "usuario_roles", "usuario_permisos", "permisos", "user_types",
    "afiliado_cuentas", "afiliado_portal_config", "pantalla_dispositivos", "pantalla_vinculaciones", "api_keys", "oauth_tokens", "wa_canal", "wa_agente",
    "webhook_configs", "tlm_usuarios", "biometrico_marcaciones_respaldo_20261020", "dev_copia_estado",
  ]) assert.equal(tipoDeCopia(t), null, t);
  assert.match(filtroCompleta("app_settings"), /api_key/);
  assert.match(filtroCompleta("app_settings"), /permisos/);
  assert.match(filtroCompleta("seleccion_ajustes"), /whatsapp_prueba_desarrollo/);
});

test("las de operación van por rango y siempre se vacían; las demás, solo si se pide", () => {
  for (const t of [...Object.keys(POR_RANGO), ...Object.keys(POR_DOCUMENTO)]) {
    assert.equal(tipoDeCopia(t), "rango", t);
    assert.ok(seVacia(t, false, true), t);
  }
  assert.equal(tipoDeCopia("procesos_contratacion"), "completa");
  assert.equal(seVacia("procesos_contratacion", false, true), false);
  assert.equal(seVacia("procesos_contratacion", true, true), true);
  // Sin llave, volver a cargarla la duplicaría.
  assert.equal(seVacia("sin_llave", false, false), true);
  // Con ajustes propios de desarrollo: nunca, aunque se pida.
  assert.equal(seVacia("app_settings", true, true), false);
  assert.equal(seVacia("seleccion_ajustes", true, true), false);
});

test("tabla nueva: se avisa si parece traer llaves o pesa mucho, y no si ya está clasificada", () => {
  assert.equal(porRevisar("nueva_conexion", ["id", "refresh_token"], 3)?.tipo, "llaves");
  assert.equal(porRevisar("portal_sesiones", ["id"], 3)?.tipo, "llaves");
  assert.equal(porRevisar("gema_nueva", ["id", "fecha"], 100_000)?.tipo, "pesada");
  assert.equal(porRevisar("gema_nueva", ["id", "fecha"], 99_999), null);
  assert.equal(porRevisar("gema_nueva", ["id"], null), null);
  // Consumo de IA y referencias: no son llaves.
  assert.equal(porRevisar("seleccion_consumos", ["tokens_entrada", "tokens_salida", "api_key_id"], 10), null);
  // Ya clasificadas.
  assert.equal(porRevisar("procesos_contratacion", ["correo_token_hash"], 5000), null);
  assert.equal(porRevisar("puntos_virtuales", ["id"], 9_000_000), null);
  assert.equal(porRevisar("api_keys", ["key_hash"], 5), null);
});

test("lo que le falta a desarrollo: tablas y columnas, sin las de la otra aplicación", () => {
  const r = faltaEnDesarrollo(
    { a: ["id", "nueva"], b: ["id"], c: ["id"], tlm_x: ["id"] },
    { a: ["id", "solo_dev"], c: ["id"], d: ["id"] }
  );
  assert.deepEqual(r, { tablas: ["b"], columnas: [{ tabla: "a", columnas: ["nueva"] }] });
});

test("rango por defecto: el último mes, también a fin de mes", () => {
  assert.deepEqual(rangoPorDefecto("2026-12-15"), { desde: "2026-11-15", hasta: "2026-12-15" });
  assert.equal(rangoPorDefecto("2026-03-31").desde, "2026-02-28");
  assert.equal(rangoPorDefecto("2026-01-31").desde, "2025-12-31");
});

test("rango: se rechaza lo vacío, lo invertido y lo que llenaría la base", () => {
  assert.equal(problemaDelRango({ desde: "2026-11-15", hasta: "2026-12-15" }), null);
  assert.ok(problemaDelRango({ desde: "", hasta: "2026-12-15" }));
  assert.ok(problemaDelRango({ desde: "2026-02-31", hasta: "2026-03-02" }));
  assert.ok(problemaDelRango({ desde: "2026-12-16", hasta: "2026-12-15" }));
  assert.match(problemaDelRango({ desde: "2025-12-15", hasta: "2026-12-15" })!, /máximo/);
});

test("partes del rango: sin huecos ni repetidos, y abiertas al futuro si llegan a hoy", () => {
  const r = { desde: "2026-11-29", hasta: "2026-12-01" };
  assert.deepEqual(partesDelRango("pv_deltas", r, "2026-12-15"), [
    "fecha=gte.2026-11-29&fecha=lt.2026-11-30",
    "fecha=gte.2026-11-30&fecha=lt.2026-12-01",
    "fecha=gte.2026-12-01&fecha=lt.2026-12-02",
  ]);
  assert.deepEqual(partesDelRango("programacion", r, "2026-12-15"), ["fecha=gte.2026-11-29&fecha=lt.2026-12-02"]);
  assert.deepEqual(partesDelRango("programacion", r, "2026-12-01"), ["fecha=gte.2026-11-29"]);
  assert.equal(partesDelRango("pv_deltas", r, "2026-12-01").at(-1), "fecha=gte.2026-12-01");
  assert.deepEqual(partesDelRango("api_request_logs", r, "2026-12-01"), ["created_at=gte.2026-11-29T00:00:00-05:00"]);
});

test("detalle de MGX: por empresa, sin repetir documentos y de a 50", () => {
  const cab = Array.from({ length: 51 }, (_, i) => ({ empresa: "emp0", llave_doc: `2026|11|05|D-${i}` }));
  const partes = partesPorDocumento([...cab, cab[0], { empresa: "emp1", llave_doc: "a" }, { empresa: "emp1", llave_doc: null }]);
  assert.equal(partes.length, 3);
  assert.ok(partes[0].startsWith("empresa=eq.emp0&llave_doc=in.("));
  assert.equal(decodeURIComponent(partes[2]), 'empresa=eq.emp1&llave_doc=in.("a")');
  assert.deepEqual(partesPorDocumento([]), []);
});

test("cursor y Content-Range", () => {
  assert.ok(cursorValido(CURSOR_INICIAL));
  assert.ok(!cursorValido({ ...CURSOR_INICIAL, pagina: -1 }));
  assert.ok(!cursorValido({ parte: "0" }));
  assert.equal(filasDelRango("0-999/*"), 1000);
  assert.equal(filasDelRango("5000-5000/*"), 1);
  assert.equal(filasDelRango("*/*"), 0);
  assert.equal(filasDelRango(null), 0);
});

test("candados: solo en desarrollo y con dos bases distintas", () => {
  const env = {
    GESTIVO_ENTORNO: "desarrollo",
    NEXT_PUBLIC_SUPABASE_URL: "https://dev.ejemplo",
    SUPABASE_SERVICE_ROLE_KEY: "d",
    PROD_SUPABASE_URL: "https://prod.ejemplo/",
    PROD_SUPABASE_SERVICE_ROLE_KEY: "p",
  };
  assert.ok(basesDeCopia(env).ok);
  assert.ok(!basesDeCopia({ ...env, GESTIVO_ENTORNO: "produccion" }).ok);
  assert.ok(!basesDeCopia({ ...env, GESTIVO_ENTORNO: undefined }).ok);
  assert.ok(!basesDeCopia({ ...env, PROD_SUPABASE_URL: "https://DEV.ejemplo/" }).ok);
  assert.ok(!basesDeCopia({ ...env, PROD_SUPABASE_SERVICE_ROLE_KEY: "" }).ok);
});

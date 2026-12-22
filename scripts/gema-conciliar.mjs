/**
 * Conciliación GEMA ↔ Gestivo, fila por fila y campo por campo. SOLO LECTURA.
 *
 * Compara lo que GEMA entrega hoy por sus procedimientos con lo que Gestivo
 * tiene guardado, en las tres tablas que la sincronización copia por rango:
 *   cierres_diarios    ← pa_ext_get_IngresoConductorByFecha
 *   ingreso_tercero    ← pa_ext_get_IngresoTerceroByFecha
 *   viajes_recaudados  ← pa_ext_get_ViajesRecaudadosByFecha
 * GEMA se transforma con las MISMAS reglas que src/lib/gema/sync.ts (llaves,
 * suma de cierres del mismo conductor/día/ruta, normalización de cédulas y
 * códigos), así que una diferencia es algo que la sincronización actual
 * corregiría si volviera a leer ese día.
 *
 * Por qué existe: el 22-dic-2026 el equipo de BI encontró filas que GEMA había
 * rehecho o anulado y que Gestivo conservaba (ver docs/modulos/gema.md,
 * «Espejo»). La sincronización solo relee 45 días; esto revisa todo el resto.
 *
 * Es autónomo (no importa nada del repositorio) para correrlo donde haya
 * acceso a GEMA, p. ej. el servidor de Coolify:
 *
 *   docker run --rm -v "$PWD":/w -w /w \
 *     -e GEMA_DB_HOST -e GEMA_DB_NAME -e GEMA_DB_USER -e GEMA_DB_PASSWORD -e GESTIVO_API_KEY \
 *     node:22 sh -c "npm i --silent --no-save mysql2 && node gema-conciliar.mjs 2025-01-01 2026-12-19"
 *
 * Lee Gestivo por la Data API (x-api-key). Escribe el detalle en
 * diferencias.tsv y un resumen en la consola.
 */
import { writeFileSync } from "node:fs";
import mysql from "mysql2/promise";

const API = process.env.GESTIVO_API_URL ?? "https://saas-six-vert.vercel.app/api/external/v1";
const KEY = process.env.GESTIVO_API_KEY;
const hoy = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10); // Bogotá
const restar = (f, d) => new Date(Date.parse(f + "T00:00:00Z") - d * 86400_000).toISOString().slice(0, 10);
const DESDE = process.argv[2] ?? "2025-01-01";
// Los dos últimos días GEMA todavía los está liquidando: se dejan por fuera.
const HASTA = process.argv[3] ?? restar(hoy, 2);
if (!KEY) throw new Error("Falta GESTIVO_API_KEY (llave de la Data API).");

// ── Mismas reglas de src/lib/gema/map.ts ────────────────────────────────────
const toStr = (v) => (v == null ? null : String(v).trim() || null);
const toNum = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/[^\d.-]/g, "")); return Number.isFinite(n) ? n : null; };
const toBool = (v) => v === 1 || v === "1" || v === true;
const toCedula = (v) => { if (v == null) return null; const d = String(v).replace(/\D/g, "").replace(/^0+/, ""); return d === "" || d === "0" ? null : d; };
const toDate = (v) => { const s = toStr(v); if (!s) return null; const d = s.slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null; };
const normalizeCodigo = (v) => { const s = toStr(v); return s ? s.replace(/^0+/, "") || s : null; };
const suma = (a, b) => (a == null && b == null ? null : Number(a ?? 0) + Number(b ?? 0));

// ── GEMA ────────────────────────────────────────────────────────────────────
const gema = await mysql.createConnection({
  host: process.env.GEMA_DB_HOST, port: Number(process.env.GEMA_DB_PORT ?? 3306),
  user: process.env.GEMA_DB_USER, password: process.env.GEMA_DB_PASSWORD,
  database: process.env.GEMA_DB_NAME || "gema_cr", connectTimeout: 30_000, dateStrings: true, timezone: "Z",
});
async function proc(nombre, ini, fin) {
  const [r] = await gema.query(`CALL \`${nombre}\`(?, ?)`, [ini, fin]);
  return Array.isArray(r[0]) ? r[0] : [];
}

/** Igual que syncCierres: suma las filas del mismo conductor, día y ruta. */
function cierresGema(raw) {
  const m = new Map();
  for (const r of raw) {
    const cod = normalizeCodigo(r.codigoConductor), fecha = toDate(r.fecha);
    if (!cod || !fecha) continue;
    const ruta = toStr(r.ruta) ?? "", k = `${cod}|${fecha}|${ruta}`, veh = toStr(r.codigoVehiculo);
    const p = m.get(k);
    if (p) {
      for (const [c, g] of [["viajes", "viajes"], ["timbradas", "timbradas"], ["bruto", "bruto"], ["salario_bruto_dia", "salarioBrutoDia"],
        ["salario_neto_dia", "salarioNetoDia"], ["ahorro", "ahorro"], ["ahorro_obli", "ahorroObli"], ["anticipo", "anticipo"]]) p[c] = suma(p[c], toNum(r[g]));
      if (veh) p._veh.add(veh);
      continue;
    }
    m.set(k, {
      cedula_conductor: toCedula(r.cedulaConductor), tipo_cierre: toStr(r.tipoCierre), grupo_liquidacion: toStr(r.grupoLiquidacion),
      viajes: toNum(r.viajes), timbradas: toNum(r.timbradas), bruto: toNum(r.bruto), salario_bruto_dia: toNum(r.salarioBrutoDia),
      salario_neto_dia: toNum(r.salarioNetoDia), ahorro: toNum(r.ahorro), ahorro_obli: toNum(r.ahorroObli), anticipo: toNum(r.anticipo),
      _veh: new Set(veh ? [veh] : []), _nombre: toStr(r.conductor),
    });
  }
  for (const v of m.values()) { v.vehiculo = [...v._veh].sort().join(","); delete v._veh; }
  return m;
}

const CAMPOS_INGRESO = [
  ["tipo_cierre", "tipoCierre", "t"], ["codigo_conductor", "codigoConductor", "c"], ["cedula_propietario", "cedulaPropietario", "d"],
  ["pasaje", "pasaje"], ["viajes", "viajes"], ["timbradas", "timbradas"], ["timbradas_cu", "timbradasCU"], ["descuento", "descuento"],
  ["fet", "fet"], ["bruto", "bruto"], ["total_cartulina", "totalCartulina"], ["cartu_admon", "cartuAdmon"], ["cartu_estudio", "cartuEstudio"],
  ["cartu_fondo", "cartuFondo"], ["cartu_poliza", "cartuPoliza"], ["cartu_presta", "cartuPresta"], ["salario", "salario"],
  ["anticipo", "anticipo"], ["factura", "factura"], ["incentivo_c", "incentivoC"], ["valor_descuentos", "valorDescuentos"],
  ["combustible", "combustible"], ["sitra", "sitra"], ["rtica", "rtica"], ["admon", "admon"], ["liquido", "liquido"],
];
/** Igual que syncIngresoTercero: llave de 5 columnas, gana la última fila. */
function ingresoGema(raw) {
  const m = new Map();
  for (const r of raw) {
    const fecha = toDate(r.fecha);
    if (!fecha) continue;
    const k = [fecha, toStr(r.codigoVehiculo) ?? "", toCedula(r.cedulaConductor) ?? "", toStr(r.ruta) ?? "", toStr(r.grupoLiquidacion) ?? ""].join("|");
    const fila = { _nombre: toStr(r.conductor) };
    for (const [c, g, tipo] of CAMPOS_INGRESO) fila[c] = tipo === "t" ? toStr(r[g]) : tipo === "c" ? normalizeCodigo(r[g]) : tipo === "d" ? toCedula(r[g]) : toNum(r[g]);
    m.set(k, fila);
  }
  return m;
}

/** Igual que syncViajesRecaudados: llave numero. */
function recaudosGema(raw) {
  const m = new Map();
  for (const r of raw) {
    const numero = toNum(r.Numero), fecha = toDate(r.FechaViaje);
    if (numero == null || !fecha) continue;
    m.set(String(numero), {
      fecha_viaje: fecha, codigo_vehiculo: toStr(r.Codigo), cedula_conductor: toCedula(r.ConductorCed), viaje: toStr(r.Viaje),
      timbradas: toNum(r.Timbradas), bruto: toNum(r.Bruto), anticipo: toNum(r.Anticipo), ahorro: toNum(r.Ahorro), neto: toNum(r.Neto),
      estado: toStr(r.Estado), novedad: toStr(r.Novedad), ruta_reprogramada: toStr(r.RutaReprogramada),
      is_viaje_contable: toBool(r.isViajeContable), _nombre: toStr(r.Conductor),
    });
  }
  return m;
}

// ── Gestivo (Data API) ──────────────────────────────────────────────────────
async function gestivo(resource, select, columnaFecha, ini, fin) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    let data;
    for (let intento = 0; ; intento++) {
      const r = await fetch(`${API}/query`, {
        method: "POST", headers: { "x-api-key": KEY, "content-type": "application/json" },
        body: JSON.stringify({ resource, select, limit: 1000, offset, order: { column: "id", ascending: true },
          filters: [{ column: columnaFecha, op: "gte", value: ini }, { column: columnaFecha, op: "lte", value: fin }] }),
      });
      if (r.ok) { data = (await r.json()).data; break; }
      if (intento === 4) throw new Error(`Data API ${resource}: ${r.status} ${await r.text()}`);
      await new Promise((res) => setTimeout(res, 2000 * (intento + 1)));
    }
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

// ── Comparación ─────────────────────────────────────────────────────────────
// Texto: se comparan tal cual (sin espacios a los lados). Booleanos: como tales.
// Lo demás es número: nulo y 0 cuentan igual (como en cambios-cierres.ts);
// cantidades con tolerancia 0,01 (hay medios viajes) y plata con tolerancia 1.
const TEXTOS = new Set(["cedula_conductor", "tipo_cierre", "grupo_liquidacion", "vehiculo", "codigo_conductor", "cedula_propietario",
  "fecha_viaje", "codigo_vehiculo", "viaje", "estado", "novedad", "ruta_reprogramada"]);
const BOOLEANOS = new Set(["is_viaje_contable"]);
const PEQUENOS = new Set(["viajes", "timbradas", "timbradas_cu", "pasaje"]);
function iguales(campo, a, b) {
  if (BOOLEANOS.has(campo)) return Boolean(a) === Boolean(b);
  if (TEXTOS.has(campo)) return (toStr(a) ?? "") === (toStr(b) ?? "");
  return Math.abs(Number(a ?? 0) - Number(b ?? 0)) < (PEQUENOS.has(campo) ? 0.01 : 1);
}

const detalle = [["tabla", "tipo", "fecha", "llave", "conductor", "campo", "gema", "gestivo"].join("\t")];
const resumen = {};
function anotar(tabla, tipo, fecha, llave, nombre, campo = "", g = "", s = "") {
  const t = (resumen[tabla] ??= { filas_gema: 0, filas_gestivo: 0, falta_en_gestivo: 0, sobra_en_gestivo: 0, filas_distintas: 0, por_campo: {}, por_mes: {} });
  if (tipo !== "campo") t[tipo]++;
  else t.por_campo[campo] = (t.por_campo[campo] ?? 0) + 1;
  const mes = fecha.slice(0, 7);
  t.por_mes[mes] = (t.por_mes[mes] ?? 0) + (tipo === "campo" ? 0 : 1);
  detalle.push([tabla, tipo, fecha, llave, nombre ?? "", campo, g ?? "", s ?? ""].join("\t"));
}

function comparar(tabla, mapaGema, filasGestivo, llaveGestivo, campos, fechaDe) {
  const t = (resumen[tabla] ??= { filas_gema: 0, filas_gestivo: 0, falta_en_gestivo: 0, sobra_en_gestivo: 0, filas_distintas: 0, por_campo: {}, por_mes: {} });
  t.filas_gema += mapaGema.size;
  t.filas_gestivo += filasGestivo.length;
  const vistos = new Set();
  for (const s of filasGestivo) {
    const k = llaveGestivo(s);
    vistos.add(k);
    const g = mapaGema.get(k);
    if (!g) { anotar(tabla, "sobra_en_gestivo", fechaDe(s, k), k, s.conductor_nombre, "origen", "", s.origen ?? s.source_file ?? ""); continue; }
    let distinta = false;
    for (const c of campos) {
      const gv = c === "vehiculo" ? g.vehiculo : g[c];
      const sv = c === "vehiculo" ? String(s.vehiculo ?? "").split(",").map((x) => x.trim()).filter(Boolean).sort().join(",") : s[c];
      if (!iguales(c, gv, sv)) { distinta = true; anotar(tabla, "campo", fechaDe(s, k), k, s.conductor_nombre, c, gv, sv); }
    }
    if (distinta) { t.filas_distintas++; t.por_mes[fechaDe(s, k).slice(0, 7)] = (t.por_mes[fechaDe(s, k).slice(0, 7)] ?? 0) + 1; }
  }
  for (const [k, g] of mapaGema) if (!vistos.has(k)) anotar(tabla, "falta_en_gestivo", g.fecha_viaje ?? k.split("|").find((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)), k, g._nombre);
}

const llaveCierre = (s) => `${normalizeCodigo(s.cod_conductor)}|${s.fecha}|${s.ruta ?? ""}`;
const llaveIngreso = (s) => [s.fecha, s.codigo_vehiculo ?? "", s.cedula_conductor ?? "", s.ruta ?? "", s.grupo_liquidacion ?? ""].join("|");
const CAMPOS_CIERRE = ["cedula_conductor", "tipo_cierre", "grupo_liquidacion", "vehiculo", "viajes", "timbradas", "bruto", "salario_bruto_dia", "salario_neto_dia", "ahorro", "ahorro_obli", "anticipo"];
const CAMPOS_RECAUDO = ["fecha_viaje", "codigo_vehiculo", "cedula_conductor", "viaje", "timbradas", "bruto", "anticipo", "ahorro", "neto", "estado", "novedad", "ruta_reprogramada", "is_viaje_contable"];

// ── Mes a mes ───────────────────────────────────────────────────────────────
console.log(`Conciliación GEMA ↔ Gestivo de ${DESDE} a ${HASTA}`);
for (let d = DESDE; d <= HASTA; ) {
  const sig = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 1)).toISOString().slice(0, 10);
  const fin = restar(sig, 1) < HASTA ? restar(sig, 1) : HASTA;
  const t0 = Date.now();

  const [gc, gi, gr] = [await proc("pa_ext_get_IngresoConductorByFecha", d, fin), await proc("pa_ext_get_IngresoTerceroByFecha", d, fin), await proc("pa_ext_get_ViajesRecaudadosByFecha", d, fin)];
  const [sc, si, sr] = await Promise.all([
    gestivo("cierres_diarios", ["id", "cod_conductor", "fecha", "ruta", "conductor_nombre", "origen", ...CAMPOS_CIERRE].join(","), "fecha", d, fin),
    gestivo("ingreso_tercero", ["id", "fecha", "codigo_vehiculo", "cedula_conductor", "ruta", "grupo_liquidacion", "conductor_nombre", "source_file", ...CAMPOS_INGRESO.map((c) => c[0])].join(","), "fecha", d, fin),
    gestivo("viajes_recaudados", ["id", "numero", "conductor_nombre", "source_file", ...CAMPOS_RECAUDO].join(","), "fecha_viaje", d, fin),
  ]);

  comparar("cierres_diarios", cierresGema(gc), sc, llaveCierre, CAMPOS_CIERRE, (s) => s.fecha);
  comparar("ingreso_tercero", ingresoGema(gi), si, llaveIngreso, CAMPOS_INGRESO.map((c) => c[0]), (s) => s.fecha);
  comparar("viajes_recaudados", recaudosGema(gr), sr, (s) => String(s.numero), CAMPOS_RECAUDO, (s) => s.fecha_viaje);

  console.log(`  ${d.slice(0, 7)}: GEMA ${gc.length}/${gi.length}/${gr.length} · Gestivo ${sc.length}/${si.length}/${sr.length} · ${Math.round((Date.now() - t0) / 1000)} s`);
  d = sig;
}
await gema.end();

writeFileSync("diferencias.tsv", detalle.join("\n") + "\n");
console.log("\n══ RESUMEN ══");
for (const [tabla, t] of Object.entries(resumen)) {
  console.log(`\n${tabla}: GEMA ${t.filas_gema} filas · Gestivo ${t.filas_gestivo}`);
  console.log(`  faltan en Gestivo: ${t.falta_en_gestivo} · sobran en Gestivo: ${t.sobra_en_gestivo} · con algún campo distinto: ${t.filas_distintas}`);
  if (Object.keys(t.por_campo).length) console.log(`  campos distintos: ${JSON.stringify(t.por_campo)}`);
  const meses = Object.entries(t.por_mes).filter(([, n]) => n > 0);
  if (meses.length) console.log(`  filas con diferencia por mes: ${meses.map(([m, n]) => `${m}=${n}`).join(" ")}`);
}
console.log(`\nDetalle: diferencias.tsv (${detalle.length - 1} líneas). Primeras 40:`);
for (const l of detalle.slice(1, 41)) console.log("  " + l);

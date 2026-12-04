import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORIAS_NOVEDAD, agruparPorDia, conteoPorCategoria, etiquetaCategoria, horaAhoraBogota, horaInicio, horaLegible,
  rutasDistintas, separarRutas, validarDetalle, validarNovedad, type Novedad,
} from "./novedades-reglas";

test("las nueve novedades principales, en el orden pedido", () => {
  assert.deepEqual(CATEGORIAS_NOVEDAD.map((c) => c.etiqueta), [
    "Cierre de vías",
    "Congestión vehicular",
    "Condiciones climáticas adversas",
    "Emergencias naturales",
    "Eventos especiales",
    "Restricciones de movilidad",
    "Disponibilidad de flota",
    "Disponibilidad de personal",
    "Fallas tecnológicas y operativas",
  ]);
  assert.equal(etiquetaCategoria("clima"), "Condiciones climáticas adversas");
});

test("validar novedad: fecha, novedad principal de la lista y textos limpios", () => {
  const hoy = "2026-11-30";
  const ok = validarNovedad({ fecha: "2026-11-30", categoria: "cierre_vias", lugar: "  Calle 30   con Cra 8 ", rutas: "R1" }, hoy);
  assert.deepEqual(ok, { ok: true, valor: { fecha: "2026-11-30", categoria: "cierre_vias", lugar: "Calle 30 con Cra 8", rutas: "R1", ciudad: null, direccion_dian: null, direccion: null } });
  assert.equal(validarNovedad({ fecha: "2026-12-01", categoria: "clima", lugar: "x", rutas: "R1" }, hoy).ok, false);
  assert.equal(validarNovedad({ fecha: "30/11/2026", categoria: "clima", lugar: "x", rutas: "R1" }, hoy).ok, false);
  assert.equal(validarNovedad({ fecha: "2026-11-29", categoria: "otra", lugar: "x", rutas: "R1" }, hoy).ok, false);
  assert.equal(validarNovedad({ fecha: "2026-11-29", categoria: "clima", lugar: "x".repeat(201), rutas: "R1" }, hoy).ok, false);
});

test("rutas de GEMA: lista limpia, en orden natural y sin repetidas", () => {
  assert.deepEqual(rutasDistintas(["D - 7 ECOLOGICA - CALLE 17", "A - 16 MIRAMAR ", null, "", "a - 16  miramar", "D - 6 ECOLOGICA - CALLE 30"]), [
    "A - 16 MIRAMAR",
    "D - 6 ECOLOGICA - CALLE 30",
    "D - 7 ECOLOGICA - CALLE 17",
  ]);
  assert.deepEqual(separarRutas(" A - 16 MIRAMAR ,, D - 6 ECOLOGICA - CALLE 30, a - 16 miramar"), ["A - 16 MIRAMAR", "D - 6 ECOLOGICA - CALLE 30"]);
  assert.deepEqual(separarRutas(null), []);
});

test("validar novedad con las rutas de GEMA: solo las de la lista, con su nombre de GEMA", () => {
  const hoy = "2026-12-03";
  const gema = ["A - 16 MIRAMAR", "A -- 16 MIRAMAR", "D - 6 ECOLOGICA - CALLE 30", "D - 7 ECOLOGICA - CALLE 17"];
  const base = { fecha: hoy, categoria: "congestion", lugar: "Calle 30" };
  const ok = validarNovedad({ ...base, rutas: "d - 7 ecologica -  calle 17, A -- 16 MIRAMAR" }, hoy, gema);
  assert.deepEqual(ok.ok && ok.valor.rutas, "D - 7 ECOLOGICA - CALLE 17, A -- 16 MIRAMAR");
  const mala = validarNovedad({ ...base, rutas: "R12, A - 16 MIRAMAR" }, hoy, gema);
  assert.equal(mala.ok, false);
  assert.match(!mala.ok ? mala.error : "", /«R12» no está en GEMA/);
  // Las rutas son obligatorias (4-dic-2026)…
  assert.match((r => (!r.ok ? r.error : ""))(validarNovedad({ ...base, rutas: "" }, hoy, gema)), /al menos una ruta/);
  // …salvo que GEMA no responda: entonces se guarda sin rutas; con rutas y sin la lista, no se puede validar.
  assert.deepEqual(validarNovedad({ ...base, rutas: "" }, hoy, []), { ok: true, valor: { ...base, rutas: null, ciudad: null, direccion_dian: null, direccion: null } });
  assert.equal(validarNovedad({ ...base, rutas: "A - 16 MIRAMAR" }, hoy, []).ok, false);
  // Sin la lista (como antes) no se valida contra GEMA.
  assert.equal(validarNovedad({ ...base, rutas: "R12" }, hoy).ok, true);
});

test("validar novedad con dirección DIAN: arma el lugar, la ciudad y la codificación", () => {
  const hoy = "2026-12-03";
  const r = validarNovedad({
    fecha: hoy, categoria: "cierre_vias", lugar: "se ignora", rutas: "R1",
    direccion: { via: "CL", principal: { numero: "30", letra: "", bis: false, cuadrante: "" }, cruce: { numero: "8", letra: "", bis: false, cuadrante: "" }, placa: "", referencia: "sentido norte", ciudad: "soledad" },
  }, hoy);
  assert.ok(r.ok);
  assert.equal(r.ok && r.valor.lugar, "Calle 30 # 8 · sentido norte");
  assert.equal(r.ok && r.valor.ciudad, "Soledad");
  assert.equal(r.ok && r.valor.direccion_dian, "CL 30 8");
  // La dirección es obligatoria (4-dic-2026): vacía no se guarda; sola la referencia, sí.
  const vacia = validarNovedad({ fecha: hoy, categoria: "clima", rutas: "R1", direccion: null }, hoy);
  assert.match(!vacia.ok ? vacia.error : "", /Escriba el lugar/);
  assert.equal(validarNovedad({ fecha: hoy, categoria: "clima", rutas: "R1", direccion: { referencia: "Vía al Mar", ciudad: "Barranquilla" } }, hoy).ok, true);
  assert.equal(validarNovedad({ fecha: hoy, categoria: "clima", rutas: "R1", direccion: { via: "KR", ciudad: "Barranquilla" } }, hoy).ok, false);
  // Sin ciudad tampoco.
  assert.match((r => (!r.ok ? r.error : ""))(validarNovedad({ fecha: hoy, categoria: "clima", rutas: "R1", direccion: { referencia: "Vía al Mar", ciudad: "" } }, hoy)), /ciudad/);
});

test("validar detalle: la hora es obligatoria y el texto no puede ir vacío", () => {
  assert.deepEqual(validarDetalle({ hora: "06:40", detalle: " Se cierra la vía " }), { ok: true, valor: { hora: "06:40", detalle: "Se cierra la vía" } });
  assert.deepEqual(validarDetalle({ hora: "06:40:00", detalle: "x" }), { ok: true, valor: { hora: "06:40", detalle: "x" } });
  assert.equal(validarDetalle({ hora: "", detalle: "x" }).ok, false);
  assert.equal(validarDetalle({ hora: "25:00", detalle: "x" }).ok, false);
  assert.equal(validarDetalle({ hora: "6:40", detalle: "x" }).ok, false);
  assert.equal(validarDetalle({ hora: "06:40", detalle: "   " }).ok, false);
  assert.equal(validarDetalle({ hora: "06:40", detalle: "x".repeat(1001) }).ok, false);
});

test("horas: legibles en 12 horas y la de ahora en Bogotá", () => {
  assert.equal(horaLegible("06:40"), "6:40 a. m.");
  assert.equal(horaLegible("00:05:00"), "12:05 a. m.");
  assert.equal(horaLegible("12:00"), "12:00 p. m.");
  assert.equal(horaLegible("18:15"), "6:15 p. m.");
  // 30-nov-2026 15:07 UTC = 10:07 a. m. en Bogotá.
  assert.equal(horaAhoraBogota(new Date("2026-11-30T15:07:00Z")), "10:07");
  assert.equal(horaAhoraBogota(new Date("2026-12-01T04:30:00Z")), "23:30");
});

const nov = (id: string, fecha: string, categoria: string, horas: string[], creadoAt = "2026-11-30T10:00:00Z"): Novedad => ({
  id, fecha, categoria, lugar: null, rutas: null, ciudad: null, direccionDian: null, direccion: null, autor: null, creadoAt,
  detalles: horas.map((hora, i) => ({ id: `${id}-${i}`, hora, detalle: `d${i}`, autor: null, creadoAt })),
});

test("agrupar por día: el más reciente primero; en el día, por la hora del primer detalle", () => {
  const dias = agruparPorDia([
    nov("a", "2026-11-29", "clima", ["14:00"]),
    nov("b", "2026-11-30", "flota", ["09:10", "05:50"]),
    nov("c", "2026-11-30", "cierre_vias", ["06:40", "08:15"]),
  ]);
  assert.deepEqual(dias.map((d) => d.fecha), ["2026-11-30", "2026-11-29"]);
  assert.deepEqual(dias[0].novedades.map((n) => n.id), ["b", "c"]);
  // Los detalles salen en orden de hora.
  assert.deepEqual(dias[0].novedades[0].detalles.map((d) => d.hora), ["05:50", "09:10"]);
  assert.equal(horaInicio(dias[0].novedades[1]), "06:40");
});

test("conteo por categoría: las nueve, con las que no tienen novedades en 0", () => {
  const c = conteoPorCategoria([{ categoria: "clima" }, { categoria: "clima" }, { categoria: "fallas" }]);
  assert.equal(c.length, 9);
  assert.equal(c.find((x) => x.clave === "clima")?.total, 2);
  assert.equal(c.find((x) => x.clave === "fallas")?.total, 1);
  assert.equal(c.find((x) => x.clave === "personal")?.total, 0);
});

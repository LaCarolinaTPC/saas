import { test } from "node:test";
import assert from "node:assert/strict";
import { consultaGoogle, enlaceMapa, faltaDireccionGoogle, leerDireccionGoogle, leerRespuestaGoogle } from "./novedades-direccion";
import { direccionVacia } from "@/lib/direccion-colombia";

const tramo = (numero: string, letra = "", bis = false, cuadrante = "") => ({ numero, letra, bis, cuadrante });

test("la consulta lleva la nomenclatura con la letra pegada, la ciudad y el departamento", () => {
  const d = { ...direccionVacia("Soledad"), via: "CL", principal: tramo("74", "B", true, "SUR"), cruce: tramo("26", "C"), placa: "7 A", referencia: "sentido norte" };
  assert.equal(consultaGoogle({ direccion: d }), "Calle 74B Bis Sur #26C-7A, Soledad, Atlántico, Colombia");
  assert.equal(consultaGoogle({ direccion: { ...d, cruce: tramo(""), placa: "" } }), "Calle 74B Bis Sur, Soledad, Atlántico, Colombia");
});

test("sin nomenclatura se busca la referencia o el lugar escrito a mano; otra ciudad va sin departamento", () => {
  assert.equal(consultaGoogle({ direccion: { ...direccionVacia("Barranquilla"), referencia: "Estadio Metropolitano" } }), "Estadio Metropolitano, Barranquilla, Atlántico, Colombia");
  assert.equal(consultaGoogle({ lugar: "Vía al mar km 5", ciudad: "Cartagena" }), "Vía al mar km 5, Cartagena, Colombia");
  assert.equal(consultaGoogle({ lugar: " ", ciudad: "Barranquilla" }), "");
});

const comp = (componentType: string, text: string, confirmationLevel = "CONFIRMED", extra: Record<string, unknown> = {}) => ({ componentName: { text }, componentType, confirmationLevel, ...extra });
const zona = (ciudad = "Barranquilla") => [comp("locality", ciudad), comp("administrative_area_level_1", "Atlántico"), comp("country", "Colombia"), comp("postal_code", "080020", "CONFIRMED", { inferred: true })];
/** Respuestas con la forma real de la Address Validation API (probadas el 17-dic-2026). */
const respuesta = (componentes: unknown[], formattedAddress = "Calle 72 #46-31, Barranquilla, Atlántico, 080020, Colombia", extra: Record<string, unknown> = {}) => ({
  result: { address: { formattedAddress, addressComponents: componentes, ...extra }, geocode: { location: { latitude: 10.99477, longitude: -74.805489 }, placeId: "ChIJabc" } },
});

test("vía y número confirmados: confirmada, con el punto y el identificador", () => {
  const r = leerRespuestaGoogle(respuesta([comp("route", "Calle 72"), comp("street_number", "46-31"), ...zona()]), "barranquilla");
  assert.deepEqual(r, { estado: "confirmada", formateada: "Calle 72 #46-31, Barranquilla, Atlántico, 080020, Colombia", lat: 10.99477, lng: -74.805489, placeId: "ChIJabc", nota: null });
});

test("solo la vía, o un sitio conocido (aunque Google deduzca la calle), también se confirman", () => {
  assert.equal(leerRespuestaGoogle(respuesta([comp("route", "Calle 30"), ...zona("Soledad")]), "Soledad").estado, "confirmada");
  const estadio = [comp("point_of_interest", "Estadio Metropolitano"), ...zona(), comp("route", "Calle 46", "CONFIRMED", { inferred: true })];
  assert.equal(leerRespuestaGoogle(respuesta(estadio), "Barranquilla").estado, "confirmada");
});

test("la vía existe pero el número no se confirma: aproximada, diciendo cuál", () => {
  const r = leerRespuestaGoogle(respuesta([comp("route", "Calle 72"), comp("street_number", "46-31", "UNCONFIRMED_BUT_PLAUSIBLE"), ...zona("Soledad")]), "Soledad");
  assert.equal(r.estado, "aproximada");
  assert.equal(r.nota, "Google conoce «Calle 72», pero no confirma «46-31».");
  assert.equal(r.lat, 10.99477);
});

test("otro municipio, corregida o con palabras que no entendió: aproximada", () => {
  const base = [comp("route", "Calle 72"), comp("street_number", "46-31")];
  assert.match(leerRespuestaGoogle(respuesta([...base, ...zona("Soledad")]), "Barranquilla").nota ?? "", /Soledad, no en Barranquilla/);
  assert.equal(leerRespuestaGoogle(respuesta([comp("route", "Calle 72", "CONFIRMED", { spellCorrected: true }), ...zona()]), "Barranquilla").estado, "aproximada");
  assert.match(leerRespuestaGoogle(respuesta([...base, ...zona()], "x", { unresolvedTokens: ["xyz"] }), "Barranquilla").nota ?? "", /no entendió «xyz»/);
});

test("ni la vía ni el sitio confirmados: no encontrada, sin punto", () => {
  const falsa = leerRespuestaGoogle(respuesta([comp("route", "Calle 999", "UNCONFIRMED_BUT_PLAUSIBLE"), comp("street_number", "999-99", "UNCONFIRMED_BUT_PLAUSIBLE"), ...zona()]), "Barranquilla");
  assert.deepEqual([falsa.estado, falsa.lat, falsa.formateada], ["no_encontrada", null, null]);
  assert.equal(falsa.nota, "Google no reconoce «Calle 999» en esa ciudad.");
  const referencia = leerRespuestaGoogle(respuesta([comp("point_of_interest", "frente al exito de la 30", "UNCONFIRMED_BUT_PLAUSIBLE"), ...zona()]), "Barranquilla");
  assert.equal(referencia.estado, "no_encontrada");
  assert.equal(leerRespuestaGoogle(null, "Barranquilla").estado, "no_encontrada");
  assert.equal(leerRespuestaGoogle({ result: { address: {} } }, "Barranquilla").estado, "no_encontrada");
});

test("lo guardado se lee limpio y lo que no se entiende es «sin verificar»", () => {
  assert.equal(leerDireccionGoogle(null), null);
  assert.equal(leerDireccionGoogle({ estado: "otra" }), null);
  const g = leerDireccionGoogle({ estado: "confirmada", formateada: " Cl. 74 ", lat: 10.9, lng: "x", placeId: "P", at: "2026-12-17T10:00:00Z" });
  assert.deepEqual(g, { estado: "confirmada", formateada: "Cl. 74", lat: 10.9, lng: null, placeId: "P", nota: null, consulta: "", at: "2026-12-17T10:00:00Z", por: null });
});

test("el enlace al mapa lleva el punto y el identificador del lugar", () => {
  assert.equal(enlaceMapa({ formateada: "Cl. 74", lat: 10.99, lng: -74.81, placeId: "ChIJabc" }), "https://www.google.com/maps/search/?api=1&query=10.99%2C-74.81&query_place_id=ChIJabc");
  assert.equal(enlaceMapa({ formateada: null, lat: null, lng: null, placeId: null }), null);
});

test("se reconoce cuando falta la columna de la migración", () => {
  assert.equal(faltaDireccionGoogle("Could not find the 'direccion_google' column of 'operativo_novedades' in the schema cache"), true);
  assert.equal(faltaDireccionGoogle("column operativo_novedades.direccion_dian does not exist"), false);
});

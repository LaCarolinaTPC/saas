import { test } from "node:test";
import assert from "node:assert/strict";
import { consultaVerificacion, esVerificable, extraerJson, leerFuentes, leerRespuesta, leerVerificacion, titulosDeHtml, tituloCoincide, urlComparable } from "./novedades-verificacion";

test("solo se buscan las novedades que pueden salir en noticias", () => {
  for (const c of ["cierre_vias", "congestion", "clima", "emergencia_natural", "evento_especial", "restriccion_movilidad"]) assert.equal(esVerificable(c), true, c);
  for (const c of ["flota", "personal", "fallas", "otra"]) assert.equal(esVerificable(c), false, c);
});

test("la consulta lleva el tipo, la fecha con la hora, el lugar con la ciudad y los detalles", () => {
  const q = consultaVerificacion({
    fecha: "2026-12-04",
    categoria: "cierre_vias",
    lugar: "Calle 30 # 8",
    ciudad: "Soledad",
    rutas: "A - 16 MIRAMAR",
    detalles: [
      { id: "2", hora: "08:15", detalle: "Se reabre", autor: null, creadoAt: "b" },
      { id: "1", hora: "06:40", detalle: "Cierre total por obra", autor: null, creadoAt: "a" },
    ],
  });
  assert.match(q, /Tipo: Cierre de vías/);
  assert.match(q, /Fecha: 2026-12-04 \(desde las 06:40\)/);
  assert.match(q, /Lugar: Calle 30 # 8, Soledad, Atlántico, Colombia/);
  assert.match(q, /06:40: Cierre total por obra/);
  assert.match(q, /A - 16 MIRAMAR/);
});

test("urls comparables: sin protocolo, www, ancla ni barra final", () => {
  assert.equal(urlComparable("https://www.ElHeraldo.co/barranquilla/cierre/#arriba"), "elheraldo.co/barranquilla/cierre");
  assert.equal(urlComparable("http://elheraldo.co/barranquilla/cierre/"), "elheraldo.co/barranquilla/cierre");
});

test("extrae el último JSON aunque venga con texto o con ```json", () => {
  assert.deepEqual(extraerJson('Busqué y esto encontré:\n```json\n{"encontrada": false, "fuentes": []}\n```'), { encontrada: false, fuentes: [] });
  assert.deepEqual(extraerJson('{"a": {"b": 1}} y luego {"c": 2}'), { c: 2 });
  assert.equal(extraerJson("sin json"), null);
});

const vistas = [
  { url: "https://www.elheraldo.co/barranquilla/cierre-calle-30", titulo: "Cierre en la calle 30" },
  { url: "https://zonacero.com/movilidad/obra", titulo: null },
];

test("verificada: solo con fuentes que salieron en la búsqueda", () => {
  const r = leerVerificacion(
    JSON.stringify({
      encontrada: true,
      resumen: "El Heraldo informa el cierre por obra.",
      fuentes: [
        { url: "http://elheraldo.co/barranquilla/cierre-calle-30/", titulo: "", medio: "El Heraldo", fecha: "2026-12-04" },
        { url: "https://inventada.com/nota", titulo: "No existe", medio: "X", fecha: "2026-12-04" },
        { url: "https://zonacero.com/movilidad/obra", titulo: "Obra", medio: "Zona Cero", fecha: "4 de diciembre" },
      ],
    }),
    vistas
  );
  assert.ok(r);
  assert.equal(r.estado, "verificada");
  assert.deepEqual(r.fuentes, [
    // La URL que se guarda es la de la búsqueda; sin título, el de la búsqueda.
    { url: "https://www.elheraldo.co/barranquilla/cierre-calle-30", titulo: "Cierre en la calle 30", medio: "El Heraldo", fecha: "2026-12-04" },
    { url: "https://zonacero.com/movilidad/obra", titulo: "Obra", medio: "Zona Cero", fecha: null },
  ]);
});

test("dice «encontrada» con un enlace inventado: queda sin verificar y lo explica", () => {
  const r = leerVerificacion('{"encontrada": true, "resumen": "Salió en un medio.", "fuentes": [{"url": "https://inventada.com/nota"}]}', vistas);
  assert.ok(r);
  assert.equal(r.estado, "no_encontrada");
  assert.deepEqual(r.fuentes, []);
  assert.match(r.resumen ?? "", /ningún enlace se pudo comprobar/);
});

test("no encontrada y respuesta que no se entiende", () => {
  assert.deepEqual(leerVerificacion('{"encontrada": false, "resumen": "Nada de ese día.", "fuentes": []}', vistas), { estado: "no_encontrada", fuentes: [], resumen: "Nada de ese día." });
  assert.equal(leerVerificacion("No pude buscar.", vistas), null);
  assert.equal(leerVerificacion('{"encontrada": "sí"}', vistas), null);
});

test("fuentes guardadas: se descartan las que no tienen url", () => {
  assert.deepEqual(leerFuentes([{ url: "https://a.co", titulo: "A", medio: "M", fecha: "2026-12-04" }, { titulo: "sin url" }, null]), [
    { url: "https://a.co", titulo: "A", medio: "M", fecha: "2026-12-04" },
  ]);
  assert.deepEqual(leerFuentes(null), []);
});

test("las candidatas se leen sin comprobar: sin URL válida o repetida, fuera", () => {
  const r = leerRespuesta('{"encontrada": true, "fuentes": [{"url": "ftp://x"}, {"url": "https://a.co/n", "titulo": "T"}, {"url": "https://www.a.co/n/"}]}');
  assert.deepEqual(r?.candidatas, [{ url: "https://a.co/n", titulo: "T", medio: null, fecha: null }]);
});

test("titulares de la página: title, og:title y h1, sin repetir y con entidades", () => {
  const html = `<html><head><title>Una Batalla de Flores para celebrar  los 35 a&ntilde;os - ELHERALDO.CO</title>
    <meta property="og:title" content="Una Batalla de Flores &amp; el Cumbi&#243;dromo"></head><body><h1 class="x">Una <b>Batalla</b> de Flores</h1></body></html>`;
  assert.deepEqual(titulosDeHtml(html), ["Una Batalla de Flores para celebrar los 35 a&ntilde;os - ELHERALDO.CO", "Una Batalla de Flores & el Cumbiódromo", "Una Batalla de Flores"]);
});

test("el titular coincide con la nota real y no con la portada de un 404 disfrazado", () => {
  const afirmado = "Una Batalla de Flores para celebrar los 35 años del Cumbiódromo";
  assert.equal(tituloCoincide(afirmado, ["Una Batalla de Flores para celebrar  los 35 años del Cumbiódromo - ELHERALDO.CO"]), true);
  assert.equal(tituloCoincide(afirmado, ["ELHERALDO.CO"]), false);
  // Sin tildes en la página también coincide; un titular de una sola palabra no basta.
  assert.equal(tituloCoincide("Cierre de la Vía 40 por la Batalla de Flores", ["Cierre en la Via 40: Batalla de Flores"]), true);
  assert.equal(tituloCoincide("Barranquilla", ["Barranquilla hoy"]), false);
});

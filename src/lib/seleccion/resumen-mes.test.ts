import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparPorEtapa, contar, diasEnEtapa, filtrar, mesesParaElegir, type FilaResumen } from "./resumen-mes";
import { libroResumen } from "./resumen-mes-exportar";

const fila = (x: Partial<FilaResumen>): FilaResumen => ({
  id: "1", candidatoId: null, nombre: "Persona de prueba", cedula: "99900100", celular: null, vacante: null, reingreso: false, estado: "antecedentes",
  fechaCreacion: "2026-12-01", desde: null, titulo: "Falta: la hoja de vida", detalle: "El asistente se lo pide por WhatsApp.", deQuien: "aspirante", antecedentes: null, ...x,
});
const FILAS = [
  fila({ id: "a", nombre: "Ana Núñez", desde: "2026-12-10T15:00:00Z" }),
  fila({ id: "b", nombre: "Beto Ruiz", deQuien: "gh", titulo: "Es un reingreso: decida si sigue", reingreso: true, desde: "2026-12-14T15:00:00Z" }),
  fila({ id: "c", nombre: "Caro Díaz", deQuien: "gh", titulo: "Es un reingreso: decida si sigue", reingreso: true, desde: "2026-12-12T15:00:00Z" }),
  fila({ id: "d", nombre: "Dora Gil", estado: "cierre", deQuien: "nadie", titulo: "Proceso cerrado: Desistimiento" }),
  fila({ id: "e", nombre: "Eva Paz", estado: "pendiente", deQuien: "gh", titulo: "Falta resolver la licencia" }),
];

test("por etapa en el orden del proceso; primero lo de Gestión Humana y el que lleva más tiempo", () => {
  const g = agruparPorEtapa(FILAS);
  assert.deepEqual(g.map((x) => x.estado), ["pendiente", "antecedentes", "cierre"]);
  assert.deepEqual(g[1].filas.map((f) => f.id), ["c", "b", "a"]);
});

test("las cantidades suman y no cuentan a los terminados como pendientes de alguien", () => {
  const c = contar(FILAS);
  assert.deepEqual([c.total, c.enCurso, c.contratados, c.cerrados], [5, 4, 0, 1]);
  assert.equal(c.etapas.reduce((s, e) => s + e.n, 0), c.total);
  assert.deepEqual(c.deQuien.map((q) => [q.clave, q.n]), [["gh", 3], ["aspirante", 1]]);
});

test("el buscador ignora tildes y busca también en lo que falta", () => {
  const ids = (texto: string, resto = {}) => filtrar(FILAS, { texto, estado: null, deQuien: null, ...resto }).map((f) => f.id);
  assert.deepEqual(ids("nunez"), ["a"]);
  assert.deepEqual(ids("hoja vida"), ["a"]);
  assert.deepEqual(ids("reingreso"), ["b", "c"]);
  assert.deepEqual(ids("", { deQuien: "gh" }), ["b", "c", "e"]);
  assert.deepEqual(ids("", { estado: "cierre" }), ["d"]);
  assert.equal(ids("").length, 5);
});

test("los días van por el calendario de Bogotá y el mes también", () => {
  // 11:30 p. m. del 15 en Bogotá → 12:30 a. m. del 16: un día.
  assert.equal(diasEnEtapa("2026-12-16T04:30:00Z", new Date("2026-12-16T05:30:00Z")), 1);
  assert.equal(diasEnEtapa("2026-12-16T05:10:00Z", new Date("2026-12-16T20:00:00Z")), 0);
  assert.equal(diasEnEtapa(null, new Date()), null);
  // 10 p. m. del 31 de diciembre en Bogotá sigue siendo diciembre.
  const m = mesesParaElegir(new Date("2027-01-01T03:00:00Z"));
  assert.equal(m[0].valor, "2026-12");
  assert.equal(m[11].valor, "2026-01");
  assert.equal(m.at(-1)!.valor, "todos");
});

test("el Excel lleva las cantidades y una fila por persona", async () => {
  const libro = await libroResumen({ mes: "2026-12", nombreMes: "Diciembre de 2026", filas: FILAS, filtros: [], leido: "2026-12-16T20:00:00Z" });
  const personas = libro.getWorksheet("Personas")!;
  assert.equal(personas.rowCount, FILAS.length + 1);
  assert.equal(personas.getRow(3).getCell(5).value, "Es un reingreso: decida si sigue");
  assert.equal(personas.getRow(3).getCell(8).value, 4);
  assert.ok(libro.getWorksheet("Cantidades")!.getColumn(2).values.includes(5));
});

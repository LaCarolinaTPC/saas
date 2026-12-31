import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { baseDespues, leerLista, porBajar, porBorrar, rutasDespues, type ListaRutas, type RutaGuardada } from "./descarga-reglas";

const sha = (n: number) => String(n).padStart(64, "0");
const medio = (n: number) => ({ id: `f${n}`, url: `/f${n}`, sha256: sha(n) });
const lista = (...rutas: ListaRutas["rutas"]): ListaRutas => ({ generado: "", rutas });
const A2 = { ruta: "A", version: 2, url: "/a", sha256: sha(1), fotos: [medio(10), medio(11)], audios: [] };
const B1 = { ruta: "B", version: 1, url: "/b", sha256: sha(2), fotos: [medio(10)], audios: [medio(12)] };
const A1: RutaGuardada = { ruta: "A", version: 1, publicado: null, archivo: sha(9), medios: { f10: sha(10) }, faltan: 0 };

describe("actualizar las rutas", () => {
  it("baja solo lo que falta, sin repetir, y las rutas primero", () => {
    assert.deepEqual(porBajar(lista(A2, B1), new Set([sha(10)])).map((a) => a.sha256), [1, 2, 11, 12].map(sha));
    assert.deepEqual(porBajar(lista(A2), new Set([1, 10, 11].map(sha))), []);
  });
  it("si la ruta no bajó, sigue la versión anterior", () => {
    assert.deepEqual(rutasDespues(lista(A2), new Set([sha(9), sha(10)]), [A1]), [A1]);
    assert.deepEqual(rutasDespues(lista(B1), new Set(), []), []);
  });
  it("si falta una foto, la ruta nueva se usa y se cuenta la que falta", () => {
    const [r] = rutasDespues(lista(A2), new Set([sha(1), sha(10)]), [A1]);
    assert.deepEqual([r.version, r.faltan, r.medios], [2, 1, { f10: sha(10) }]);
  });
  it("una ruta que quitaron de la lista se va, y se borra solo lo que nadie usa", () => {
    const quedan = rutasDespues(lista(B1), new Set([1, 2, 9, 10, 12].map(sha)), [A1]);
    assert.deepEqual(quedan.map((r) => r.ruta), ["B"]);
    assert.deepEqual(porBorrar(quedan, null, lista(B1), [1, 2, 9, 10, 12].map(sha)), [sha(1), sha(9)]);
  });
  it("el mapa baja al final y cambia solo cuando también llegó la red", () => {
    const base = { version: 2, mapa: { url: "/m", sha256: sha(20) }, red: { url: "/r", sha256: sha(21) } };
    const l = { ...lista(B1), base };
    const v1 = { version: 1, mapa: sha(18), red: sha(19) };
    assert.deepEqual(porBajar(l, new Set([sha(2)])).map((a) => a.sha256), [10, 12, 21, 20].map(sha));
    assert.deepEqual(baseDespues(l, new Set([sha(20)]), v1), v1);
    assert.deepEqual(baseDespues(l, new Set([sha(20)]), null), null);
    assert.deepEqual(baseDespues(lista(B1), new Set(), v1), v1);
    const v2 = baseDespues(l, new Set([20, 21].map(sha)), v1);
    assert.deepEqual(v2, { version: 2, mapa: sha(20), red: sha(21) });
    // A medias no se borra ni el anterior ni lo que ya llegó del nuevo.
    assert.deepEqual(porBorrar([], v1, l, [18, 19, 20].map(sha)), []);
    assert.deepEqual(porBorrar([], v2, l, [18, 19, 20, 21].map(sha)), [18, 19].map(sha));
    assert.ok(leerLista(l));
    assert.equal(leerLista({ ...l, base: { ...base, red: { url: "/r", sha256: "x" } } }), null);
  });
  it("no acepta lo que no es una lista: la página de entrada de un wifi, un sha dañado", () => {
    for (const x of [null, "<html>", {}, { rutas: "x" }, { rutas: [{ ...A2, sha256: "corto" }] }, { rutas: [{ ...A2, fotos: null }] }]) assert.equal(leerLista(x), null);
    assert.ok(leerLista(lista(A2, B1)));
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { leerLista, porBajar, porBorrar, rutasDespues, type ListaRutas, type RutaGuardada } from "./descarga-reglas";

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
    assert.deepEqual(porBorrar(quedan, [1, 2, 9, 10, 12].map(sha)), [sha(1), sha(9)]);
  });
  it("no acepta lo que no es una lista: la página de entrada de un wifi, un sha dañado", () => {
    for (const x of [null, "<html>", {}, { rutas: "x" }, { rutas: [{ ...A2, sha256: "corto" }] }, { rutas: [{ ...A2, fotos: null }] }]) assert.equal(leerLista(x), null);
    assert.ok(leerLista(lista(A2, B1)));
  });
});

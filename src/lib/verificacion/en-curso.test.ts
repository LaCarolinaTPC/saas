import assert from "node:assert/strict";
import { test } from "node:test";
import { CANDADO_VENCE_MS, esperarConsulta, hayConsultaEnCurso, tomarConsulta, unaALaVez } from "./en-curso";

type Fila = { proceso_id: string; fuente: string; desde: string };
/** Base de mentira con la clave única (proceso, fuente), o con un error fijo. */
function base(filas: Fila[] = [], errorFijo?: { code: string; message: string }) {
  const consulta = (op: "select" | "update" | "delete", patch?: Partial<Fila>) => {
    const filtros: ((f: Fila) => boolean)[] = [];
    const correr = () => {
      if (errorFijo) return { data: null, error: errorFijo };
      const si = filas.filter((f) => filtros.every((x) => x(f)));
      if (op === "update") si.forEach((f) => Object.assign(f, patch));
      if (op === "delete") si.forEach((f) => filas.splice(filas.indexOf(f), 1));
      return { data: si, error: null };
    };
    const q = {
      eq: (c: keyof Fila, v: string) => (filtros.push((f) => f[c] === v), q),
      lt: (c: keyof Fila, v: string) => (filtros.push((f) => f[c] < v), q),
      gte: (c: keyof Fila, v: string) => (filtros.push((f) => f[c] >= v), q),
      in: (c: keyof Fila, v: string[]) => (filtros.push((f) => v.includes(f[c])), q),
      select: () => q,
      limit: () => q,
      then: (ok: (r: unknown) => unknown) => Promise.resolve(correr()).then(ok),
    };
    return q;
  };
  return {
    filas,
    db: {
      from: () => ({
        insert: async (f: Fila) => {
          if (errorFijo) return { error: errorFijo };
          if (filas.some((x) => x.proceso_id === f.proceso_id && x.fuente === f.fuente)) return { error: { code: "23505", message: "duplicada" } };
          filas.push({ ...f });
          return { error: null };
        },
        update: (p: Partial<Fila>) => consulta("update", p),
        delete: () => consulta("delete"),
        select: () => consulta("select"),
      }),
    } as never,
  };
}

test("tres mensajes seguidos: la misma fuente se consulta una sola vez", async () => {
  const { db, filas } = base();
  let pagadas = 0;
  const consultar = async () => {
    pagadas++;
    await new Promise((ok) => setTimeout(ok, 20));
    return "hecha";
  };
  const r = await Promise.all([1, 2, 3].map(() => unaALaVez("p1", "policia", consultar, "ocupada", db)));
  assert.equal(pagadas, 1);
  assert.deepEqual(r.sort(), ["hecha", "ocupada", "ocupada"]);
  assert.equal(filas.length, 0, "al terminar queda libre");
});

test("otra fuente u otra persona no esperan", async () => {
  const { db } = base();
  assert.ok(await tomarConsulta("p1", "policia", db));
  assert.ok(await tomarConsulta("p1", "rnmc", db));
  assert.ok(await tomarConsulta("p2", "policia", db));
  assert.equal(await tomarConsulta("p1", "policia", db), null);
  assert.equal(await hayConsultaEnCurso("p1", ["contraloria", "rnmc"], db), true);
  assert.equal(await hayConsultaEnCurso("p2", ["rnmc"], db), false);
});

test("si la consulta falla, se suelta; si el turno se cortó, a los 5 minutos se puede tomar", async () => {
  const { db, filas } = base();
  await assert.rejects(unaALaVez("p1", "simit", async () => Promise.reject(new Error("cayó")), "ocupada", db));
  assert.equal(filas.length, 0);
  filas.push({ proceso_id: "p1", fuente: "simit", desde: new Date(Date.now() - CANDADO_VENCE_MS - 1000).toISOString() });
  assert.equal(await hayConsultaEnCurso("p1", ["simit"], db), false);
  assert.ok(await tomarConsulta("p1", "simit", db));
});

test("sin la tabla (migración sin aplicar) se consulta igual", async () => {
  const { db } = base([], { code: "PGRST205", message: "no existe" });
  assert.equal(await unaALaVez("p1", "simit", async () => "hecha", "ocupada", db), "hecha");
  assert.equal(await hayConsultaEnCurso("p1", ["simit"], db), false);
});

test("esperar: avisa cuando termina la que estaba en curso", async () => {
  const { db } = base();
  const soltar = (await tomarConsulta("p1", "simit", db))!;
  setTimeout(() => void soltar(), 15);
  assert.equal(await esperarConsulta("p1", "simit", 500, db, 10), true);
  assert.ok(await tomarConsulta("p1", "simit", db));
  assert.equal(await esperarConsulta("p1", "simit", 40, db, 10), false);
});

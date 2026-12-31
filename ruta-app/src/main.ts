import { ETIQUETA_NIVEL, fichaDe, textosDeFicha } from "../../src/lib/ruta/dificultad-reglas";
import { guardarEstado, leerEstado, type EstadoGuia, type GuiaLista } from "../../src/lib/ruta/guia-reglas";
import { ETIQUETA_FILA, filasDeHoja } from "../../src/lib/ruta/hoja-ruta-reglas";
import type { PaqueteRuta } from "../../src/lib/ruta/paquete";
import { despachoCercano } from "../../src/lib/ruta/tiempo-reglas";
import type { RutaGuardada } from "../../src/lib/ruta/descarga-reglas";
import { practicaDeCalle, practicaDeEstudio, type Practica, type Quien } from "../../src/lib/ruta/practica-reglas";
import type { PuntoRecorrido } from "../../src/lib/ruta/recorrido";
import { version as app } from "../package.json";
import { actualizar, servidor, type Servidor } from "./actualizar";
import { leerIndice, leerPaquete, leerRedCalles, quitarDanado, type Indice } from "./datos";
import "./estilo.css";
import { Recorrido, type Modo } from "./guia";
import { encolar, Grabadora, leerRecorrido, limpiar, personas, porSubir, prestamo, subir } from "./practicas";
import { prepararVinculo } from "./vincular";

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));
const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fecha = (iso: string, hora = false) =>
  new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "long", ...(hora ? { hour: "numeric", minute: "2-digit" } : {}) });

let indice: Indice;
let elegida: RutaGuardada | null = null;
let paquete: PaqueteRuta;
let recorrido: Recorrido | null = null;

function mostrar(id: "inicio" | "guia" | "fin") {
  for (const p of document.querySelectorAll<HTMLElement>(".pantalla")) p.hidden = p.id !== id;
}
const falta = (texto: string) => (el("falta").textContent = texto);
const medio = (id: string) => (elegida?.medios[id] ? indice.url(elegida.medios[id]) : null);
const hora = () => el<HTMLInputElement>("despacho").value;
const horaActual = () => new Date().toLocaleTimeString("en-GB", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit" });

/** Una foto que no abre no deja el hueco. */
function ponerFoto(img: HTMLImageElement, url: string | null) {
  img.hidden = !url;
  img.onerror = () => (img.hidden = true);
  if (url) img.src = url;
}

// ── Rutas ──
async function escogerRuta(r: RutaGuardada) {
  falta("");
  try {
    paquete = await leerPaquete(indice.url(r.archivo));
  } catch (e) {
    console.log(`[inicio] ${r.ruta}: ${mensaje(e)}`);
    el("detalle").hidden = true;
    elegida = null;
    if (indice.actualizado) await quitarDanado(r.archivo);
    falta(`No se pudo abrir ${r.ruta}. ${servidor() ? "Toque «Actualizar» para bajarla de nuevo." : ""}`);
    return;
  }
  elegida = r;
  localStorage.setItem("ruta", r.ruta);
  const ficha = paquete.dificultad ?? fichaDe(paquete);
  el("ruta-nombre").textContent = r.ruta;
  el("version").textContent =
    (r.version ? `Versión ${r.version}${r.publicado ? `, del ${fecha(r.publicado)}` : ""}` : "Borrador sin publicar: solo para pruebas") + (r.faltan ? `. ${r.faltan === 1 ? "Falta 1 foto" : `Faltan ${r.faltan} fotos`}` : "");
  el("version").classList.toggle("borrador", !r.version);
  el("ficha").replaceChildren(
    ...[ETIQUETA_NIVEL[ficha.nivel], ...textosDeFicha(ficha)].map((t, i) => Object.assign(document.createElement("li"), { textContent: t, className: i ? "" : ficha.nivel }))
  );
  el("salida").textContent = paquete.salida.texto ? `Salida: ${paquete.salida.texto}` : "";
  ponerFoto(el<HTMLImageElement>("salida-foto"), paquete.salida.fotos.map(medio).find(Boolean) ?? null);
  el("detalle").hidden = false;
}

/** Km y dificultad de cada ruta salen de su archivo. */
async function pintarRutas() {
  const filas = await Promise.all(
    indice.rutas.map(async (r) => {
      const f = await leerPaquete(indice.url(r.archivo)).then((p) => p.dificultad ?? fichaDe(p), () => null);
      const l = document.createElement("label");
      l.className = "ruta";
      const input = Object.assign(document.createElement("input"), { type: "radio", name: "ruta", value: r.ruta });
      input.onchange = () => {
        void escogerRuta(r).then(() => {
          if (matchMedia("(max-width: 720px)").matches) el("detalle").scrollIntoView({ behavior: "smooth" });
        });
      };
      l.append(
        input,
        Object.assign(document.createElement("b"), { textContent: r.ruta }),
        Object.assign(document.createElement("span"), { textContent: f ? `${f.km.toLocaleString("es-CO")} km${r.version ? "" : " · Borrador"}` : "No se puede abrir" })
      );
      if (f) l.append(Object.assign(document.createElement("em"), { textContent: ETIQUETA_NIVEL[f.nivel], className: f.nivel }));
      return l;
    })
  );
  el("rutas").replaceChildren(...filas);
  const r = indice.rutas.find((x) => x.ruta === localStorage.getItem("ruta")) ?? indice.rutas[0];
  if (!r) {
    el("detalle").hidden = true;
    return void falta(servidor() ? "Todavía no hay rutas publicadas." : "Este equipo no tiene rutas. Toque «Vincular» para bajarlas de Gestivo.");
  }
  (el("rutas").querySelector<HTMLInputElement>(`input[value="${CSS.escape(r.ruta)}"]`)!).checked = true;
  await escogerRuta(r);
}

// ── Quién practica ──
/** Practica alguien que no es aspirante, o es una prueba. */
const OTRA = "otra";
const CLAVE_VISTO = "prestamo_visto";
/** Los que se pueden escoger. El conductor del préstamo no está en la lista de aspirantes; tampoco, a veces, el aspirante. */
function quienes(): { valor: string; nombre: string; quien: Quien }[] {
  if (!servidor()) return [];
  const lista = personas().map(({ procesoId, nombre }) => ({ valor: procesoId, nombre, quien: { procesoId, prestamoId: null } as Quien }));
  const suya = prestamo();
  if (suya && !lista.some((p) => p.valor === suya.procesoId))
    lista.push({ valor: suya.procesoId ?? suya.id, nombre: suya.nombre, quien: suya.procesoId ? { procesoId: suya.procesoId, prestamoId: null } : { procesoId: null, prestamoId: suya.id } });
  return lista;
}
function pintarPersonas() {
  const lista = quienes();
  const suya = servidor() ? prestamo() : null;
  el("prestamo").hidden = !suya;
  if (suya) el("prestamo").textContent = `Entregada a ${suya.nombre} para la ruta ${suya.ruta}`;
  const s = el<HTMLSelectElement>("persona");
  const antes = s.value;
  const opcion = (value: string, textContent: string) => Object.assign(document.createElement("option"), { value, textContent });
  s.replaceChildren(opcion("", "Escoja el nombre"), ...lista.map((p) => opcion(p.valor, p.nombre)), opcion(OTRA, "Otra persona (no se guarda)"));
  // Al entregarla o recibirla se olvida lo que estaba escogido.
  const nuevo = (localStorage.getItem(CLAVE_VISTO) ?? "") !== (suya?.id ?? "");
  localStorage.setItem(CLAVE_VISTO, suya?.id ?? "");
  const vale = !nuevo && (antes === OTRA || lista.some((p) => p.valor === antes));
  s.value = vale ? antes : suya ? (suya.procesoId ?? suya.id) : "";
  el("campo-persona").hidden = !lista.length;
}
el("persona").onchange = () => el("campo-persona").classList.remove("falta");

// ── Actualizar ──
let cola = 0;
function pintarCarga(texto: string | null = null, mal = false) {
  const subirDespues = cola ? ` · ${cola === 1 ? "1 práctica" : `${cola} prácticas`} por subir` : "";
  el("carga").textContent = (texto ?? (indice.actualizado ? `Rutas actualizadas el ${fecha(indice.actualizado, true)}` : "Rutas incluidas en la app")) + subirDespues;
  el("carga").classList.toggle("mal", mal);
  el("actualizar").hidden = !servidor();
  el("vincular").hidden = Boolean(servidor());
  pintarPersonas();
}
let actualizando = false;
/** Nunca durante un recorrido: puede cambiar la ruta que se está usando. Al salir se cancela, para no hacer esperar. */
async function buscarRutas() {
  const s = servidor();
  if (!s || actualizando || recorrido || abriendo) return;
  actualizando = true;
  el<HTMLButtonElement>("actualizar").disabled = true;
  const libre = () => !recorrido && !abriendo;
  const tenia = prestamo()?.id;
  // La versión con la que iba puede desaparecer al actualizar.
  const p = pendiente();
  const suyo = p?.id ? await paqueteDe(p).catch(() => null) : null;
  try {
    await subirCola(s, libre);
    const r = await actualizar(s, indice.actualizado ? indice : { rutas: [] }, (t) => pintarCarga(t), libre);
    if (!r || !libre()) return pintarCarga();
    indice = await leerIndice();
    // Recién entregada: abre con la ruta del préstamo.
    const suya = prestamo();
    if (suya && suya.id !== tenia && indice.rutas.some((x) => x.ruta === suya.ruta)) localStorage.setItem("ruta", suya.ruta);
    if (p && !pendiente()) {
      await cerrarPendiente(p, suyo);
      await subirCola(s, libre);
    }
    await pintarRutas();
    if (r.fallaron) pintarCarga(`${r.fallaron === 1 ? "Un archivo no bajó" : `${r.fallaron} archivos no bajaron`}. Toque «Actualizar» para intentar de nuevo.`, true);
    else pintarCarga();
  } catch (e) {
    console.log(`[rutas] ${mensaje(e)}`);
    if (!libre()) return pintarCarga();
    indice = await leerIndice();
    if (p && !pendiente()) await cerrarPendiente(p, suyo);
    if (!servidor()) await pintarRutas();
    pintarCarga(mensaje(e), true);
  } finally {
    actualizando = false;
    el<HTMLButtonElement>("actualizar").disabled = false;
    pintarPendiente();
  }
}

// ── Recorrido a medias ──
interface Pendiente {
  ruta: string;
  version: number;
  hora: string;
  llueve: boolean;
  estado: string;
  /** La práctica que se está grabando y de quién es; sin esto no se guarda. */
  id?: string;
  quien?: Quien;
}
type ConEstado = Pendiente & { e: EstadoGuia };
const CLAVE_PENDIENTE = "recorrido";
/** Después de esto ya es otro viaje. */
const PENDIENTE_MS = 4 * 3_600_000;

function dejado(): ConEstado | null {
  try {
    const p = JSON.parse(localStorage.getItem(CLAVE_PENDIENTE) ?? "null") as Pendiente | null;
    return p && { ...p, e: leerEstado(p.estado) };
  } catch {
    // Quedó a medio escribir: se descarta.
    localStorage.removeItem(CLAVE_PENDIENTE);
    return null;
  }
}
const rutaDe = (p: Pendiente) => indice.rutas.find((x) => x.ruta === p.ruta && x.version === p.version);
async function paqueteDe(p: Pendiente): Promise<PaqueteRuta | null> {
  const r = rutaDe(p);
  return r ? leerPaquete(indice.url(r.archivo)) : null;
}
/** El que todavía se puede seguir. */
function pendiente(): ConEstado | null {
  const p = dejado();
  return p && rutaDe(p) && Math.abs(Date.now() - p.e.t) < PENDIENTE_MS ? p : null;
}
/** Ya no se va a seguir: lo que alcanzó a andar queda como práctica. */
async function cerrarPendiente(p: ConEstado, suyo: PaqueteRuta | null) {
  if (p.id && p.quien && suyo) {
    const puntos = await leerRecorrido(p.id);
    await guardarPractica(practicaDeCalle({ id: p.id, quien: p.quien, version: p.version, app, paquete: suyo, estado: p.e, puntos, hora: p.hora || null, llueve: p.llueve }), puntos);
  }
  localStorage.removeItem(CLAVE_PENDIENTE);
  await limpiar(null);
}

// ── Prácticas ──
async function subirCola(s: Servidor, seguir: () => boolean) {
  if (!cola) return;
  pintarCarga("Subiendo las prácticas…");
  await subir(s, seguir).finally(contarCola);
}
const contarCola = async () => void (cola = await porSubir());
/** Si quedó en la cola. */
async function guardarPractica(p: Practica | null, puntos: PuntoRecorrido[]): Promise<boolean> {
  if (!p) return false;
  await encolar(p, puntos);
  await contarCola();
  return true;
}
function pintarPendiente() {
  const p = pendiente();
  el("pendiente").hidden = !p;
  if (p) el("pendiente-texto").textContent = `${p.ruta}, km ${km(p.e.avanceM)}. Despacho de las ${p.hora}.`;
}

// ── Recorrido ──
let abriendo = false;
async function empezar(modo: Modo, desde: ReturnType<typeof pendiente> = null) {
  if (abriendo || !elegida) return;
  falta("");
  const lluvia = document.querySelector<HTMLInputElement>('input[name="lluvia"]:checked')?.value;
  const llueve = desde?.llueve ?? lluvia === "si";
  const cartulina = desde?.hora ?? hora();
  const persona = el<HTMLSelectElement>("persona").value;
  if (modo !== "simulada" && !desde && !el("campo-persona").hidden && !persona) {
    el("campo-persona").classList.add("falta");
    el("campo-persona").scrollIntoView({ block: "center", behavior: "smooth" });
    return void falta("Escoja quién practica.");
  }
  const quien = desde ? desde.quien : modo === "simulada" ? undefined : quienes().find((p) => p.valor === persona)?.quien;
  const id = quien && (desde?.id ?? crypto.randomUUID());
  const grabadora = id && modo === "calle" ? new Grabadora(id) : null;
  const inicioT = Date.now();
  if (modo !== "estudio" && !desde && (!lluvia || !cartulina)) return void falta(lluvia ? "Escriba la hora de la cartulina." : "Diga si está lloviendo.");
  // Las fotos son las de esta versión aunque la lista cambie después.
  const { ruta, version, medios } = elegida;
  const { url } = indice;
  const p = paquete;
  abriendo = true;
  mostrar("guia");
  try {
    recorrido = await Recorrido.abrir({
      paquete: p, modo, llueve, hora: cartulina || null, desde: desde?.e ?? null, medio: (m) => (medios[m] ? url(medios[m]) : null),
      alTerminar: (e, g, vistoM) => {
        verFin(e, g);
        void (async () => {
          if (!id || !quien) return;
          const datos = { id, quien, version, app, paquete: p };
          if (modo === "estudio") return verGuardada(await guardarPractica(practicaDeEstudio({ ...datos, vistoM, inicioT, finT: Date.now() }), []));
          await grabadora!.escribir();
          const puntos = await leerRecorrido(id);
          verGuardada(await guardarPractica(practicaDeCalle({ ...datos, estado: e, puntos, hora: cartulina || null, llueve }), puntos));
        })().then(
          async () => {
            // Solo cuando ya está en la cola: si la app se cierra antes, se arma la próxima vez.
            if (modo === "calle") localStorage.removeItem(CLAVE_PENDIENTE);
            await limpiar(pendiente()?.id ?? null);
          },
          (x) => {
            console.log(`[practica] ${mensaje(x)}`);
            verGuardada(false, "No se pudo guardar la práctica: revise que el equipo tenga espacio.");
          }
        );
      },
      leido: (l, { estado: e, pantalla }) =>
        grabadora?.agregar({
          t: l.t, lat: l.punto[1], lon: l.punto[0], precisionM: l.precisionM, kph: l.kph,
          estado: e.fase === "buscando" ? 2 : e.fase === "fuera" ? 1 : pantalla.excede ? 3 : 0,
        }),
      red: modo === "estudio" ? null : await leerRedCalles(),
      guardar: (e) => {
        void grabadora?.escribir();
        localStorage.setItem(CLAVE_PENDIENTE, JSON.stringify({ ruta, version, hora: cartulina, llueve, estado: guardarEstado(e), id, quien } satisfies Pendiente));
      },
    });
  } catch (e) {
    console.log(`[inicio] ${mensaje(e)}`);
    mostrar("inicio");
    falta(`No se pudo abrir: ${mensaje(e)}`);
  } finally {
    abriendo = false;
  }
}

function verGuardada(si: boolean, texto?: string) {
  el("fin-guardada").textContent = texto ?? (si ? "La práctica quedó guardada. Se sube sola cuando haya internet." : "Fue muy corta: no se guardó como práctica.");
  el("fin-guardada").classList.toggle("mal", texto != null);
}
function verFin(e: EstadoGuia, g: GuiaLista) {
  recorrido = null;
  el("fin-guardada").textContent = "";
  const calle = g.opciones.modo === "calle";
  // El siguiente que salga puede ser otro.
  if (calle) el<HTMLSelectElement>("persona").value = "";
  el("fin-titulo").textContent = e.fase === "terminada" ? "Terminó la ruta" : "Recorrido terminado antes del final";
  const veces = e.salidas.length;
  el("fin-resumen").textContent =
    `Llegó al ${Math.round((100 * e.avanceM) / g.paquete.longitudM)} % de la ruta (km ${km(e.avanceM)} de ${km(g.paquete.longitudM)}).` +
    (calle ? ` ${veces ? `Se salió ${veces} ${veces === 1 ? "vez" : "veces"}: km ${e.salidas.map((s) => km(s.avanceM)).join(", ")}.` : "No se salió de la ruta."}` : "");
  el("fin-puntos").replaceChildren(
    ...(calle ? e.pasados : []).map((p) => {
      const como = p.saltado ? "quedó atrás" : p.difMin == null ? "marcado" : p.difMin === 0 ? "a tiempo" : `${Math.abs(p.difMin)} min ${p.difMin > 0 ? "tarde" : "adelantado"}`;
      const li = document.createElement("li");
      li.append(g.paquete.puntos.find((x) => x.orden === p.orden)?.nombre ?? "", Object.assign(document.createElement("b"), { textContent: como }));
      return li;
    })
  );
  mostrar("fin");
}

function verHoja() {
  const enCurso = recorrido;
  el<HTMLDialogElement>("hoja").addEventListener("close", enCurso?.pausar() ?? (() => {}), { once: true });
  el("hoja-filas").replaceChildren(
    ...filasDeHoja(paquete, hora() ? despachoCercano(hora(), Date.now()) : Date.now()).map((f) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.className = `fila-hoja ${f.tipo}`;
      const celda = (t: string, c: string) => Object.assign(document.createElement("span"), { textContent: t, className: c });
      b.append(celda(`km ${km(f.avanceM)}`, "km"), celda(ETIQUETA_FILA[f.tipo], "tipo"), celda(f.texto, "texto"), celda(f.minuto == null ? "" : `min ${f.minuto}`, "min"));
      b.onclick = () => {
        // Un poco antes, para oír el aviso.
        enCurso?.saltar(f.avanceM - 220);
        el<HTMLDialogElement>("hoja").close();
      };
      li.append(b);
      return li;
    })
  );
  el<HTMLDialogElement>("hoja").showModal();
}

el("estudiar").onclick = () => void empezar("estudio");
el("calle").onclick = () => void empezar("calle");
el("simular").onclick = () => void empezar("simulada");
el("ver-hoja").onclick = el("hoja-guia").onclick = verHoja;
el("cerrar-hoja").onclick = () => el<HTMLDialogElement>("hoja").close();
el("volver").onclick = () => {
  el<HTMLInputElement>("despacho").value = horaActual();
  pintarPendiente();
  mostrar("inicio");
  void buscarRutas();
};
el("actualizar").onclick = () => void buscarRutas();
el("retomar").onclick = async () => {
  const p = pendiente();
  if (!p) return pintarPendiente();
  await escogerRuta(indice.rutas.find((r) => r.ruta === p.ruta)!);
  await empezar("calle", p);
};
el("descartar").onclick = async () => {
  const p = dejado();
  if (p) await cerrarPendiente(p, await paqueteDe(p).catch(() => null)).catch((e) => falta(`No se pudo guardar la práctica: ${mensaje(e)}`));
  pintarPendiente();
  pintarCarga();
  void buscarRutas();
};
prepararVinculo(() => {
  pintarCarga();
  void buscarRutas();
});
addEventListener("online", () => void buscarRutas());
// Al encender la pantalla en Inicio: puede que la acaben de entregar.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !el("inicio").hidden && indice) void buscarRutas();
});

async function abrir() {
  el<HTMLInputElement>("despacho").value = horaActual();
  indice = await leerIndice();
  const viejo = pendiente() ? null : dejado();
  // Una práctica que no se deja armar no puede impedir que la app abra.
  if (viejo) await cerrarPendiente(viejo, await paqueteDe(viejo).catch(() => null)).catch((e) => console.log(`[practica] ${mensaje(e)}`));
  await limpiar(dejado()?.id ?? null);
  await contarCola();
  await pintarRutas();
  pintarCarga();
  pintarPendiente();
  await buscarRutas();
}
abrir().catch((e) => {
  console.log(`[inicio] ${mensaje(e)}`);
  el("vincular").hidden = Boolean(servidor());
  falta("Este equipo no tiene rutas. Toque «Vincular» para bajarlas de Gestivo.");
});

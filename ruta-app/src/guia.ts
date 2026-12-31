import type { Lectura } from "../../src/lib/ruta/lectura-reglas";
import { avanzarEstudio } from "../../src/lib/ruta/estudio-reglas";
import type { Maniobra } from "../../src/lib/ruta/giros-reglas";
import { avanzar, estadoInicial, pantallaDe, prepararGuia, textoDeGiro, type EstadoGuia, type Franja, type GuiaLista, type PasoGuia } from "../../src/lib/ruta/guia-reglas";
import type { PaqueteRuta } from "../../src/lib/ruta/paquete";
import type { RedIndexada } from "../../src/lib/ruta/regreso-reglas";
import { salirse, simulacionInicial, simular, type Simulacion } from "../../src/lib/ruta/simulacion-reglas";
import { despachoCercano } from "../../src/lib/ruta/tiempo-reglas";
import { camaraDe, ETIQUETA_VISTA, VISTAS, type Vista } from "../../src/lib/ruta/vista-reglas";
import { Gps } from "./gps";
import { MapaGuia } from "./mapa-guia";
import { callar, decir } from "./voz";

/** `simulada`: la guía de la calle con un bus inventado. */
export type Modo = "estudio" | "simulada" | "calle";

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const boton = (id: string) => el<HTMLButtonElement>(id);

const DIBUJO_GIRO: Record<Maniobra, string> = {
  izquierda: "M20 21 V13 a4 4 0 0 0 -4 -4 H5 M10 4 L5 9 L10 14",
  derecha: "M4 21 V13 a4 4 0 0 1 4 -4 H19 M14 4 L19 9 L14 14",
  leve_izquierda: "M16 21 V13 L7 5 M7 12 V5 H14",
  leve_derecha: "M8 21 V13 L17 5 M17 12 V5 H10",
  retorno: "M19 21 V10 a6 6 0 0 0 -12 0 V17 M3 13 L7 17 L11 13",
  glorieta: "M12 21 V17 M12 17 a5.5 5.5 0 1 1 5.5 -5.5 M14 9 L17.5 12.5 L21 9",
};
const ICONO: Record<string, string> = {
  pausar: "M8 5 V19 M16 5 V19", andar: "M7 4 L19 12 L7 20 Z", devolver: "M4 12 a8 8 0 1 0 3 -6.2 M7 2 V6 H11", ritmo: "M5 6 L11 12 L5 18 M13 6 L19 12 L13 18",
  salirse: "M12 21 V14 M12 14 C12 9 6 10 6 4 M3 7 L6 4 L9 7 M12 14 C12 10 16 9 18 7", debil: "M5 20 V16 M10 20 V12 M15 20 V8 M20 20 V4 M3 3 L21 21",
  hoja: "M5 4 H19 V20 H5 Z M9 9 H15 M9 13 H15", vista: "M12 3 L21 8 L12 13 L3 8 Z M3 13 L12 18 L21 13", voz: "M4 9 H8 L13 5 V19 L8 15 H4 Z M16 9 a4 4 0 0 1 0 6 M18.5 6.5 a8 8 0 0 1 0 11",
  mudo: "M4 9 H8 L13 5 V19 L8 15 H4 Z M17 9 L22 15 M22 9 L17 15", terminar: "M6 6 H18 V18 H6 Z",
};
function rotulo(id: string, icono: string, texto: string) {
  const b = boton(id);
  if (b.dataset.rotulo === icono + texto) return;
  b.dataset.rotulo = icono + texto;
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONO[icono]}"/></svg>`;
  b.append(Object.assign(document.createElement("span"), { textContent: texto }));
}
const COLOR_FRANJA: Record<Franja["tipo"], string> = {
  fuera: "#C4221F", peligro: "#C4221F", marcacion: "#111827", advertencia: "#A14A04", recomendacion: "#4338CA", info: "#374151",
};
const ETIQUETA_TIEMPO = { a_tiempo: "a tiempo", tarde: "tarde", adelantado: "adelantado" } as const;
/** «ritmo» en localStorage: más rápido, para recorrer una ruta entera en una prueba. */
const RITMOS = [1, 2, 4, ...[Number(localStorage.getItem("ritmo"))].filter((x) => x > 4)];
const GUARDAR_MS = 5000;
/** El reloj de la tableta está mal si se aparta más que esto del GPS. */
const RELOJ_MAL_MS = 120_000;
const PASO_ESTUDIO_MS = 200;
const DEVOLVER_M = 240;
const VISTO_M = 100;
/** Con el bus andando solo responde «Terminar». */
const KPH_BLOQUEO = 5;
const SIN_LECTURAS_MS = 5000;
const CLAVE_VISTA = "vista";

const km = (m: number) => (m / 1000).toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const distancia = (m: number) => (m >= 1000 ? `${km(m)} km` : `${Math.round(m / 10) * 10} m`);

export interface OpcionesRecorrido {
  paquete: PaqueteRuta;
  modo: Modo;
  llueve: boolean;
  /** Hora de la cartulina, «04:50». */
  hora: string | null;
  /** Donde iba, si se cerró la app en la mitad. */
  desde: EstadoGuia | null;
  /** Se llama cada tanto en la calle, para poder seguir si la app se cierra. */
  guardar: (e: EstadoGuia) => void;
  /** Cada lectura del GPS en la calle, para el recorrido de la práctica. */
  leido: (l: Lectura, p: PasoGuia) => void;
  red: RedIndexada | null;
  medio: (id: string) => string | null;
  /** `vistoM`: en estudio, los metros que repasó sin contar lo que se saltó. */
  alTerminar: (e: EstadoGuia, g: GuiaLista, vistoM: number) => void;
}

/** Un recorrido en pantalla, desde que se abre hasta que se termina. */
export class Recorrido {
  private g: GuiaLista;
  private estado: EstadoGuia;
  private sim: Simulacion;
  private mapa!: MapaGuia;
  private andando = false;
  private ritmo = 1;
  private conVoz = true;
  private vista: Vista;
  private reloj: number | undefined;
  private ultimaLectura = 0;
  private guardadoA = 0;
  private relojVisto = false;
  private cerrado = false;
  private quitarGps: (() => void) | null = null;
  /** Pedazos de VISTO_M que se vieron en estudio. */
  private vistos = new Set<number>();

  private constructor(private o: OpcionesRecorrido) {
    this.g = this.preparar(Date.now());
    this.estado = o.desde ?? estadoInicial(this.g, o.modo === "estudio" ? 0 : null);
    this.sim = simulacionInicial(this.g.opciones.despachoT ?? Date.now());
    const guardada = localStorage.getItem(CLAVE_VISTA) as Vista | null;
    this.vista = guardada && VISTAS.includes(guardada) ? guardada : "inclinada";
  }

  private preparar(ahora: number): GuiaLista {
    const { paquete, modo, llueve, hora, red } = this.o;
    return prepararGuia(paquete, { modo: modo === "estudio" ? "estudio" : "calle", llueve, despachoT: hora ? despachoCercano(hora, ahora) : null, red });
  }

  /** La hora de la cartulina es de «hoy», y hoy lo dicen los satélites, no el reloj de la tableta. */
  private revisarReloj(horaGps: number) {
    if (this.relojVisto) return;
    this.relojVisto = true;
    if (this.o.desde || Math.abs(horaGps - Date.now()) < RELOJ_MAL_MS) return;
    this.g = this.preparar(horaGps);
    this.estado = { ...this.estado, despachoT: this.g.opciones.despachoT };
  }

  static async abrir(o: OpcionesRecorrido): Promise<Recorrido> {
    const r = new Recorrido(o);
    r.botones();
    r.pintar(0);
    r.mapa = await MapaGuia.abrir("mapa", r.g.linea, o.paquete);
    r.pintar(0);
    if (o.modo === "calle") {
      try {
        await r.abrirGps();
      } catch (e) {
        r.cerrar();
        throw e;
      }
    } else r.andar(true);
    return r;
  }

  private async abrirGps() {
    this.andando = true;
    const lectura = await Gps.addListener("lectura", (l) => {
      this.ultimaLectura = performance.now();
      this.revisarReloj(l.horaGps);
      this.recibir({ t: l.horaGps, punto: [l.lon, l.lat], precisionM: l.precisionM, kph: l.velocidadMs == null ? null : l.velocidadMs * 3.6, rumbo: l.rumbo }, 1000);
    });
    this.quitarGps = () => {
      void lectura.remove();
      void Gps.detener();
    };
    await Gps.iniciar();
    this.reloj = window.setInterval(() => this.avisoGps(), 1000);
  }

  private andar(si: boolean) {
    this.andando = si;
    clearInterval(this.reloj);
    if (!si) callar();
    else {
      el("pausa").hidden = true;
      const estudio = this.o.modo === "estudio";
      // Más rápido: en la calle simulada las lecturas llegan más seguidas.
      const cada = estudio ? PASO_ESTUDIO_MS : 1000 / this.ritmo;
      this.reloj = window.setInterval(() => {
        if (estudio) this.recibirPaso(avanzarEstudio(this.g, this.estado, PASO_ESTUDIO_MS * this.ritmo, this.ritmo), cada);
        else {
          const { sim, lectura } = simular(this.g, this.sim, this.estado);
          this.sim = sim;
          this.recibir(lectura, cada);
        }
      }, cada);
    }
    this.rotulos();
  }

  private recibir(l: Lectura, ms: number) {
    if (this.cerrado) return;
    const p = avanzar(this.g, this.estado, l, this.ritmo);
    if (this.o.modo === "calle") this.o.leido(l, p);
    this.recibirPaso(p, ms);
  }

  private recibirPaso(p: PasoGuia, ms: number) {
    if (this.cerrado) return;
    if (this.o.modo === "estudio") for (let k = Math.floor(this.estado.avanceM / VISTO_M); k * VISTO_M < p.estado.avanceM; k++) this.vistos.add(k);
    this.estado = p.estado;
    this.pintar(ms);
    if (p.voz && this.conVoz) void decir(p.voz.texto, p.voz.audio ? this.o.medio(p.voz.audio) : null).then((sono) => (el("voz-aviso").hidden = sono));
    if (this.o.modo === "calle" && p.estado.fase !== "buscando" && performance.now() - this.guardadoA > GUARDAR_MS) {
      this.guardadoA = performance.now();
      this.o.guardar(p.estado);
    }
    if (p.estado.fase === "terminada") {
      this.terminar(false);
      return;
    }
    if (p.pausa) this.parar();
  }

  /** En estudio se detiene en los relojes y en los sitios con foto, para mirarlos. */
  private parar() {
    this.andando = false;
    clearInterval(this.reloj);
    const { franja, fotos } = pantallaDe(this.g, this.estado);
    const foto = fotos.map(this.o.medio).find(Boolean);
    el("pausa").classList.toggle("con-foto", Boolean(foto));
    const img = el<HTMLImageElement>("pausa-foto");
    img.hidden = !foto;
    img.onerror = () => {
      img.hidden = true;
      el("pausa").classList.remove("con-foto");
    };
    if (foto) img.src = foto;
    el("pausa-texto").textContent = franja?.texto ?? "";
    el("pausa").hidden = false;
    this.rotulos();
  }

  /** Para mirar la hoja de ruta sin que el bus siga; devuelve cómo reanudar. */
  pausar(): () => void {
    if (this.o.modo === "calle" || !this.andando) return () => {};
    this.andar(false);
    return () => {
      if (!this.cerrado) this.andar(true);
    };
  }

  saltar(m: number) {
    if (this.o.modo !== "estudio") return;
    callar();
    el("pausa").hidden = true;
    this.estado = estadoInicial(this.g, Math.min(Math.max(0, m), this.o.paquete.longitudM - 50));
    this.pintar(0);
    this.andar(this.andando);
  }

  private pintar(ms: number) {
    const { estado: e, g } = this;
    const p = pantallaDe(g, e);
    const giro = p.giro;
    el("giro-icono").toggleAttribute("hidden", !giro);
    if (giro) el("giro-icono").querySelector("path")!.setAttribute("d", DIBUJO_GIRO[giro.maniobra]);
    el("giro-distancia").textContent = !giro ? "" : giro.faltaM > 15 ? distancia(giro.faltaM) : "Ahora";
    el("giro-texto").textContent = giro
      ? textoDeGiro(giro, null)
      : p.hacia ? `La ruta queda a ${distancia(p.hacia.distanciaM)}` : e.fase === "buscando" ? "Buscando la ruta" : "Siga por la ruta";
    el("arriba").classList.toggle("fuera", e.fase === "fuera");
    el("ruta-km").textContent = `km ${km(e.avanceM)} de ${km(this.o.paquete.longitudM)}`;

    el("limite").textContent = p.limiteKph == null ? "–" : String(p.limiteKph);
    el("kph").textContent = e.kph == null ? "–" : String(Math.round(e.kph));
    el("velocidad").classList.toggle("excede", p.excede);

    el<HTMLProgressElement>("progreso").value = e.avanceM / this.o.paquete.longitudM;
    el("proximo-reloj").hidden = !p.proximo;
    if (p.proximo) {
      el("proximo-nombre").textContent = p.proximo.punto.nombre;
      el("proximo-dato").textContent = `Marcación ${p.proximo.punto.orden} de ${this.o.paquete.puntos.length} · ${distancia(p.proximo.faltaM)}${p.proximo.minuto == null ? "" : ` · minuto\u00a0${p.proximo.minuto}`}`;
    }
    const t = p.tiempo;
    el("tiempo").textContent = !t ? "" : t.estado === "a_tiempo" ? "Va a tiempo" : `Va ${Math.abs(t.difMin)} min ${ETIQUETA_TIEMPO[t.estado]}`;
    el("tiempo").className = t?.estado ?? "";

    const foto = p.fotos.map(this.o.medio).find(Boolean) ?? null;
    const img = el<HTMLImageElement>("foto");
    if (img.dataset.foto !== (foto ?? "")) {
      img.dataset.foto = foto ?? "";
      img.hidden = !foto;
      if (foto) img.src = foto;
    }

    el("franja").style.background = p.franja ? COLOR_FRANJA[p.franja.tipo] : "";
    el("franja").classList.toggle("vacia", !p.franja);
    el("franja-texto").textContent = p.franja?.texto ?? "";
    el("franja-otros").textContent = p.otros.join(" · ");
    this.avisoGps();
    if (this.o.modo === "simulada") {
      const { camino, debilHastaT, t } = this.sim;
      boton("salirse").disabled = camino != null;
      if (camino) rotulo("salirse", "salirse", e.fase === "fuera" ? "Volviendo" : "Ya se sale");
      else if (ms > 0) rotulo("salirse", "salirse", "Salirse");
      boton("debil").disabled = t < debilHastaT;
    }

    if (this.mapa) {
      const donde = e.posicion ?? g.linea.coords[0];
      this.mapa.mover(donde, e.rumbo, camaraDe(this.vista, { kph: e.kph, rumbo: e.rumbo, faltaGiroM: giro?.faltaM ?? null }), ms);
      this.mapa.avance(e.avanceM);
      this.mapa.volver(e.regreso);
    }
    if (this.o.modo === "calle") {
      const quieto = (e.kph ?? 0) <= KPH_BLOQUEO;
      for (const id of ["hoja-guia", "vista", "silencio"]) boton(id).disabled = !quieto;
    }
  }

  private avisoGps() {
    const sin = this.o.modo === "calle" && performance.now() - this.ultimaLectura > SIN_LECTURAS_MS;
    const texto = sin ? "Sin señal de GPS" : this.estado.gpsDebil ? "GPS débil" : "";
    el("gps-aviso").hidden = !texto;
    el("gps-aviso").textContent = texto;
  }

  private rotulos() {
    rotulo("andar", this.andando ? "pausar" : "andar", this.andando ? "Pausar" : "Andar");
    rotulo("ritmo", "ritmo", `${this.ritmo}×`);
    rotulo("vista", "vista", ETIQUETA_VISTA[this.vista]);
    rotulo("silencio", this.conVoz ? "voz" : "mudo", this.conVoz ? "Con voz" : "Sin voz");
  }

  private botones() {
    const { modo } = this.o;
    rotulo("devolver", "devolver", "Devolver");
    rotulo("salirse", "salirse", "Salirse");
    rotulo("debil", "debil", "Señal débil");
    rotulo("hoja-guia", "hoja", "Hoja");
    rotulo("terminar", "terminar", "Terminar");
    el("voz-aviso").hidden = true;
    const foto = el<HTMLImageElement>("foto");
    delete foto.dataset.foto;
    foto.onerror = () => (foto.hidden = true);
    boton("andar").hidden = boton("ritmo").hidden = modo === "calle";
    boton("devolver").hidden = modo !== "estudio";
    boton("salirse").hidden = boton("debil").hidden = modo !== "simulada";
    boton("andar").onclick = () => this.andar(!this.andando);
    boton("seguir").onclick = () => this.andar(true);
    boton("devolver").onclick = () => this.saltar(this.estado.avanceM - DEVOLVER_M);
    boton("ritmo").onclick = () => {
      this.ritmo = RITMOS[(RITMOS.indexOf(this.ritmo) + 1) % RITMOS.length];
      if (this.andando) this.andar(true);
      this.rotulos();
    };
    boton("salirse").onclick = () => {
      const s = this.o.red && this.estado.fase === "en_ruta" ? salirse(this.sim, this.o.red, this.g.linea) : null;
      if (s) this.sim = s;
      else if (!this.sim.camino) rotulo("salirse", "salirse", "Sin cruce");
      this.pintar(0);
    };
    boton("debil").onclick = () => (this.sim = { ...this.sim, debilHastaT: this.sim.t + 20_000 });
    boton("vista").onclick = () => {
      this.vista = VISTAS[(VISTAS.indexOf(this.vista) + 1) % VISTAS.length];
      localStorage.setItem(CLAVE_VISTA, this.vista);
      this.rotulos();
      this.pintar(300);
    };
    boton("silencio").onclick = () => {
      this.conVoz = !this.conVoz;
      if (!this.conVoz) callar();
      this.rotulos();
    };
    const pregunta = el<HTMLDialogElement>("confirmar");
    boton("terminar").onclick = () => pregunta.showModal();
    boton("confirmar-no").onclick = () => pregunta.close();
    boton("confirmar-si").onclick = () => {
      pregunta.close();
      this.terminar(true);
    };
    el("pausa").hidden = true;
    for (const id of ["hoja-guia", "vista", "silencio"]) boton(id).disabled = false;
    this.rotulos();
  }

  private terminar(callando: boolean) {
    if (this.cerrado) return;
    if (callando) callar();
    this.cerrar();
    this.o.alTerminar(this.estado, this.g, Math.min(this.vistos.size * VISTO_M, this.o.paquete.longitudM));
  }

  private cerrar() {
    this.cerrado = true;
    clearInterval(this.reloj);
    this.quitarGps?.();
    this.mapa?.cerrar();
  }
}

import { test } from "node:test";
import assert from "node:assert/strict";
import type { RolRecobros } from "./recobros";
import {
  avisosRecobros, busesDelDia, destinoCargue, enAlcanceRecobros, ordenarViajes, enRango, esClaveAviso, esDeCajero, estadoCaja, notaCaja, filaBandeja, indicadoresControlCaja,
  pasaAviso, totalAvisos, pasaBusqueda, pasaFiltroRapido, rangoPeriodo,
  type FlotaBus, type GestionVista, type SolicitudVista, type ViajeConductor,
} from "./recobros-vista";

// Datos de prueba sin personas.
const sol = (p: Partial<SolicitudVista> = {}): SolicitudVista => ({
  id: "s1", numero: 1854866, viaje: 2, placa: "TST001", vehiculoCodigo: "1024",
  conductorCedula: "1000000001", conductorNombre: "CONDUCTOR DE PRUEBA", ruta: "D - 6",
  tipo: "camara", origen: "mantenimiento", fechaViaje: "2026-10-17",
  solicitadoAt: "2026-10-22T21:44:00Z", abonoFecha: null, anuladaAt: null, tomadoAt: null,
  estado: "resuelto", resultado: "recobro", resueltoAt: "2026-10-22T21:44:00Z",
  subgerenciaDecision: null, subgerenciaAt: null, valorRecobro: 37_000,
  cobroEstado: null, cobroAt: null, incobrableSolicitadoAt: null, liquidacionMarcadaAt: null,
  motivoSolicitud: null, notaSolicitud: null, solicitadoPorEmail: null, tomadoPorEmail: null, notaCamaras: null,
  resueltoPorEmail: "camara@ejemplo.co", timbradasRegistradora: 89, conteoCamara: 99, diferencia: 10,
  subgerenciaNota: null, subgerenciaPorEmail: null, cobroValor: null, alertas: [],
  ...p,
});
const g = (id: string, fecha: string, resultado: string, extra: Partial<GestionVista> = {}): GestionVista => ({
  id, fecha, createdAt: `${fecha}T15:00:00Z`, resultado, compromisoFecha: null, valorRecibido: null,
  observacion: "x", autorizadoPor: null, usuarioEmail: "cajero@ejemplo.co", rol: "caja", ...extra,
});
/** Reportado desde el inicio del control de Caja (1-dic-2026). */
const ctl = { solicitadoAt: "2026-12-01T14:00:00Z" };
const nombre = (c: string) => ({ notificado: "Se le notificó el recobro", abono_parcial: "Abono parcial" })[c] ?? c;

test("fila de la bandeja: estado, saldo, última gestión y días", () => {
  const gs = [g("a", "2026-10-22", "notificado"), g("b", "2026-10-23", "abono_parcial", { valorRecibido: 10_000 })];
  const f = filaBandeja(sol(), gs, [], nombre, "2026-10-28", "2026-01-01");
  assert.equal(f.estado.estado, "plazo_vencido");
  assert.equal(f.semaforo, "rojo");
  assert.equal(f.recibido, 10_000);
  assert.equal(f.saldo, 27_000);
  assert.equal(f.ultimaGestion?.resultado, "Abono parcial");
  assert.equal(f.diasSinPagar, 5); // 23, 24, 26, 27 y 28
  // Registrado por Mantenimiento antes del control, sin abono: no es de Caja, no hay «sin registro».
  assert.deepEqual(f.diasSinRegistro, []);
  assert.equal(f.sinGestionHoy, false);
  const conAbono = filaBandeja(sol({ origen: "abono_gema" }), gs, [], nombre, "2026-10-28", "2026-01-01");
  assert.deepEqual(conAbono.diasSinRegistro, ["2026-10-24", "2026-10-26", "2026-10-27"]);
  assert.equal(conAbono.sinGestionHoy, true);
  // Registrado por Mantenimiento, sin abono ni reporte de cartulina: no aparece en Recobros ni es de Caja.
  assert.equal(enAlcanceRecobros(f), false);
  assert.equal(enAlcanceRecobros({ origen: "mantenimiento", gemaAbono: 0 }), true);
  assert.equal(enAlcanceRecobros({ origen: "abono_gema", gemaAbono: null }), true);
  assert.equal(estadoCaja(f), null);
  assert.equal(esDeCajero(f), false);
  // Reportado antes del 1-dic-2026: no aparece en Recobros ni es de Caja (decisión del 2-dic).
  const deCartulina = filaBandeja(sol({ origen: "cartulina" }), gs, [], nombre, "2026-10-28", "2026-01-01");
  assert.equal(deCartulina.enControl, false);
  assert.equal(deCartulina.desdeInicio, false);
  assert.equal(enAlcanceRecobros(deCartulina), false);
  assert.equal(enAlcanceRecobros(conAbono), false);
  const abonoDic = filaBandeja(sol({ origen: "abono_gema", solicitadoAt: "2026-12-01T05:00:00Z" }), gs, [], nombre, "2026-12-02");
  assert.equal(enAlcanceRecobros(abonoDic), true);
  const abonoNov = filaBandeja(sol({ origen: "abono_gema", solicitadoAt: "2026-12-01T04:59:00Z" }), gs, [], nombre, "2026-12-02");
  assert.equal(enAlcanceRecobros(abonoNov), false);
  assert.equal(estadoCaja(deCartulina), null);
  assert.equal(esDeCajero(deCartulina), false);
  assert.deepEqual(deCartulina.diasSinRegistro, []);
  assert.equal(deCartulina.sinGestionHoy, false);
  // Sin «sin registro del cajero» para lo que no es de Caja.
  assert.deepEqual(filaBandeja(sol(), gs, [], nombre, "2026-10-28").diasSinRegistro, []);
  assert.deepEqual(filaBandeja(sol({ origen: "abono_gema" }), gs, [], nombre, "2026-10-28", "2026-10-26").diasSinRegistro, ["2026-10-26", "2026-10-27"]);

  // Una corrección aprobada del abono cambia el saldo sin tocar la gestión.
  const c = filaBandeja(sol(), gs, [{ campo: "valor_recibido", gestionId: "b", valorNuevo: "1000", decision: "aprobada" }], nombre, "2026-10-28");
  assert.equal(c.saldo, 36_000);
  const pend = filaBandeja(sol(), gs, [{ campo: "conteo_camara", gestionId: null, valorNuevo: "97", decision: null }], nombre, "2026-10-28");
  assert.equal(pend.correccionesPendientes, 1);
});

test("lo cobrado con el flujo anterior cuenta como recibido", () => {
  const f = filaBandeja(sol({ ...ctl, origen: "cartulina", cobroEstado: "cobrado", cobroValor: 37_000, cobroAt: "2026-10-24T15:00:00Z" }), [], [], nombre, "2026-10-28");
  assert.equal(f.estado.estado, "pagado");
  assert.equal(f.recibido, 37_000);
  assert.equal(f.saldo, 0);
  assert.equal(f.semaforo, "gris");
  assert.equal(f.diasSinPagar, null);
  // Pagado: Caja lo ve como gestionado, para consultar.
  assert.equal(estadoCaja(f), "gestionado");
  assert.equal(esDeCajero(f), true);
  assert.equal(pasaFiltroRapido(f, "gestionados"), true);
  assert.equal(pasaFiltroRapido(f, "por_gestionar"), false);
});

test("filtros rápidos y búsqueda", () => {
  const pendiente = filaBandeja(sol({ estado: "pendiente", resultado: null, resueltoAt: null, origen: "abono_gema", abonoFecha: "2026-10-27" }), [], [], nombre, "2026-10-28");
  assert.equal(pasaFiltroRapido(pendiente, "por_revisar"), true);
  assert.equal(pasaFiltroRapido(pendiente, "sin_gestionar"), false);
  assert.equal(pasaFiltroRapido(pendiente, "todos"), true);
  assert.equal(esDeCajero(pendiente), false);
  assert.equal(estadoCaja(pendiente), null);
  assert.equal(pasaFiltroRapido(pendiente, "por_gestionar"), false);
  assert.equal(pasaBusqueda(pendiente, "prueba"), true);
  assert.equal(pasaBusqueda(pendiente, "1024"), true);
  assert.equal(pasaBusqueda(pendiente, "1854866"), true);
  assert.equal(pasaBusqueda(pendiente, "otro"), false);
});

test("periodos del resumen", () => {
  assert.deepEqual(rangoPeriodo("semana", "2026-10-29"), { desde: "2026-10-26", hasta: "2026-11-01" });
  assert.deepEqual(rangoPeriodo("semana", "2026-11-01"), { desde: "2026-10-26", hasta: "2026-11-01" }); // domingo
  assert.deepEqual(rangoPeriodo("mes", "2026-10-29"), { desde: "2026-10-01", hasta: "2026-10-31" });
  assert.deepEqual(rangoPeriodo("mes_anterior", "2026-01-15"), { desde: "2025-12-01", hasta: "2025-12-31" });
  assert.equal(rangoPeriodo("todo", "2026-10-29"), null);
  assert.equal(enRango("2026-10-17", rangoPeriodo("mes", "2026-10-29")), true);
  assert.equal(enRango("2026-09-30", rangoPeriodo("mes", "2026-10-29")), false);
});

test("avisos por rol: cada quien ve lo que le toca atender", () => {
  const hoy = "2026-10-28";
  const sinRol: RolRecobros = {
    auxiliar: false, mantenimiento: false, directorMantenimiento: false, subgerencia: false,
    caja: false, operativo: false, directora: false,
  };
  const vencido = [g("a", "2026-10-22", "notificado")];
  const filas = [
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "1" }), vencido, [], nombre, hoy),                                   // plazo vencido, sin gestión hoy
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "2" }), [...vencido, g("b", hoy, "no_pago_comprometido")], [], nombre, hoy), // vencido, con gestión hoy
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "3" }), [...vencido, g("c", "2026-10-27", "acuerdo_operativo", { compromisoFecha: "2026-10-31" })], [], nombre, hoy),
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "4", resultado: "sin_conteo", valorRecobro: null }), [], [], nombre, hoy), // decide subgerencia
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "5", estado: "pendiente", resultado: null, resueltoAt: null }), [], [], nombre, hoy), // cámara por revisar
    filaBandeja(sol({ ...ctl, origen: "cartulina", id: "6", incobrableSolicitadoAt: "2026-10-27T15:00:00Z" }), [], [
      { campo: "conteo_camara", gestionId: null, valorNuevo: "97", decision: null },
      { campo: "diferencia", gestionId: null, valorNuevo: "8", decision: null },
    ], nombre, hoy),
  ];
  assert.equal(filas[2].estado.detalle, "acuerdo_vigente");

  assert.deepEqual(avisosRecobros(filas, sinRol), []);
  const caja = avisosRecobros(filas, { ...sinRol, caja: true });
  // 1, 2, 3 y 6 siguen por gestionar aunque tengan gestión hoy (el 4 no está habilitado, el 5 espera la cámara).
  assert.deepEqual(caja.map((a) => [a.clave, a.n]), [["por_gestionar", 4]]);
  assert.equal(caja[0].texto, "4 recobros por gestionar en caja");
  assert.equal(caja[0].href, "/tesoreria/recobros?ver=por_gestionar");
  assert.deepEqual(caja[0].detalle?.map((d) => d.id).sort(), ["1", "2", "3", "6"]);
  assert.equal(caja[0].detalle?.[0].numero, 1854866);
  // Operativo: vencidos sin acuerdo vigente.
  assert.deepEqual(avisosRecobros(filas, { ...sinRol, operativo: true }).map((a) => a.n), [2]);
  assert.deepEqual(avisosRecobros(filas, { ...sinRol, subgerencia: true }).map((a) => a.clave), ["decide_subgerencia"]);
  assert.deepEqual(avisosRecobros(filas, { ...sinRol, directora: true }).map((a) => a.clave), ["incobrable_por_autorizar"]);
  // Las correcciones se cuentan una a una, no por recobro.
  const dir = avisosRecobros(filas, { ...sinRol, directorMantenimiento: true });
  assert.equal(dir[0].texto, "2 correcciones por validar");
  const mant = avisosRecobros(filas, { ...sinRol, mantenimiento: true });
  assert.equal(mant[0].href, "/mantenimiento/camaras/solicitudes");
  assert.equal(totalAvisos(avisosRecobros(filas, { ...sinRol, caja: true, operativo: true })), 6);

  // El filtro `?ver=` de la bandeja usa la misma regla.
  assert.deepEqual(filas.filter((f) => pasaAviso(f, "plazo_vencido")).map((f) => f.id), ["1", "2"]);
  assert.equal(esClaveAviso("correcciones"), true);
  assert.equal(esClaveAviso("cualquiera"), false);
});

test("Caja con abono de GEMA: GEMA manda", () => {
  const hoy = "2026-10-30";
  const conAbono = (p: Partial<SolicitudVista>) =>
    filaBandeja(sol({ origen: "abono_gema", abonoFecha: "2026-10-29", ...p }), [], [], nombre, hoy);
  // Sin revisar: es de Mantenimiento, no de Caja, mientras GEMA lo tenga por gestionar.
  const sinRevisar = conAbono({ estado: "pendiente", resultado: null, resueltoAt: null, gemaAbonoEstado: 0 });
  assert.equal(estadoCaja(sinRevisar), null);
  assert.equal(pasaAviso(sinRevisar, "por_revisar_camara"), true);
  // Ya gestionado en GEMA: no espera la cámara.
  assert.equal(pasaAviso(conAbono({ estado: "pendiente", resultado: null, resueltoAt: null, gemaAbonoEstado: 1 }), "por_revisar_camara"), false);
  // Recobro con el abono por gestionar: por gestionar.
  const recobro = conAbono({ gemaAbonoEstado: 0 });
  assert.equal(estadoCaja(recobro), "por_gestionar");
  assert.equal(notaCaja(recobro), null);
  // Sin recobro, pero el abono sigue por gestionar en GEMA: Caja lo tiene que gestionar allá.
  const normal = conAbono({ resultado: "normalidad_timbradas", valorRecobro: 0, gemaAbonoEstado: 0 });
  assert.equal(normal.estado.estado, "cerrado_sin_cobro");
  assert.equal(estadoCaja(normal), "por_gestionar");
  assert.match(notaCaja(normal) ?? "", /falta gestionar el abono en GEMA/);
  // Gestionado en GEMA = cobrado, aunque Gestivo no tenga pago.
  assert.equal(estadoCaja(conAbono({ gemaAbonoEstado: 1 })), "gestionado");
  assert.equal(estadoCaja(conAbono({ resultado: "normalidad_timbradas", valorRecobro: 0, gemaAbonoEstado: 1 })), "gestionado");
  // Anulado en GEMA o esperando a subgerencia: fuera de Caja.
  assert.equal(estadoCaja(conAbono({ gemaAbonoEstado: 2 })), null);
  assert.equal(estadoCaja(conAbono({ resultado: "sin_conteo", valorRecobro: null, gemaAbonoEstado: 0 })), null);
  // Avisos y filtros usan la misma regla.
  const rol = { auxiliar: false, mantenimiento: false, directorMantenimiento: false, subgerencia: false, caja: true, operativo: false, directora: false };
  const [a] = avisosRecobros([recobro, normal, sinRevisar], rol);
  assert.equal(a.n, 2);
  assert.equal(a.detalle?.find((d) => d.nota)?.nota, "Sin recobro · falta gestionar el abono en GEMA");
  assert.equal(pasaFiltroRapido(normal, "por_gestionar"), true);
});

test("control de Caja desde el 1-dic-2026: cartulina → cámaras → caja", () => {
  const hoy = "2026-12-09";
  const dic = { solicitadoAt: "2026-12-01T14:00:00Z", resueltoAt: "2026-12-02T15:00:00Z", fechaViaje: "2026-11-30" };
  // Reportado por cartulina el 1-dic y confirmado por Cámaras el 2-dic: es de Caja desde ese día.
  const f = filaBandeja(sol({ ...dic, origen: "cartulina" }), [], [], nombre, hoy, "2026-10-29");
  assert.equal(f.enControl, true);
  assert.equal(f.estado.estado, "sin_gestionar");
  assert.equal(estadoCaja(f), "por_gestionar");
  assert.match(notaCaja(f) ?? "", /registre en qué fecha y viaje lo cargó/);
  assert.equal(enAlcanceRecobros(f), true);
  // Sin registro del cajero desde que llegó a Caja (2-dic), nunca antes del inicio del control.
  assert.deepEqual(f.diasSinRegistro, ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-07"]);
  // El 30-nov a las 23:00 de Bogotá ya es 1-dic en UTC: cuenta el día de Bogotá.
  // (Sin revisar todavía: si Cámaras ya lo hubiera confirmado en diciembre, entraría por la confirmación.)
  const borde = filaBandeja(sol({ ...dic, origen: "cartulina", solicitadoAt: "2026-12-01T04:00:00Z", estado: "pendiente", resultado: null, resueltoAt: null }), [], [], nombre, hoy);
  assert.equal(borde.enControl, false);
});

test("Cámaras registra un recobro sin reporte de cartulina: pasa directo a Caja", () => {
  const hoy = "2026-12-04";
  const base = { origen: "mantenimiento" as const, solicitadoAt: "2026-12-01T20:11:15Z", resueltoAt: "2026-12-01T20:11:15Z", fechaViaje: "2026-11-27" };
  const f = filaBandeja(sol(base), [], [], nombre, hoy);
  assert.equal(f.enControl, true);
  assert.equal(f.estado.estado, "sin_gestionar");
  assert.equal(f.estado.habilitadoDesde, "2026-12-01");
  assert.equal(enAlcanceRecobros(f), true);
  assert.equal(estadoCaja(f), "por_gestionar");
  assert.ok(f.diasSinRegistro.length > 0);

  const sinRol: RolRecobros = {
    auxiliar: false, mantenimiento: false, directorMantenimiento: false, subgerencia: false,
    caja: false, operativo: false, directora: false,
  };
  assert.deepEqual(avisosRecobros([f], { ...sinRol, auxiliar: true }), []);
  assert.deepEqual(avisosRecobros([f], { ...sinRol, caja: true }).map((x) => [x.clave, x.n]), [["por_gestionar", 1]]);

  // Lo que Mantenimiento registró antes del 1-dic sigue fuera, como se cerró el 30-oct.
  const viejo = filaBandeja(sol({ origen: "mantenimiento" }), [], [], nombre, hoy);
  assert.equal(enAlcanceRecobros(viejo), false);
  assert.equal(estadoCaja(viejo), null);
});

test("indicadores del control de Caja", () => {
  const hoy = "2026-12-09";
  const dic = { solicitadoAt: "2026-12-01T14:00:00Z", resueltoAt: "2026-12-01T15:00:00Z", origen: "cartulina" as const };
  const filas = [
    filaBandeja(sol({ ...dic, id: "a" }), [], [], nombre, hoy),                                       // sin gestión, atrasado
    filaBandeja(sol({ ...dic, id: "b" }), [g("x", "2026-12-03", "notificado")], [], nombre, hoy),       // con gestión (2 días hábiles)
    filaBandeja(sol({ ...dic, id: "c", cobroEstado: "cobrado", cobroValor: 37_000, cobroAt: "2026-12-05T15:00:00Z" }),
      [g("y", "2026-12-02", "notificado")], [], nombre, hoy),                                          // cobrado el 5-dic
    filaBandeja(sol({ ...dic, id: "d", origen: "mantenimiento", solicitadoAt: "2026-12-04T14:00:00Z", resueltoAt: "2026-12-04T14:00:00Z" }),
      [], [], nombre, hoy),                                                                              // de Cámaras, sin gestión, atrasado
    filaBandeja(sol({ id: "e", origen: "cartulina" }), [], [], nombre, hoy),                           // anterior al control
  ];
  const c = indicadoresControlCaja(filas, hoy);
  assert.equal(c.porGestionar, 3);
  assert.equal(c.valorPorCobrar, 111_000);
  assert.equal(c.sinNingunaGestion, 2);
  assert.equal(c.atrasados, 2);
  assert.equal(c.cobrados, 1);
  assert.equal(c.valorCobrado, 37_000);
  assert.equal(c.diasPrimeraGestion, 1.5);  // b: 1→3 dic = 2; c: 1→2 dic = 1
  assert.equal(c.diasAlCobro, 4);           // c: 1→5 dic
});

test("reabierto para Caja: reportado el 30-nov, entra a Caja desde caja_desde", () => {
  const hoy = "2026-12-07";
  // Reportado el 30-nov, confirmado por Cámaras el 1-dic, reabierto por Tesorería el 3-dic.
  const s = sol({ origen: "cartulina", solicitadoAt: "2026-11-30T22:18:00Z", resueltoAt: "2026-12-02T00:31:00Z", cajaDesde: "2026-12-03" });
  const f = filaBandeja(s, [], [], nombre, hoy, "2026-11-01");
  assert.equal(f.enControl, true);
  assert.equal(f.desdeInicio, true);
  assert.equal(enAlcanceRecobros(f), true);
  assert.equal(estadoCaja(f), "por_gestionar");
  // Los días sin registro cuentan desde que llegó a Caja, no desde el 1-dic.
  assert.deepEqual(f.diasSinRegistro.filter((d) => d < "2026-12-03"), []);
  // El atraso cuenta desde el 3-dic, no desde que Cámaras lo confirmó (1-dic):
  // el 4-dic lleva 1 día hábil (desde el 1-dic serían 3 y ya saldría atrasado).
  const el4 = filaBandeja(s, [], [], nombre, "2026-12-04", "2026-11-01");
  assert.equal(indicadoresControlCaja([el4], "2026-12-04").atrasados, 0);
  assert.equal(indicadoresControlCaja([f], hoy).atrasados, 1);
  // Con cierre manual y sin la marca sigue fuera, como los otros cerrados el 2-dic.
  const sinMarca = filaBandeja({ ...s, cajaDesde: null, cobroEstado: "cierre_manual", cobroAt: "2026-12-02T19:00:00Z" }, [], [], nombre, hoy, "2026-11-01");
  assert.equal(enAlcanceRecobros(sinMarca), false);
});

test("previo al 1-dic que Cámaras confirma en diciembre: entra a Caja ese día", () => {
  const hoy = "2026-12-04";
  // Reportado el 30-nov, todavía sin revisar: fuera.
  const pendiente = sol({ origen: "cartulina", solicitadoAt: "2026-11-30T22:22:00Z", estado: "pendiente", resultado: null, resueltoAt: null });
  assert.equal(enAlcanceRecobros(filaBandeja(pendiente, [], [], nombre, hoy, "2026-11-01")), false);
  // Cámaras lo confirma como recobro el 3-dic: entra, por gestionar, desde el 3-dic.
  const conf = filaBandeja({ ...pendiente, estado: "resuelto", resultado: "recobro", resueltoAt: "2026-12-03T15:00:00Z" },
    [], [], nombre, hoy, "2026-11-01");
  assert.equal(conf.enControl, true);
  assert.equal(enAlcanceRecobros(conf), true);
  assert.equal(estadoCaja(conf), "por_gestionar");
  assert.deepEqual(conf.diasSinRegistro.filter((d) => d < "2026-12-03"), []);
  // Normalidad: nada que cobrar, sigue fuera.
  const normal = filaBandeja({ ...pendiente, estado: "resuelto", resultado: "normalidad_timbradas", resueltoAt: "2026-12-03T15:00:00Z" },
    [], [], nombre, hoy, "2026-11-01");
  assert.equal(enAlcanceRecobros(normal), false);
  // Con cierre manual no vuelve solo, aunque Cámaras lo confirmara en diciembre.
  const cerrado = filaBandeja({ ...pendiente, estado: "resuelto", resultado: "recobro", resueltoAt: "2026-12-01T17:00:00Z",
    cobroEstado: "cierre_manual", cobroAt: "2026-12-02T19:00:00Z" }, [], [], nombre, hoy, "2026-11-01");
  assert.equal(enAlcanceRecobros(cerrado), false);
  // Confirmado antes del 1-dic: fuera, como estaba.
  const viejo = filaBandeja({ ...pendiente, estado: "resuelto", resultado: "recobro", resueltoAt: "2026-11-30T23:00:00Z" },
    [], [], nombre, hoy, "2026-11-01");
  assert.equal(enAlcanceRecobros(viejo), false);
});

test("cierre manual: cerrado sin cobro, fuera de Caja y con su texto", () => {
  const hoy = "2026-12-03";
  const f = filaBandeja(sol({ origen: "cartulina", cobroEstado: "cierre_manual", cobroAt: "2026-12-02T19:00:00Z" }), [], [], nombre, hoy);
  assert.equal(f.estado.estado, "cerrado_sin_cobro");
  assert.equal(f.estado.motivoCierre, "cierre_manual");
  assert.equal(f.estado.desde, "2026-12-02");
  assert.equal(f.textoEstado, "Cierre manual");
  assert.equal(f.semaforo, "gris");
  assert.equal(estadoCaja(f), null);
  assert.deepEqual(f.diasSinRegistro, []);
});

// ── Cargado a otro viaje: buseta y viajes del conductor ─────────────────────

const vj = (p: Partial<ViajeConductor>): ViajeConductor => ({
  numero: 1, fecha: "2026-12-03", codigo: "1024", placa: "TST001", viaje: 1, hora: "05:00", ruta: "D - 6", ...p,
});

test("ordenarViajes: por fecha y hora; sin hora al final del día", () => {
  const r = ordenarViajes([
    vj({ numero: 3, hora: null }), vj({ numero: 2, hora: "09:40" }), vj({ numero: 1, hora: "05:10" }), vj({ numero: 9, fecha: "2026-12-02", hora: "15:00" }),
  ]);
  assert.deepEqual(r.map((v) => v.numero), [9, 1, 2, 3]);
});

test("busesDelDia: agrupa por buseta en el orden de uso y cuenta viajes", () => {
  const r = busesDelDia([
    vj({ numero: 4, codigo: "1030", placa: "TST030", hora: "11:00" }),
    vj({ numero: 1, hora: "05:00" }), vj({ numero: 2, hora: "07:00" }),
  ]);
  assert.deepEqual(r, [
    { codigo: "1024", placa: "TST001", viajes: 2 },
    { codigo: "1030", placa: "TST030", viajes: 1 },
  ]);
  assert.deepEqual(busesDelDia([]), []);
});
// ── Regla de la buseta del cargue (3-dic-2026) ──────────────────────────────

const flota: Record<string, FlotaBus> = {
  "1": { flota: "AFILIADO", propietario: "P1" },
  "2": { flota: "AFILIADO", propietario: "P1" },
  "3": { flota: "AFILIADO", propietario: "P2" },
  "7": { flota: "EMPRESA", propietario: "E1" },
  "8": { flota: "EMPRESA", propietario: "E2" },
  "9": { flota: null, propietario: null },
};
const destino = (origen: string | null, d: string | null, enMismoBus = false) => destinoCargue({ origen, destino: d, flota, enMismoBus });

test("destinoCargue: la misma buseta siempre se permite", () => {
  assert.deepEqual(destino("1", "1", true), { ok: true, regla: "mismo_bus" });
  assert.deepEqual(destino("9", "9"), { ok: true, regla: "mismo_bus" });
});

test("destinoCargue: si ese día trabajó en la buseta del recobro, solo esa", () => {
  const r = destino("1", "2", true);
  assert.equal(r.ok, false);
});

test("destinoCargue: otra buseta del mismo afiliado sí, de otro afiliado o de la empresa no", () => {
  assert.deepEqual(destino("1", "2"), { ok: true, regla: "mismo_afiliado" });
  assert.equal(destino("1", "3").ok, false);
  assert.equal(destino("1", "7").ok, false);
});

test("destinoCargue: buseta de la empresa a cualquier otra de la empresa", () => {
  assert.deepEqual(destino("7", "8"), { ok: true, regla: "empresa" });
  assert.equal(destino("7", "1").ok, false);
});

test("destinoCargue: sin flota en el maestro o sin buseta, no se permite", () => {
  assert.equal(destino("9", "1").ok, false);
  assert.equal(destino("1", "9").ok, false);
  assert.equal(destino("1", "404").ok, false);
  assert.equal(destino(null, "1").ok, false);
  assert.equal(destino("1", null).ok, false);
  assert.equal(destinoCargue({ origen: "1", destino: "2", flota: { ...flota, "2": { flota: "AFILIADO", propietario: null } }, enMismoBus: false }).ok, false);
});
import { redirect } from "next/navigation";
import { HandCoins } from "lucide-react";
import { getCurrentPermissions } from "@/lib/permissions";
import { MODULE_HOME } from "@/lib/permissions-shared";
import { PageHeader } from "@/components/layout/page-header";
import { hoyBogota } from "@/lib/operativo/constants";
import {
  getConductoresRetirados, getDatosDeViajes, getDatosRecobros, getFlotaBuses, getUltimoViajeConductores, getViajesConductorPorDia,
} from "@/lib/tesoreria/recobros-data";
import { sumarDias } from "@/lib/tesoreria/calendario-pago";
import { ESTADOS_CAJERO } from "@/lib/tesoreria/recobros";
import { avisosRecobros, diasParaViajes, enAlcanceRecobros, esClaveAviso, esDeCajero, filaBandeja, type FilaBandeja } from "@/lib/tesoreria/recobros-vista";
import { rolAvisosRecobros, rolRecobros } from "@/lib/tesoreria/recobros-acceso";
import { refrescarRecobrosDelDia } from "@/lib/gema/recobros-al-dia";
import { ultimaActualizacionDespacho } from "@/lib/gema/despacho-al-dia";
import { RecobrosClient } from "./recobros-client";

export const dynamic = "force-dynamic";
// El refresco de GEMA al abrir puede tardar unos segundos.
export const maxDuration = 60;

/**
 * Tesorería · Recobros: una sola página para seguir cada recobro de
 * principio a fin (requerimiento de Tesorería del 28-oct-2026). Resumen del
 * periodo, flujo de estados, bandeja con semáforo, detalle con la línea de
 * tiempo y rankings de conductores y busetas. El cajero sin otro rol solo ve
 * los recobros por cobrar. En el detalle, cada rol tiene sus acciones:
 * gestión diaria y pago (caja), instrucción (Operativo), cobrar o no cobrar
 * sin conteo (subgerencia), correcciones (las valida el director de
 * Mantenimiento), incobrable y liquidación definitiva (directora).
 */
export default async function RecobrosPage({
  searchParams,
}: {
  searchParams: Promise<{ ver?: string }>;
}) {
  const perms = await getCurrentPermissions();
  const rol = rolRecobros(perms);
  if (!rol.ve) redirect(perms.modules[0] ? (MODULE_HOME[perms.modules[0]] ?? "/login") : "/login");

  // Nunca lanza: si GEMA falla se muestra lo guardado con el aviso.
  const refresco = await refrescarRecobrosDelDia();
  const hoy = hoyBogota();
  const datos = await getDatosRecobros();
  const nombres = new Map(datos.catalogo.map((c) => [c.clave, c.nombre]));
  const nombreResultado = (clave: string) => nombres.get(clave) ?? clave;

  let filas: FilaBandeja[] = datos.recobros
    .map((s) => filaBandeja(s, datos.gestiones.get(s.id) ?? [], datos.correcciones.get(s.id) ?? [], nombreResultado, hoy))
    .filter(enAlcanceRecobros);
  const avisos = avisosRecobros(filas, await rolAvisosRecobros(perms));
  if (rol.soloCajero) filas = filas.filter(esDeCajero);
  const { ver } = await searchParams;

  // «No vino a trabajar» frente al despacho de GEMA de ese día (y el de hoy, para el cajero).
  // La cédula sale del viaje del recobro en GEMA: los de Revisión cartulina
  // guardan el código del conductor en conductor_cedula.
  const conDias = filas.filter((f) => f.conductorCedula && diasParaViajes(f, hoy).length);
  const datosViaje = await getDatosDeViajes(conDias.map((f) => f.numero));
  const ced = (f: FilaBandeja) => datosViaje.get(f.numero)?.cedula ?? f.conductorCedula!;
  // Conductores retirados con recobros por cobrar: su saldo va a la liquidación
  // definitiva. Se pasa lo guardado en conductor_cedula, que es lo que compara la bandeja.
  const porCobrar = conDias.filter((f) => ESTADOS_CAJERO.has(f.estado.estado));
  const cedRetiradas = new Set(await getConductoresRetirados(porCobrar.map(ced)));
  const retirados = porCobrar.filter((f) => cedRetiradas.has(ced(f))).map((f) => f.conductorCedula!);
  const viajes = await getViajesConductorPorDia(
    conDias.flatMap((f) => diasParaViajes(f, hoy).map((fecha) => ({ cedula: ced(f), fecha }))),
  );
  // «Cargado a otro viaje» (por cobrar sin abono): en qué buseta trabaja hoy el
  // conductor, o la última en que trabajó en la semana si hoy no tiene viajes.
  const conCargue = (f: FilaBandeja) => ESTADOS_CAJERO.has(f.estado.estado) && f.gemaAbono == null;
  const sinViajesHoy = conDias.filter((f) => conCargue(f) && !viajes.get(`${ced(f)}|${hoy}`)?.length).map(ced);
  const [ultimos, despachoAt] = await Promise.all([
    getUltimoViajeConductores(sinViajesHoy, sumarDias(hoy, -7), sumarDias(hoy, -1)),
    ultimaActualizacionDespacho(),
  ]);
  // Buseta del recobro (la guardada o la de su viaje en GEMA) y flota de las
  // busetas en juego: la lista marca a cuáles se puede cargar.
  const origen = (f: FilaBandeja) => f.vehiculoCodigo?.trim() || datosViaje.get(f.numero)?.codigo || null;
  const conCargueFilas = conDias.filter(conCargue);
  const flota = await getFlotaBuses(conCargueFilas.flatMap((f) => [
    origen(f), ...(viajes.get(`${ced(f)}|${hoy}`) ?? []).map((v) => v.codigo), ultimos.get(ced(f))?.codigo,
  ]));
  filas = filas.map((f) => {
    const dias = f.conductorCedula ? diasParaViajes(f, hoy) : [];
    if (!dias.length) return f;
    const c = ced(f);
    const viajesHoy = viajes.get(`${c}|${hoy}`) ?? [];
    const ultimoViaje = viajesHoy.length ? null : ultimos.get(c) ?? null;
    const codigos = [origen(f), ...viajesHoy.map((v) => v.codigo), ultimoViaje?.codigo];
    return {
      ...f,
      viajesDelDia: Object.fromEntries(dias.map((d) => [d, viajes.get(`${c}|${d}`)?.length ?? 0])),
      ...(conCargue(f) ? {
        viajesHoy, ultimoViaje, despachoAt, busRecobro: origen(f),
        flotaBuses: Object.fromEntries(codigos.flatMap((k) => (k && flota.has(k) ? [[k, flota.get(k)!]] : []))),
      } : {}),
    };
  });

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <PageHeader
        titulo="Recobros"
        icono={HandCoins}
        descripcion="Cada recobro de la solicitud al pago: revisión, decisión de subgerencia, gestión diaria de caja y rankings."
      />
      <RecobrosClient
        filas={filas}
        catalogo={datos.catalogo}
        acciones={rol.acciones}
        retirados={retirados}
        hoy={hoy}
        disponible={datos.disponible}
        soloCajero={rol.soloCajero}
        actualizadoAt={refresco.actualizadoAt}
        errorGema={refresco.error ?? null}
        avisos={avisos}
        verInicial={esClaveAviso(ver) ? ver : null}
      />
    </div>
  );
}

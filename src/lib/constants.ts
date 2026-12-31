import {
  LayoutDashboard, GraduationCap, HandCoins, Gavel, HardHat, Briefcase, Users, UsersRound, FileText,
  Webhook, Settings, Calendar, CircleCheck, Clock, MapPin, TabletSmartphone,
  Banknote, Heart, Sun, CalendarOff, Fingerprint, TriangleAlert,
  Truck, BarChart3, DatabaseZap, Building2, Route,
  Siren, FilePlus, ClipboardList, Megaphone, KeyRound,
  Calculator, ReceiptText, TrendingUp, Wrench, Flame, Gauge, Timer, Scale, Satellite,
  MessageCircle, Bus, CalendarClock, ClipboardPlus, BadgeDollarSign, Activity, HeartPulse,
  Landmark, Coins, MinusCircle, ClipboardCheck, LineChart, Cctv, Fuel, HeartHandshake, MessageSquareText, Tv,
  Stethoscope, Receipt, NotebookPen, type LucideIcon,
} from "lucide-react";

export type NavLeaf = {
  label: string;
  href: string;
  icon: LucideIcon;
  /**
   * Subtítulo dentro del grupo. El menú lo pinta sobre la primera opción de
   * cada tramo con la misma sección, así que las opciones de una sección van
   * seguidas. Sin sección = parte principal del grupo.
   */
  seccion?: string;
  /** Solo existe en la base de desarrollo (GESTIVO_ENTORNO=desarrollo): fuera de ella no sale en el menú ni en el buscador. */
  soloDesarrollo?: boolean;
};
export type NavLink = { kind: "link"; label: string; href: string; icon: LucideIcon };
export type NavGroup = {
  kind: "group";
  key: string;
  label: string;
  icon: LucideIcon;
  items: NavLeaf[];
};
export type NavEntry = NavLink | NavGroup;

// Árbol de navegación de dos niveles.
// Los "group" despliegan sus items en línea (o en un popover cuando el menú
// está contraído a iconos). Ojo: en el modo de iconos no hay texto, así que
// dos entradas vecinas no deben compartir icono.
//
// Arriba solo quedan las cuatro áreas de la empresa (Financiera, Operativo,
// Mantenimiento y Recursos Humanos) más el Dashboard y la Configuración. Los
// demás módulos van dentro de su área como una sección del grupo. Los permisos
// no cambian: cada opción se sigue filtrando por su href, así que quien solo
// tiene un módulo ve el grupo de su área con esas opciones y nada más.
export const NAV_TREE: NavEntry[] = [
  { kind: "link", label: "Dashboard", href: "/", icon: LayoutDashboard },
  // Financiera: el departamento entero en un solo grupo. Dentro conviven
  // Gestión Resultado Flota (módulo `financiera`), los devengados de Tesorería
  // (módulo `tesoreria`) y la liquidación y producción de conductores (tres
  // módulos propios). Siguen siendo módulos distintos de permisos.
  // Las etiquetas se quedan cortas a propósito: la barra corta a unos 17
  // caracteres. «Parámetros» y «Auditoría» son los de devengados y no chocan
  // con las pestañas del mismo nombre de Gestión Resultado Flota, que no están
  // en el menú. Lo que no cabe se lee al pasar el mouse.
  {
    kind: "group",
    key: "financiera",
    label: "Financiera",
    icon: Landmark,
    items: [
      { label: "Gestión Resultado Flota", href: "/financiera/flota", icon: TrendingUp },
      { label: "Caja de devengados", href: "/tesoreria/devengados", icon: Banknote, seccion: "Tesorería" },
      { label: "Análisis quincenal", href: "/tesoreria/devengados/analisis", icon: BarChart3, seccion: "Tesorería" },
      { label: "Entregas del día", href: "/tesoreria/devengados/entregas", icon: ClipboardList, seccion: "Tesorería" },
      // Cruce de la producción contra la nómina MGX cerrada (aparte de la caja).
      { label: "Otros devengados", href: "/tesoreria/otros-devengados", icon: Coins, seccion: "Tesorería" },
      { label: "Revisión cartulina", href: "/tesoreria/revision-cartulina", icon: Flame, seccion: "Tesorería" },
      { label: "Recobros", href: "/tesoreria/recobros", icon: HandCoins, seccion: "Tesorería" },
      { label: "Conciliación abonos", href: "/tesoreria/conciliacion-abonos", icon: Scale, seccion: "Tesorería" },
      { label: "Liquidación afiliados", href: "/tesoreria/liquidacion-afiliados", icon: ReceiptText, seccion: "Tesorería" },
      { label: "Simulador", href: "/tesoreria/devengados/simulador", icon: Calculator, seccion: "Tesorería" },
      { label: "Parámetros", href: "/tesoreria/devengados/parametros", icon: Settings, seccion: "Tesorería" },
      { label: "Auditoría", href: "/tesoreria/devengados/auditoria", icon: FileText, seccion: "Tesorería" },
      // Liquidación consolidada: una línea por día + retiros, por código.
      { label: "Liquidación conductor", href: "/liquidacion", icon: BadgeDollarSign, seccion: "Conductores" },
      { label: "Liquidacion Producción", href: "/liquidacion-conductor-quincena", icon: ReceiptText, seccion: "Conductores" },
      // Mismo reporte SIN saldos ni deuda: solo lo producido (módulo aparte).
      { label: "Producción conductor", href: "/produccion-conductor", icon: TrendingUp, seccion: "Conductores" },
      // Descriptivo y predictivo de deserción a partir de la liquidación.
      { label: "Análisis de liquidación", href: "/analisis-liquidacion", icon: LineChart, seccion: "Conductores" },
    ],
  },
  // Operativo: documentos del vehículo (SOAT, técnico-mecánica, pólizas,
  // tarjeta de operación) con alerta temprana de vencimiento, y accidentabilidad.
  {
    kind: "group",
    key: "operativo",
    label: "Operativo",
    icon: Bus,
    items: [
      { label: "Preoperacional", href: "/operativo/preoperacional", icon: ClipboardCheck },
      // Novedades de la operación (cierre de vías, congestión, flota…): acceso directo (3-dic-2026).
      { label: "Novedades", href: "/operativo/novedades", icon: NotebookPen },
      { label: "Vencimientos", href: "/operativo", icon: CalendarClock },
      { label: "Vehículos", href: "/operativo/vehiculos", icon: Bus },
      { label: "Exceso velocidad", href: "/operativo/velocidad", icon: Gauge },
      { label: "Movilidad por hora", href: "/operativo/movilidad", icon: Timer },
      { label: "GPS de la flota", href: "/operativo/gps", icon: Satellite },
      // Gestivo Ruta (28-dic-2026): la guía con que se aprende cada ruta. Va en Operativo porque
      // esa área la maneja, pero tiene su propio permiso (módulo `guia_rutas`), no el de `operativo`.
      { label: "Guía de rutas", href: "/guia-rutas", icon: MapPin },
      { label: "Tabletas", href: "/tabletas", icon: TabletSmartphone },
      // Pérdida de turno y de viaje por corte: las descuenta Otros devengados.
      { label: "Descuentos conductores", href: "/operativo/descuentos-conductores", icon: MinusCircle },
      // Rutas bajo /rotacion, pero las guarda el permiso de `operativo`.
      { label: "Mapa de calor", href: "/rotacion/mapa-calor", icon: Flame },
      { label: "Alarmas", href: "/rotacion/alarmas", icon: TriangleAlert },
      { label: "Reportar accidente", href: "/accidentabilidad/reportar", icon: FilePlus, seccion: "Accidentabilidad" },
      { label: "Consultar accidentes", href: "/accidentabilidad/consultar", icon: Siren, seccion: "Accidentabilidad" },
      { label: "An\u00e1lisis de accidentabilidad", href: "/accidentabilidad/analisis", icon: BarChart3, seccion: "Accidentabilidad" },
    ],
  },
  {
    kind: "group",
    key: "mantenimiento",
    label: "Mantenimiento",
    icon: Wrench,
    items: [
      // Módulo aparte (registro_dano): se le puede dar a quien solo captura
      // daños sin abrirle el historial, las alertas ni los frenos. Los
      // conductores no usan esta pantalla: reportan sin cuenta desde /reportar-dano.
      { label: "Registrar daño", href: "/mantenimiento/registrar", icon: ClipboardPlus },
      // Módulo aparte (camaras), por la misma razón: el técnico de cámaras.
      { label: "Cámaras y sensores", href: "/mantenimiento/camaras", icon: Cctv },
      // Módulo aparte (combustible): carga del archivo diario del proveedor.
      { label: "Combustible", href: "/mantenimiento/combustible", icon: Fuel },
      { label: "Tablero", href: "/mantenimiento", icon: LayoutDashboard },
      { label: "Reportes de daños", href: "/mantenimiento/reportes", icon: ClipboardList },
      { label: "Alertas", href: "/mantenimiento/alertas", icon: TriangleAlert },
      { label: "Graduación de frenos", href: "/mantenimiento/frenos", icon: Gauge },
      { label: "Reportes de frenos", href: "/mantenimiento/frenos/reportes", icon: FileText },
    ],
  },
  {
    kind: "group",
    key: "rrhh",
    label: "Recursos Humanos",
    icon: Building2,
    items: [
      { label: "Vacantes", href: "/vacantes", icon: Briefcase },
      { label: "Candidatos", href: "/candidatos", icon: Users },
      { label: "Plan Padrino", href: "/candidatos/plan-padrino", icon: HeartHandshake },
      { label: "Selección: mensajes, reglas e IA", href: "/candidatos/seleccion", icon: MessageSquareText },
      // Pantalla del profesor de manejo (módulo `profesor`), pensada para el celular.
      { label: "Profesor de manejo", href: "/profesor", icon: GraduationCap },
      // Reconocimiento de ruta (módulo `reconocimiento`, 24-nov-2026): lo hace un encargado.
      { label: "Reconocimiento de ruta", href: "/reconocimiento", icon: Route },
      { label: "Empleados", href: "/empleados", icon: UsersRound },
      { label: "Conductores", href: "/conductores", icon: Truck },
      // SIMIT de los conductores activos (2-dic-2026): consulta y reporte; permiso del módulo `conductores`.
      { label: "SIMIT de conductores", href: "/conductores/simit", icon: Receipt },
      { label: "Ausentismo", href: "/ausentismo", icon: CalendarOff },
      // Llamados de atención, citaciones a descargos y medidas (módulo `disciplinarios`).
      { label: "Procesos disciplinarios", href: "/disciplinarios", icon: Gavel },
      // Recursos Humanos – SST (módulo `accidentes_trabajo`).
      { label: "Accidentes de trabajo", href: "/accidentes-trabajo", icon: HardHat },
      // Recursos Humanos – SST (módulo `examenes_periodicos`): vencimientos de los
      // exámenes médicos ocupacionales periódicos.
      { label: "Exámenes periódicos", href: "/examenes-periodicos", icon: Stethoscope },
      // Dentro del módulo `ausentismo` (no tiene clave propia): cruza las
      // huellas del biométrico con la programación de GEMA para ver quién no vino.
      { label: "Marcaciones", href: "/ausentismo/marcaciones", icon: Fingerprint },
      { label: "Incapacidades", href: "/incapacidades", icon: HeartPulse },
      { label: "Riesgo", href: "/riesgo", icon: Activity },
      { label: "Documentos", href: "/documentos", icon: FileText },
      { label: "Campañas", href: "/campanas", icon: Megaphone },
      { label: "Comunicaciones", href: "/comunicaciones", icon: MessageCircle },
      // Diapositivas del televisor de la empresa (módulo `pantalla`).
      { label: "Pantalla TV", href: "/pantalla", icon: Tv },
      { label: "Conductores", href: "/rotacion/conductores", icon: Route, seccion: "Rotación" },
      { label: "Rendimiento", href: "/rotacion/rendimiento", icon: BarChart3, seccion: "Rotación" },
      { label: "Datos", href: "/rotacion/datos", icon: DatabaseZap, seccion: "Rotación" },
      // Vista restringida para conductores: solo el rendimiento del día por código.
      { label: "Rendimiento del día", href: "/rendimiento", icon: Gauge, seccion: "Rotación" },
    ],
  },
  {
    kind: "group",
    key: "config",
    label: "Configuración",
    icon: Settings,
    items: [
      { label: "General", href: "/configuracion", icon: Settings },
      { label: "Usuarios", href: "/configuracion/usuarios", icon: UsersRound },
      { label: "API", href: "/configuracion/api", icon: KeyRound },
      { label: "Integraciones", href: "/integraciones", icon: Webhook },
      { label: "Copiar de producción", href: "/configuracion/copia-desarrollo", icon: DatabaseZap, soloDesarrollo: true },
    ],
  },
];

/** El menú sin lo que solo existe en desarrollo, salvo que se esté en desarrollo. */
export function menuDelEntorno(arbol: NavEntry[], desarrollo: boolean): NavEntry[] {
  if (desarrollo) return arbol;
  return arbol.map((e) => (e.kind === "group" ? { ...e, items: e.items.filter((i) => !i.soloDesarrollo) } : e));
}

export const VACANCY_STATUSES = [
  { value: "activa", label: "Activa", bg: "#ECFDF5", color: "#10B981" },
  { value: "borrador", label: "Borrador", bg: "#FFFBEB", color: "#F59E0B" },
  { value: "cerrada", label: "Cerrada", bg: "#FEF2F2", color: "#EF4444" },
  { value: "archivada", label: "Archivada", bg: "#F1F5F9", color: "#64748B" },
] as const;

export const EMPLOYEE_STATUSES = [
  { value: "activo", label: "Activo", bg: "#EEF2FF", color: "#4F46E5" },
  { value: "permiso", label: "Permiso", bg: "#FEF3C7", color: "#D97706" },
  { value: "inactivo", label: "Inactivo", bg: "#F1F5F9", color: "#64748B" },
  { value: "periodo_prueba", label: "Período de Prueba", bg: "#DBEAFE", color: "#2563EB" },
  { value: "retirado", label: "Retirado", bg: "#FEE2E2", color: "#EF4444" },
] as const;

export const DOCUMENT_STATUSES = [
  { value: "pendiente", label: "Pendiente", bg: "#FEF3C7", dotColor: "#F59E0B", textColor: "#92400E" },
  { value: "firmado", label: "Firmado", bg: "#DCFCE7", dotColor: "#10B981", textColor: "#166534" },
  { value: "aprobado", label: "Aprobado", bg: "#DCFCE7", dotColor: "#10B981", textColor: "#166534" },
  { value: "revisado", label: "Vigente", bg: "#DCFCE7", dotColor: "#10B981", textColor: "#166534" },
  { value: "vencido", label: "Vencido", bg: "#FEE2E2", dotColor: "#EF4444", textColor: "#991B1B" },
  { value: "rechazado", label: "Rechazado", bg: "#FEE2E2", dotColor: "#EF4444", textColor: "#991B1B" },
] as const;

export const DOCUMENT_CATEGORIES = [
  { slug: "contrato", label: "Contrato", bg: "#EEF2FF", color: "#4F46E5" },
  { slug: "politica", label: "Política", bg: "#F3E8FF", color: "#7C3AED" },
  { slug: "nomina", label: "Nómina", bg: "#FEF3C7", color: "#92400E" },
  { slug: "vinculacion", label: "Vinculación", bg: "#DBEAFE", color: "#1E40AF" },
  { slug: "hoja-de-vida", label: "Hoja de Vida", bg: "#EEF2FF", color: "#4F46E5" },
  { slug: "documento-identidad", label: "Documento ID", bg: "#DBEAFE", color: "#2563EB" },
  { slug: "certificados", label: "Certificados", bg: "#D1FAE5", color: "#059669" },
  { slug: "otro", label: "Otro", bg: "#F1F5F9", color: "#64748B" },
] as const;

export const USER_ROLES = [
  { value: "admin", label: "Administrador" },
  { value: "rrhh", label: "Recursos Humanos" },
  { value: "reclutador", label: "Reclutador" },
  { value: "coordinador", label: "Coordinador" },
  { value: "consulta", label: "Consulta" },
] as const;

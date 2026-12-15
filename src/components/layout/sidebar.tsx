"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ShieldCheck,
  ChevronRight,
  LogOut,
  Loader2,
  CircleUserRound,
  KeyRound,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { NAV_TREE, menuDelEntorno, type NavEntry, type NavGroup, type NavLeaf } from "@/lib/constants";
import { menuVisible } from "@/lib/permisos/motor";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useSidebar } from "./sidebar-provider";
import { BotonBuscador } from "./boton-buscador";
import { BotonTema } from "./tema";

function isLeafActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/**
 * Menú lateral en una sola columna con dos anchos:
 *  - expandido (240 px): icono + texto, grupos que se despliegan en línea;
 *  - iconos (64 px): solo iconos con tooltip; los grupos abren un popover.
 * El ancho y los grupos abiertos se recuerdan por navegador (ver sidebar-store).
 * Atajo: Ctrl+B (⌘B en Mac) alterna el ancho. En celular el menú vive en un
 * cajón (Sheet) siempre expandido que abre el botón flotante.
 */
export function Sidebar({
  permisos,
  isAdmin = false,
  userEmail = null,
  rol = null,
  entorno = null,
}: {
  /** Permisos efectivos del usuario (src/lib/permisos). */
  permisos: string[];
  /** Rol super: ve todo. */
  isAdmin?: boolean;
  userEmail?: string | null;
  /** Sus roles («tesoreria, rrhh»), para mostrar bajo el usuario. */
  rol?: string | null;
  /** Fuera de producción: insignia junto al logo (src/lib/entorno.ts). */
  entorno?: { tipo: "desarrollo" | "local-produccion"; insignia: string } | null;
}) {
  const pathname = usePathname();
  const [saliendo, setSaliendo] = useState(false);
  const [cajonAbierto, setCajonAbierto] = useState(false);
  const { modo, gruposAbiertos, alternarModo, alternarGrupo } = useSidebar();

  async function cerrarSesion() {
    if (saliendo) return;
    setSaliendo(true);
    // Auditoría del cierre de sesión ANTES de destruir la sesión (el evento
    // necesita al usuario autenticado para registrar quién salió).
    try {
      await fetch("/api/auth/evento", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: "cierre_sesion" }),
      });
    } catch {
      // La auditoría nunca bloquea el cierre de sesión.
    }
    await createClient().auth.signOut();
    // Recarga completa: limpia el caché del router para que el próximo
    // ingreso no muestre la pantalla donde quedó el usuario anterior.
    window.location.assign("/login");
  }

  // Ctrl+B / ⌘B alterna el ancho del menú, salvo dentro de un editor de texto.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "b") return;
      const objetivo = e.target as HTMLElement | null;
      if (objetivo?.isContentEditable) return;
      e.preventDefault();
      alternarModo();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [alternarModo]);

  // Menú filtrado con el mismo motor que el proxy y el servidor: una opción se
  // ve si su ruta se puede abrir, y un grupo sin opciones desaparece.
  const navTree = useMemo<NavEntry[]>(
    () => menuVisible({ super: isAdmin, permisos: new Set(permisos) }, menuDelEntorno(NAV_TREE, entorno?.tipo === "desarrollo")),
    [permisos, isAdmin, entorno?.tipo]
  );

  // Solo se resalta la coincidencia más específica de todo el árbol: un href
  // que es prefijo de otro (p. ej. /mantenimiento vs /mantenimiento/registrar,
  // o /configuracion vs /configuracion/api) no debe quedar activo a la vez.
  const activeHref = useMemo(() => {
    const hojas = navTree.flatMap((e) =>
      e.kind === "link" ? [e.href] : e.items.map((i) => i.href)
    );
    return (
      hojas
        .filter((h) => isLeafActive(pathname, h))
        .sort((a, b) => b.length - a.length)[0] ?? null
    );
  }, [navTree, pathname]);

  const grupoActivo =
    navTree.find(
      (e): e is NavGroup => e.kind === "group" && e.items.some((i) => i.href === activeHref)
    )?.key ?? null;

  const datos: DatosMenu = {
    navTree,
    activeHref,
    grupoActivo,
    gruposAbiertos,
    alternarGrupo,
    alternarModo,
    cerrarSesion,
    saliendo,
    userEmail,
    entorno,
    rol: isAdmin ? "Administrador" : (rol ?? "").replace(/_/g, " ") || "Usuario",
  };

  return (
    <>
      {/* Escritorio: columna fija que se contrae a rail de iconos */}
      <aside
        data-estado={modo}
        className={cn(
          "hidden h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 md:flex",
          modo === "iconos" ? "w-16" : "w-60"
        )}
      >
        <ContenidoMenu {...datos} compacto={modo === "iconos"} />
      </aside>

      {/* Celular y tablet pequeña: botón flotante + cajón modal (foco atrapado,
          Escape cierra, scroll de fondo bloqueado). Siempre expandido. */}
      <button
        type="button"
        onClick={() => setCajonAbierto((o) => !o)}
        aria-label={cajonAbierto ? "Cerrar menú" : "Abrir menú"}
        aria-expanded={cajonAbierto}
        className="fixed bottom-4 left-4 z-[70] flex h-12 w-12 items-center justify-center rounded-full bg-sidebar-primary text-sidebar-primary-foreground shadow-lg md:hidden print:hidden"
      >
        {cajonAbierto ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
      </button>
      <Sheet open={cajonAbierto} onOpenChange={setCajonAbierto}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="gap-0 border-sidebar-border bg-sidebar p-0 data-[side=left]:w-60 md:hidden"
        >
          <SheetTitle className="sr-only">Menú principal</SheetTitle>
          <ContenidoMenu
            {...datos}
            compacto={false}
            enCajon
            cerrarCajon={() => setCajonAbierto(false)}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}

type DatosMenu = {
  navTree: NavEntry[];
  activeHref: string | null;
  grupoActivo: string | null;
  gruposAbiertos: Record<string, boolean>;
  alternarGrupo: (key: string) => void;
  alternarModo: () => void;
  cerrarSesion: () => void;
  saliendo: boolean;
  userEmail: string | null;
  rol: string;
  entorno: { tipo: "desarrollo" | "local-produccion"; insignia: string } | null;
};

/**
 * Cuerpo del menú (logo, navegación y pie). Se renderiza dos veces: en la
 * columna de escritorio (compacto según preferencia) y dentro del cajón móvil
 * (siempre expandido, con botón de cerrar en vez del de contraer).
 */
function ContenidoMenu({
  navTree,
  activeHref,
  grupoActivo,
  gruposAbiertos,
  alternarGrupo,
  alternarModo,
  cerrarSesion,
  saliendo,
  userEmail,
  rol,
  entorno,
  compacto,
  enCajon = false,
  cerrarCajon = () => {},
}: DatosMenu & {
  compacto: boolean;
  enCajon?: boolean;
  cerrarCajon?: () => void;
}) {
  // Popover del grupo abierto en el rail de iconos (uno a la vez).
  const [popoverAbierto, setPopoverAbierto] = useState<string | null>(null);

  // Un grupo está abierto si el usuario lo dejó así; sin preferencia guardada,
  // se abre solo el de la página actual.
  const estaAbierto = (key: string) => gruposAbiertos[key] ?? key === grupoActivo;

  const claseItem = (activo: boolean) =>
    cn(
      "flex items-center gap-3 rounded-lg text-sm font-medium transition-colors",
      compacto ? "h-10 w-10 justify-center" : "px-3 py-2.5",
      activo
        ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
        : "text-sidebar-foreground hover:bg-muted"
    );
  const claseIcono = (activo: boolean) =>
    cn("h-5 w-5 shrink-0", activo ? "text-sidebar-primary" : "text-[#64748B]");

  function renderHoja(item: NavLeaf, opciones?: { subnivel?: boolean; alCerrar?: () => void }) {
    const Icon = item.icon;
    const activo = item.href === activeHref;
    const alClic = () => {
      cerrarCajon();
      opciones?.alCerrar?.();
    };

    if (compacto && !opciones?.subnivel) {
      return (
        <Tooltip key={item.href}>
          <TooltipTrigger
            render={
              <Link
                href={item.href}
                onClick={alClic}
                aria-current={activo ? "page" : undefined}
                aria-label={item.label}
                className={claseItem(activo)}
              />
            }
          >
            <Icon className={claseIcono(activo)} />
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            {item.label}
          </TooltipContent>
        </Tooltip>
      );
    }

    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={alClic}
        aria-current={activo ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 rounded-lg text-sm font-medium transition-colors",
          opciones?.subnivel ? "px-3 py-2" : "px-3 py-2.5",
          activo
            ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
            : "text-sidebar-foreground hover:bg-muted"
        )}
      >
        <Icon className={cn(claseIcono(activo), opciones?.subnivel && "h-4 w-4")} />
        {/* La barra corta a unos 17 caracteres; el title deja leer el resto. */}
        <span className="truncate" title={item.label}>
          {item.label}
        </span>
      </Link>
    );
  }

  // Opciones de un grupo con el subtítulo de sección sobre la primera de cada
  // tramo. Se calcula sobre la lista ya filtrada por permisos, así que una
  // sección sin opciones permitidas no deja su título suelto.
  function renderOpciones(items: NavLeaf[], alCerrar?: () => void) {
    return items.flatMap((item, i) => {
      const hoja = renderHoja(item, { subnivel: true, alCerrar });
      if (!item.seccion || item.seccion === items[i - 1]?.seccion) return [hoja];
      return [
        <p
          key={`seccion-${item.seccion}`}
          className="px-3 pb-0.5 pt-2.5 text-[10px] font-semibold uppercase tracking-[1.2px] text-muted-foreground"
        >
          {item.seccion}
        </p>,
        hoja,
      ];
    });
  }

  function renderGrupo(entry: NavGroup) {
    const Icon = entry.icon;
    const contieneActivo = entry.key === grupoActivo;

    if (compacto) {
      // Rail de iconos: el grupo abre un popover a la derecha con sus opciones,
      // al pasar el mouse o al hacer clic.
      const abierto = popoverAbierto === entry.key;
      return (
        <Popover
          key={entry.key}
          open={abierto}
          onOpenChange={(o) => setPopoverAbierto(o ? entry.key : null)}
        >
          <PopoverTrigger
            openOnHover
            delay={150}
            aria-label={entry.label}
            className={cn(claseItem(contieneActivo), abierto && !contieneActivo && "bg-muted")}
          >
            <Icon className={claseIcono(contieneActivo)} />
          </PopoverTrigger>
          <PopoverContent side="right" align="start" sideOffset={10} className="w-60 gap-0.5 p-1.5">
            <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[1.5px] text-muted-foreground">
              {entry.label}
            </p>
            {renderOpciones(entry.items, () => setPopoverAbierto(null))}
          </PopoverContent>
        </Popover>
      );
    }

    // Expandido: cabecera plegable con las opciones en línea debajo. Cerrado,
    // la cabecera se resalta si la página actual está adentro; abierto, el
    // resaltado pasa a la opción activa.
    const abierto = estaAbierto(entry.key);
    const resaltado = !abierto && contieneActivo;
    return (
      <div key={entry.key}>
        <button
          type="button"
          onClick={() => alternarGrupo(entry.key)}
          aria-expanded={abierto}
          className={cn(claseItem(resaltado), "w-full")}
        >
          <Icon className={claseIcono(resaltado)} />
          <span className="truncate">{entry.label}</span>
          <ChevronRight
            className={cn(
              "ml-auto h-4 w-4 shrink-0 transition-transform",
              abierto ? "rotate-90 text-sidebar-primary" : "text-muted-foreground"
            )}
          />
        </button>
        {abierto && (
          <div className="mt-0.5 mb-1 ml-5 flex flex-col gap-0.5 border-l border-sidebar-border pl-2">
            {renderOpciones(entry.items)}
          </div>
        )}
      </div>
    );
  }

  const etiquetaAlternar = compacto ? "Expandir menú" : "Contraer menú";
  const claseBotonCabecera =
    "inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] transition-colors hover:bg-muted hover:text-sidebar-primary";

  return (
    <>
      {/* Logo y botón de contraer (escritorio) o de cerrar (cajón) */}
      <div
        className={cn(
          "flex shrink-0 items-center",
          compacto ? "flex-col gap-1 px-2 pt-4 pb-2" : "gap-2.5 px-5 py-5"
        )}
      >
        <Link href="/" onClick={cerrarCajon} className="flex items-center gap-2.5" aria-label="Inicio">
          <ShieldCheck className="h-7 w-7 shrink-0 text-sidebar-primary" />
          {!compacto && <span className="text-xl font-bold text-foreground">GESTIVO</span>}
        </Link>
        {entorno && (
          <span
            title="No es producción"
            className="rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide"
            // Colores fijos en style (sin colores()): iguales en claro y en oscuro, donde la paleta se invierte.
            style={entorno.tipo === "desarrollo" ? { backgroundColor: "#FBBF24", color: "#451A03" } : { backgroundColor: "#DC2626", color: "#FFFFFF" }}
          >
            {entorno.insignia}
          </span>
        )}
        {enCajon ? (
          <SheetClose
            aria-label="Cerrar menú"
            className={cn(claseBotonCabecera, "ml-auto")}
          >
            <X className="h-5 w-5" />
          </SheetClose>
        ) : (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={alternarModo}
                  aria-label={etiquetaAlternar}
                  className={cn(claseBotonCabecera, !compacto && "ml-auto")}
                />
              }
            >
              {compacto ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              {etiquetaAlternar}{" "}
              <kbd className="ml-1 rounded bg-background/20 px-1 font-mono text-[10px]">Ctrl+B</kbd>
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className={cn("shrink-0 pb-2", compacto ? "flex justify-center px-2" : "px-3")}>
        <BotonBuscador compacto={compacto} alPulsar={cerrarCajon} />
      </div>

      <nav
        aria-label="Menú principal"
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-3",
          compacto && "items-center"
        )}
      >
        {navTree.map((entry) => (entry.kind === "link" ? renderHoja(entry) : renderGrupo(entry)))}
      </nav>

      {/* Usuario en sesión, cambio de contraseña y salida */}
      <div
        className={cn(
          "shrink-0 border-t border-sidebar-border px-3 py-3",
          compacto && "flex flex-col items-center gap-0.5"
        )}
      >
        {userEmail &&
          (compacto ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <div
                    role="img"
                    aria-label={`${userEmail}, ${rol}`}
                    className="flex h-10 w-10 items-center justify-center rounded-lg"
                  />
                }
              >
                <CircleUserRound className="h-6 w-6 text-sidebar-primary" />
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10} className="flex-col items-start gap-0">
                <span className="font-semibold">{userEmail}</span>
                <span className="capitalize opacity-80">{rol}</span>
              </TooltipContent>
            </Tooltip>
          ) : (
            <div className="mb-1 flex items-center gap-2.5 rounded-lg bg-muted px-3 py-2.5">
              <CircleUserRound className="h-6 w-6 shrink-0 text-sidebar-primary" />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-foreground" title={userEmail}>
                  {userEmail}
                </p>
                <p className="truncate text-[11px] capitalize text-muted-foreground">{rol}</p>
              </div>
            </div>
          ))}

        {compacto ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Link
                  href="/cambiar-contrasena"
                  aria-label="Cambiar mi contraseña"
                  className={claseItem(false)}
                />
              }
            >
              <KeyRound className={claseIcono(false)} />
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              Cambiar mi contraseña
            </TooltipContent>
          </Tooltip>
        ) : (
          <Link
            href="/cambiar-contrasena"
            onClick={cerrarCajon}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <KeyRound className="h-5 w-5 shrink-0 text-[#64748B]" />
            <span className="truncate">Cambiar mi contraseña</span>
          </Link>
        )}

        {compacto ? (
          // Sin Tooltip: BotonTema no reenvía la ref que necesita el disparador; usa el title nativo.
          <BotonTema soloIcono className={claseItem(false)} claseIcono="text-[#64748B]" />
        ) : (
          <BotonTema
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            claseIcono="text-[#64748B]"
          />
        )}

        {compacto ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={cerrarSesion}
                  disabled={saliendo}
                  aria-label="Cerrar sesión"
                  className={cn(claseItem(false), "hover:bg-red-50 hover:text-red-600 disabled:opacity-50")}
                />
              }
            >
              {saliendo ? (
                <Loader2 className="h-5 w-5 animate-spin text-[#64748B]" />
              ) : (
                <LogOut className="h-5 w-5 text-[#64748B]" />
              )}
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              Cerrar sesión
            </TooltipContent>
          </Tooltip>
        ) : (
          <button
            type="button"
            onClick={cerrarSesion}
            disabled={saliendo}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
          >
            {saliendo ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#64748B]" />
            ) : (
              <LogOut className="h-5 w-5 shrink-0 text-[#64748B]" />
            )}
            <span className="truncate">Cerrar sesión</span>
          </button>
        )}
      </div>
    </>
  );
}

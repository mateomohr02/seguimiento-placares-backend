import { z } from "zod";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { planificacionesVisibles } from "../../planificacion/planificacion.service";
import { definirHerramienta } from "../herramienta";
import { armarFiltroPedidos } from "./buscar-pedidos";
import {
  AVISO_SOLO_CARGADO,
  describirRango,
  entradaFechas,
  lectorDe,
  rangoFechas,
  resolverOrden,
  resolverPedidosPorCodigo,
  rutas,
  tiene,
  url,
} from "./comun";

// identificar_aluminio: replica el criterio del programa IdentificadorMA (proyecto identificador-pedidos-balu-y-marco-aluminio,
// identificar_ma.py) para saber qué pedidos tienen modulación que trabaja el sector de aluminio. Lee SOLO la base de la app:
// la partida de cada módulo (modulo_partida: referencia = familia/artículo/color de la raíz y su descripción), que es la
// línea de TeoWin (tpresupuestoLineas) que usa el programa. No consulta TeoWin.
//
// Criterio (igual al programa; solo Catálogo 3 = línea COCINAS):
//  - Modulación vidriada: familias de los grupos VMA, VMAPL y FV (en TeoWin son agrupaciones de familias, tfamilia.agrupadaEn;
//    acá van como LISTA FIJA, verificada en TeoWin el 26/11/2026: si se agrega una familia nueva a esos grupos hay que sumarla
//    acá) y las familias directas CMA, CMAB y CV.
//  - Módulos especiales (familias ES_F, ESP, ESING) cuyo MODELO, según la línea «MODELO ...» de la descripción, sea VIDRIO
//    MARCO (DE ALUMINIO), LONDON o HERENCIA (comparación por palabra completa: LONDONES no). Otro modelo no cuenta aunque
//    mencione London/Herencia en otra parte del texto.
//  - Bajo Aluminio: artículo exacto BALU o LBALU, en cualquier familia.

export const GRUPOS_VIDRIADA: Readonly<Record<string, readonly string[]>> = {
  VMA: ["AMA60", "AMA72", "AMAA", "AMAH", "AMAHF", "AMAHK", "AMAHL"],
  VMAPL: ["AMA4", "AMA6", "AMA8", "AMAF", "AMAK", "AMAL"],
  FV: ["AAV", "AV600", "AV720", "AVH"],
};
export const FAMILIAS_VIDRIADA_DIRECTAS = ["CMA", "CMAB", "CV"] as const;
export const ARTICULOS_BAJO_ALUMINIO = ["BALU", "LBALU"] as const;
export const FAMILIAS_ESPECIALES = ["ES_F", "ESP", "ESING"] as const;
const MODELOS_ESPECIAL_OBJETIVO: readonly [string, string][] = [
  ["VIDRIO MARCO", "VIDRIO MARCO"],
  ["LONDON", "LONDON"],
  ["HERENCIA", "HERENCIA"],
];

/** familia -> grupo de origen (VMA, VMAPL, FV o la propia familia para CMA/CMAB/CV). */
export const ORIGEN_VIDRIADA: ReadonlyMap<string, string> = new Map([
  ...Object.entries(GRUPOS_VIDRIADA).flatMap(([grupo, fams]) => fams.map((f) => [f, grupo] as [string, string])),
  ...FAMILIAS_VIDRIADA_DIRECTAS.map((f) => [f, f] as [string, string]),
]);

const RE_LINEA_MODELO = /^[ \t]*MODELO[ \t]+(.+?)[ \t]*$/gim;

/** Etiqueta del modelo objetivo de un especial (VIDRIO MARCO / LONDON / HERENCIA) o null. */
export function modeloEspecialObjetivo(descripcion: string | null | undefined): string | null {
  for (const m of (descripcion ?? "").matchAll(RE_LINEA_MODELO)) {
    const nombre = m[1].toUpperCase().split(/\s+/).filter(Boolean).join(" ");
    for (const [etiqueta, prefijo] of MODELOS_ESPECIAL_OBJETIVO) {
      if (nombre === prefijo || nombre.startsWith(prefijo + " ")) return etiqueta;
    }
  }
  return null;
}

/** familia y artículo desde la referencia de la partida («familia/artículo/color»). */
export function familiaArticulo(referencia: string): { familia: string; articulo: string } {
  const [familia = "", articulo = ""] = referencia.split("/");
  return { familia: familia.trim().toUpperCase(), articulo: articulo.trim().toUpperCase() };
}

export interface ClasificacionAluminio {
  /** Rótulo de modulación vidriada (ej. «VMA>AMAH», «CMA>CMA», «ESPECIAL LONDON>ES_F») o null. */
  vidriada: string | null;
  bajo_aluminio: boolean;
  familia: string;
  articulo: string;
}

/** Clasifica la partida de UN módulo. Solo cuentan los de Catálogo 3 (línea COCINAS), como el programa. */
export function clasificarPartidaAluminio(p: { linea: string; referencia: string; descripcion: string | null }): ClasificacionAluminio {
  const { familia, articulo } = familiaArticulo(p.referencia);
  const fuera = { vidriada: null, bajo_aluminio: false, familia, articulo };
  if (p.linea !== "COCINAS") return fuera;
  let vidriada: string | null = null;
  const origen = ORIGEN_VIDRIADA.get(familia);
  if (origen) vidriada = `${origen}>${familia}`;
  if ((FAMILIAS_ESPECIALES as readonly string[]).includes(familia)) {
    const modelo = modeloEspecialObjetivo(p.descripcion);
    if (modelo) vidriada = `ESPECIAL ${modelo}>${familia}`;
  }
  return { vidriada, bajo_aluminio: (ARTICULOS_BAJO_ALUMINIO as readonly string[]).includes(articulo), familia, articulo };
}

type Items = Map<string, number>; // «rótulo/artículo» -> cantidad
const sumar = (m: Items, clave: string, cant: number) => m.set(clave, (m.get(clave) ?? 0) + cant);
const fmtCant = (x: number) => (Number.isInteger(x) ? String(x) : String(Number(x.toFixed(3))));
const listaItems = (m: Items) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, c]) => `${k} x${fmtCant(c)}`);

const MAX_REFS = 50;
const MAX_PEDIDOS = 2000;

export const identificarAluminio = definirHerramienta({
  nombre: "identificar_aluminio",
  titulo: "Pedidos con modulación de aluminio",
  descripcion:
    "Identifica qué pedidos CARGADOS en la app tienen modulación que trabaja el sector de aluminio, con el MISMO criterio que el programa IdentificadorMA: " +
    "(1) modulación vidriada = familias de los grupos VMA, VMAPL y FV y las familias CMA, CMAB y CV, más módulos especiales (ES_F, ESP, ESING) cuyo MODELO sea VIDRIO MARCO, LONDON o HERENCIA; " +
    "(2) Bajo Aluminio = artículo BALU o LBALU. Solo cocinas (Catálogo 3). Lee la partida de cada módulo guardada en la app (no consulta TeoWin). " +
    "Pasá `ordenes` y/o `pedidos`, o un rango de fechas (por carga de la orden o por semana de planificación; 90 días por defecto). " +
    "Devuelve los pedidos agrupados (vidriada y Bajo Aluminio / solo vidriada / solo Bajo Aluminio), con el detalle de familia/artículo y cantidad, y los que no tienen. " +
    "Límite: solo ve los módulos cargados en la app (los que tienen piezas de corte); una línea de la partida sin piezas de corte no está. " +
    "Usá ESTA herramienta (no buscar_pedidos por texto) para cualquier pregunta sobre modulación de aluminio, vidrio marco aluminio o bajos aluminio.",
  permisos: [PERMISOS.PRODUCCION_VER],
  escribe: false,
  entrada: {
    ordenes: z.array(z.string()).max(MAX_REFS).optional().describe(`Números de orden (fabricación o custom) o ids. Máximo ${MAX_REFS}.`),
    pedidos: z.array(z.string()).max(MAX_REFS).optional().describe(`Códigos o ids de pedido. Máximo ${MAX_REFS}.`),
    fecha_por: z.enum(["CARGA", "PLANIFICACION"]).optional().describe("Sin ordenes/pedidos: qué fecha filtra desde/hasta: CARGA (cuándo se cargó la orden, por defecto) o PLANIFICACION (semana de planificación)."),
    plantilla: z.enum(["TERMOLAMINADO", "CALIDAD"]).optional().describe("Con fecha_por=PLANIFICACION: limita a esa planificación (por defecto, las que tu usuario ve)."),
    incluir_sin_aluminio: z.boolean().optional().describe("true: lista también los códigos de los pedidos sin modulación de aluminio (por defecto solo se cuentan)."),
    ...entradaFechas,
  },
  async ejecutar(a, ctx) {
    const refsOrdenes = a.ordenes ?? [];
    const refsPedidos = a.pedidos ?? [];
    const noEncontrados: string[] = [];
    let pedidoIds: string[];
    let alcance: string;

    if (refsOrdenes.length > 0 || refsPedidos.length > 0) {
      const ids = new Set<string>();
      for (const ref of refsOrdenes) {
        try {
          const o = await resolverOrden(ref);
          for (const p of await prisma.pedido.findMany({ where: { orden_id: o.id, estado: { not: "ELIMINADO" } }, select: { id: true } })) ids.add(p.id);
        } catch (e) {
          if (e instanceof AppError && e.statusCode === 404) noEncontrados.push(ref);
          else throw e;
        }
      }
      if (refsPedidos.length > 0) {
        const r = await resolverPedidosPorCodigo(refsPedidos);
        noEncontrados.push(...r.noEncontrados);
        for (const p of r.pedidos) ids.add(p.id);
      }
      pedidoIds = [...ids];
      alcance = [refsOrdenes.length ? `órdenes ${refsOrdenes.join(", ")}` : "", refsPedidos.length ? `pedidos ${refsPedidos.join(", ")}` : ""].filter(Boolean).join(" y ");
    } else {
      const fechaPor = a.fecha_por ?? "CARGA";
      const rango = rangoFechas(a.desde, a.hasta);
      let plantillas: ("TERMOLAMINADO" | "CALIDAD")[] | undefined;
      if (fechaPor === "PLANIFICACION") {
        if (!tiene(ctx.usuario, PERMISOS.DOCUMENTACION_VER)) throw new AppError("Tu usuario no puede ver las planificaciones.", 403);
        const visibles = (await planificacionesVisibles(lectorDe(ctx.usuario))).map((p) => p.clave);
        if (a.plantilla && !visibles.includes(a.plantilla)) throw new AppError("No tenés acceso a esa planificación.", 403);
        plantillas = a.plantilla ? [a.plantilla] : visibles;
        if (plantillas.length === 0) throw new AppError("No hay ninguna planificación disponible para tu usuario.", 404);
      }
      const where = armarFiltroPedidos({ textos: [], fecha_por: fechaPor, plantillas, rango });
      const ps = await prisma.pedido.findMany({ where, select: { id: true }, take: MAX_PEDIDOS + 1 });
      if (ps.length > MAX_PEDIDOS) throw new AppError(`El rango abarca más de ${MAX_PEDIDOS} pedidos: acotá las fechas.`, 400);
      pedidoIds = ps.map((p) => p.id);
      alcance = `pedidos ${describirRango(rango)} por ${fechaPor === "CARGA" ? "fecha de carga de la orden" : "semana de planificación"}`;
    }

    if (pedidoIds.length === 0) {
      return {
        texto: `No hay pedidos para revisar (${alcance || "sin filtro"}${noEncontrados.length ? `; no encontrados: ${noEncontrados.join(", ")}` : ""}). ${AVISO_SOLO_CARGADO}`,
        datos: { alcance, no_encontrados: noEncontrados, pedidos_revisados: 0 },
      };
    }

    const pedidos = await prisma.pedido.findMany({
      where: { id: { in: pedidoIds } },
      orderBy: [{ orden: { codigoOrdenFabricacion: "desc" } }, { codigo_pedido: "asc" }],
      select: {
        id: true,
        codigo_pedido: true,
        nombreComercial: true,
        orden: { select: { codigoOrdenFabricacion: true, numeroOrdenCustom: true } },
        modulos: {
          where: { estado: { not: "ELIMINADO" }, linea: "COCINAS" },
          select: { idEscena: true, linea: true, partida: { select: { referencia: true, descripcion: true, unidades: true } } },
        },
      },
    });

    const con: { pedido: (typeof pedidos)[number]; vidriada: Items; bajo: Items; sinPartida: number }[] = [];
    const sinAluminio: string[] = [];
    let modulosSinPartida = 0;
    for (const p of pedidos) {
      const vidriada: Items = new Map();
      const bajo: Items = new Map();
      let sinPartida = 0;
      for (const m of p.modulos) {
        if (!m.partida) {
          sinPartida++;
          continue;
        }
        const c = clasificarPartidaAluminio({ linea: m.linea, referencia: m.partida.referencia, descripcion: m.partida.descripcion });
        const cant = m.partida.unidades ?? 1;
        if (c.vidriada) sumar(vidriada, `${c.vidriada}/${c.articulo}`, cant);
        if (c.bajo_aluminio) sumar(bajo, `${c.familia}/${c.articulo}`, cant);
      }
      modulosSinPartida += sinPartida;
      if (vidriada.size || bajo.size) con.push({ pedido: p, vidriada, bajo, sinPartida });
      else sinAluminio.push(p.codigo_pedido);
    }

    const fila = (x: (typeof con)[number]) => ({
      codigo_pedido: x.pedido.codigo_pedido,
      cliente: x.pedido.nombreComercial,
      orden: x.pedido.orden.numeroOrdenCustom,
      ...(x.vidriada.size ? { modulacion_vidriada: listaItems(x.vidriada) } : {}),
      ...(x.bajo.size ? { bajo_aluminio: listaItems(x.bajo) } : {}),
      link: url(ctx, rutas.pedido(x.pedido.id)),
    });
    const ambos = con.filter((x) => x.vidriada.size && x.bajo.size).map(fila);
    const soloVidriada = con.filter((x) => x.vidriada.size && !x.bajo.size).map(fila);
    const soloBajo = con.filter((x) => !x.vidriada.size && x.bajo.size).map(fila);

    return {
      texto:
        `${pedidos.length} pedido(s) revisados (${alcance}): ${con.length} con modulación de aluminio ` +
        `(${ambos.length} vidriada y Bajo Aluminio, ${soloVidriada.length} solo vidriada, ${soloBajo.length} solo Bajo Aluminio) y ${sinAluminio.length} sin.` +
        (noEncontrados.length ? ` No encontrados en la app: ${noEncontrados.join(", ")}.` : "") +
        (modulosSinPartida ? ` Ojo: ${modulosSinPartida} módulo(s) de cocinas sin partida guardada no se pudieron revisar.` : ""),
      datos: {
        alcance,
        criterio: {
          grupos_vidriada: GRUPOS_VIDRIADA,
          familias_vidriada_directas: FAMILIAS_VIDRIADA_DIRECTAS,
          especiales: `${FAMILIAS_ESPECIALES.join(", ")} con MODELO VIDRIO MARCO, LONDON o HERENCIA`,
          bajo_aluminio: ARTICULOS_BAJO_ALUMINIO,
        },
        pedidos_revisados: pedidos.length,
        con_vidriada_y_bajo_aluminio: ambos,
        solo_vidriada: soloVidriada,
        solo_bajo_aluminio: soloBajo,
        sin_aluminio: a.incluir_sin_aluminio ? sinAluminio : sinAluminio.length,
        no_encontrados: noEncontrados,
        modulos_cocinas_sin_partida: modulosSinPartida,
      },
    };
  },
});

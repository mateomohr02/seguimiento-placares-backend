import { z } from "zod";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { ESTACIONES, parseEstacion, type Estacion } from "../../planillas/schemas/planilla.schema";
import { TIPOS_REGISTRO } from "../../planillas/tipo-registro";
import { restanteDe } from "../../planillas/tipo-registro";
import { tiposVisibles } from "../../planillas/services/acceso-planillas";
import { indicadores, listarRegistros } from "../../planillas/services/planillas.service";
import { cargadoPorPedido, infoPedidos } from "../../planillas/services/tope-termolaminado.service";
import { definirHerramienta } from "../herramienta";
import {
  AVISO_SOLO_CARGADO,
  describirRango,
  entradaFechas,
  entradaPaginacion,
  paginarLista,
  rangoFechas,
  resolverOrden,
  resolverPaginacion,
  rutas,
  textoSinResultados,
  url,
} from "./comun";

const MAX_PEDIDOS_AVANCE = 40;

/** Descarta las claves null/undefined de un objeto (respuestas más compactas). */
export function sinNulos<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

/** Total, cargado y restante de un pedido en una planilla (el restante nunca es negativo). */
export function avanceDe(total: number, cargado: number) {
  return { total, cargado, restante: restanteDe(total, cargado), completo: cargado >= total };
}

// ───────────────────────── avance_termolaminado ─────────────────────────

export const avanceTermolaminado = definirHerramienta({
  nombre: "avance_termolaminado",
  titulo: "Avance de termolaminado por pedido",
  descripcion:
    "Para uno o varios pedidos informa el total de piezas a termolaminar y cuánto se cargó en cada planilla (Lijado, Encolado, PVC): total, cargado y restante. " +
    "Usa las mismas cuentas que el tope de las planillas: el total sale de lo resuelto al cargar la orden y lo cargado cuenta solo los registros de tipo PEDIDO (borradores incluidos, de todas las estaciones). " +
    "Solo sabe lo cargado en la app: si el pedido no está cargado o no tiene piezas a termolaminar, se informa. Podés pasar los pedidos por código y/o una orden entera. " +
    "Ejemplo: «¿cuánto le falta lijar al pedido 12345?», «avance de termolaminado de la orden 264703».",
  permisos: [PERMISOS.PLANILLAS_VER],
  escribe: false,
  entrada: {
    pedidos: z.array(z.string()).max(MAX_PEDIDOS_AVANCE).optional().describe(`Códigos de pedido (N° TW). Máximo ${MAX_PEDIDOS_AVANCE}.`),
    orden: z.string().optional().describe("Número o id de una orden: se incluyen todos sus pedidos."),
  },
  async ejecutar(a, ctx) {
    const codigos = new Set((a.pedidos ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean));
    if (a.orden) {
      const o = await resolverOrden(a.orden);
      const ps = await prisma.pedido.findMany({ where: { orden_id: o.id, estado: { not: "ELIMINADO" } }, select: { codigo_pedido: true } });
      for (const p of ps) codigos.add(p.codigo_pedido.toUpperCase());
    }
    if (codigos.size === 0) throw new AppError("Indicá al menos un pedido (`pedidos`) o una `orden`.", 400);
    if (codigos.size > 200) throw new AppError("Son demasiados pedidos: pedí menos de 200 por vez.", 400);
    const lista = [...codigos].sort();
    const tipos = tiposVisibles(ctx.usuario);
    if (tipos.length === 0) throw new AppError("No tenés acceso a los registros de ninguna planilla.", 403);
    const info = await infoPedidos(lista);
    const cargados = new Map<Estacion, Map<string, number>>();
    for (const t of tipos) cargados.set(t, await cargadoPorPedido(prisma, t, lista));

    const pedidos = lista.map((codigo) => {
      const i = info.get(codigo);
      const total = i?.total ?? null;
      const base = { codigo_pedido: codigo, link_trazabilidad: url(ctx, rutas.trazabilidad(codigo)) };
      if (!i?.existe) return { ...base, cargado_en_app: false, aviso: `El pedido no está cargado en la app. ${AVISO_SOLO_CARGADO}` };
      if (total === null || total <= 0) {
        return { ...base, cargado_en_app: true, total_termolaminado: total, aviso: total === null ? "Sin dato de termolaminado (orden cargada antes de esa función)." : "El pedido no tiene piezas a termolaminar." };
      }
      return {
        ...base,
        cargado_en_app: true,
        total_termolaminado: total,
        planillas: Object.fromEntries(tipos.map((t) => [t, avanceDe(total, cargados.get(t)!.get(codigo) ?? 0)])),
      };
    });
    const faltantes = pedidos.filter((p) => p.cargado_en_app === false).map((p) => p.codigo_pedido);
    return {
      texto: `Avance de termolaminado de ${pedidos.length} pedido(s).${faltantes.length ? ` No cargados en la app: ${faltantes.join(", ")}.` : ""}`,
      datos: { planillas_visibles: tipos, nota: "«cargado» suma los registros de tipo PEDIDO (borradores y guardadas) de todas las estaciones; reprocesos, reclamos, muestras y cantos no cuentan para el tope.", pedidos },
    };
  },
});

// ───────────────────────── registros_planilla ─────────────────────────

export const registrosPlanilla = definirHerramienta({
  nombre: "registros_planilla",
  titulo: "Registros de las planillas de Termolaminado",
  descripcion:
    "Lista los registros cargados en las planillas de Termolaminado (Lijado, Encolado y PVC) por fecha o rango, planilla, estación de trabajo, tipo de registro (PEDIDO, REPROCESO, RECLAMO, MUESTRAS, CANTOS, ANTERIOR), estado y pedido. " +
    "Cada registro trae fecha, estación de trabajo, pedido, piezas, horas, colores, observaciones, operarios, cantidad de fotos (nunca las fotos) y el link a la planilla. " +
    "Aplica la misma visibilidad que la pantalla. Rango de fechas: últimos 90 días por defecto, máximo 400. Solo sabe lo que se cargó en las planillas. " +
    "Ejemplos: «qué se lijó ayer» (desde=hasta=ayer, planilla=LIJADO), «reprocesos de la última semana» (tipo_registro=REPROCESO), «registros del pedido 12345».",
  permisos: [PERMISOS.PLANILLAS_VER],
  escribe: false,
  entrada: {
    ...entradaFechas,
    planilla: z.enum(ESTACIONES).optional().describe("Tipo de planilla: LIJADO, ENCOLADO o PVC."),
    estacion_trabajo: z.string().optional().describe("Nombre de la estación de trabajo (ej. «Termolaminado1»), sin distinguir mayúsculas."),
    tipo_registro: z.enum(TIPOS_REGISTRO).optional().describe("Tipo de registro: PEDIDO, REPROCESO, RECLAMO, MUESTRAS, CANTOS (ANTERIOR = registros viejos sin tipo)."),
    estado: z.enum(["BORRADOR", "GUARDADA"]).optional().describe("Estado de la planilla."),
    pedido: z.string().max(40).optional().describe("Código de pedido (o parte): se busca en el pedido del registro y en los pedidos de las tandas de PVC."),
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const pag = resolverPaginacion(a.limite, a.pagina);
    const r = rangoFechas(a.desde, a.hasta);
    const u = ctx.usuario;
    const estacion = a.planilla ? parseEstacion(a.planilla) : undefined;
    if (estacion && !tiposVisibles(u).includes(estacion)) throw new AppError("No tenés acceso a los registros de esta planilla.", 403);
    let estacionTrabajoId: string | undefined;
    if (a.estacion_trabajo?.trim()) {
      const e = await prisma.estacionTrabajo.findFirst({ where: { nombre: { equals: a.estacion_trabajo.trim(), mode: "insensitive" } }, select: { id: true, nombre: true } });
      if (!e) {
        const nombres = (await prisma.estacionTrabajo.findMany({ select: { nombre: true }, orderBy: { nombre: "asc" } })).map((x) => x.nombre);
        throw new AppError(`No existe la estación de trabajo «${a.estacion_trabajo}». Las que existen: ${nombres.join(", ") || "(ninguna)"}.`, 404);
      }
      if (u.rol === "fabrica" && !u.estaciones.some((x) => x.id === e.id)) throw new AppError("No tenés acceso a los registros de esa estación de trabajo.", 403);
      estacionTrabajoId = e.id;
    }
    const filas = await listarRegistros(u, { desde: r.desde, hasta: r.hasta, estacion, estacion_trabajo_id: estacionTrabajoId, estado: a.estado, pedido: a.pedido });
    const filtradas = a.tipo_registro ? filas.filter((f) => f.tipo === a.tipo_registro) : filas;
    const { items, paginacion } = paginarLista(filtradas, pag);
    const resumen = ESTACIONES.map((t) => {
      const fs = filtradas.filter((f) => f.estacion === t);
      return { planilla: t, registros: fs.length, piezas: fs.reduce((s, f) => s + (f.cantidad_piezas ?? 0), 0) };
    }).filter((x) => x.registros > 0);
    const filtros = { fechas: describirRango(r), planilla: a.planilla, estacion_trabajo: a.estacion_trabajo, tipo_registro: a.tipo_registro, estado: a.estado, pedido: a.pedido };
    const truncado = filas.length >= 3000;
    return {
      texto: filtradas.length === 0 ? textoSinResultados("ningún registro de planilla", filtros) : `${filtradas.length} registro(s) de planilla${truncado ? " (la pantalla trae como máximo 3000: acotá el rango)" : ""}.`,
      datos: {
        filtros,
        truncado,
        link: url(ctx, rutas.registros(r.desde, r.hasta)),
        resumen,
        paginacion,
        registros: items.map((f) =>
          sinNulos({
            fecha: f.fecha,
            planilla: f.estacion,
            estacion_trabajo: f.estacion_trabajo.nombre,
            tipo_registro: f.tipo,
            pedido: f.pedido_codigo || null,
            piezas: f.cantidad_piezas,
            piezas_tanda: f.piezas_tanda,
            hora_inicio: f.hora_inicio,
            hora_fin: f.hora_fin,
            colores: f.colores,
            perfilado: f.perfilado,
            colocacion_pvc: f.colocacion_pvc,
            mesa_tamano: f.mesa_tamano,
            mesa_cantidad: f.mesa_cantidad,
            observaciones: f.observaciones,
            operarios: f.operarios.length ? f.operarios : null,
            estado: f.estado,
            fotos: f.fotos || null,
            link: url(ctx, rutas.planilla(f.planilla_id)),
          }),
        ),
      },
    };
  },
});

// ───────────────────────── indicadores_planillas ─────────────────────────

export const indicadoresPlanillas = definirHerramienta({
  nombre: "indicadores_planillas",
  titulo: "Indicadores de las planillas de Termolaminado",
  descripcion:
    "Los mismos indicadores de la pantalla «Indicadores» de planillas, para un período: por planilla (Lijado, Encolado, PVC) días trabajados, registros, pedidos, piezas (de todos los tipos de registro, con el desglose por tipo), minutos, piezas por hora y mesas de PVC; piezas por día; y el estado de los pedidos del período (completos, en proceso, sin total). " +
    "Un pedido está completo cuando lo cargado como PEDIDO llega a su total de termolaminado en las tres planillas; cada pedido trae total, cargado y faltan por planilla. " +
    "Los minutos y las cantidades por hora cuentan solo registros con hora de inicio y de fin (`registros_sin_hora` dice cuántos quedaron afuera). " +
    "Período: últimos 90 días por defecto, máximo 400. Solo sabe lo cargado en las planillas. El detalle de pedidos viene paginado. " +
    "Ejemplos: «cuántas piezas por hora se encolaron este mes», «cuántos pedidos pasaron por todas las planillas en octubre».",
  permisos: [PERMISOS.PLANILLAS_INDICADORES],
  escribe: false,
  entrada: {
    ...entradaFechas,
    ...entradaPaginacion,
  },
  async ejecutar(a, ctx) {
    const r = rangoFechas(a.desde, a.hasta);
    const pag = resolverPaginacion(a.limite, a.pagina);
    const ind = await indicadores(r.desde, r.hasta);
    const { items, paginacion } = paginarLista(ind.pedidos.detalle, pag);
    const sinDatos = ind.porEstacion.every((e) => e.registros === 0);
    return {
      texto: sinDatos ? textoSinResultados("ningún registro de planilla", { fechas: describirRango(r) }) : `Indicadores de planillas ${describirRango(r)}.`,
      datos: {
        periodo: { desde: ind.desde, hasta: ind.hasta, por_defecto: r.por_defecto },
        link: url(ctx, rutas.indicadores(r.desde, r.hasta)),
        por_planilla: ind.porEstacion,
        piezas_por_dia: ind.porDia,
        mesas_pvc_por_dia: ind.mesasPorDia,
        pedidos: { total: ind.pedidos.total, completos: ind.pedidos.completos, en_proceso: ind.pedidos.enProceso, sin_total: ind.pedidos.sinTotal, paginacion, detalle: items },
      },
    };
  },
});

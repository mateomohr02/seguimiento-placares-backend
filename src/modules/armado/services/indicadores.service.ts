import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { fechaISO, parseFecha } from "../../planillas/schemas/planilla.schema";

// Filas agregadas para el frontend (agrupar y filtrar lo hace él). La fecha es la del parte (diseño.md §24.8). Solo registros vigentes.

const MAX_DIAS = 400;
const DIA = 86_400_000;

/** Rango de fechas: sin «hasta» es hoy; sin «desde», `dias` días terminando en «hasta» (registros: 1, indicadores: 30). Máximo 400 días. */
export function rangoFechas(desdeStr: string | undefined, hastaStr: string | undefined, dias: number) {
  const hoy = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const hasta = hastaStr ? parseFecha(hastaStr, "«hasta»") : hoy;
  const desde = desdeStr ? parseFecha(desdeStr, "«desde»") : new Date(hasta.getTime() - (dias - 1) * DIA);
  if (desde > hasta) throw new AppError("«desde» no puede ser posterior a «hasta».", 400);
  if ((hasta.getTime() - desde.getTime()) / DIA + 1 > MAX_DIAS) throw new AppError(`El rango no puede superar ${MAX_DIAS} días.`, 400);
  return { desde, hasta };
}

export async function indicadores(desdeStr?: string, hastaStr?: string) {
  const { desde, hasta } = rangoFechas(desdeStr, hastaStr, 30);
  const filas = await prisma.armadoRegistro.findMany({
    where: { cancelado_en: null, parte: { fecha: { gte: desde, lte: hasta } } },
    select: {
      tipo: true, pedido_codigo: true, en_app: true, catalogo: true, modelo: true, terminacion: true, tipo_armado: true, subtipo: true, cajones: true,
      codigo_reclamo: true, hora_inicio: true, hora_fin: true,
      piezas: { select: { cantidad: true } }, modulos: { select: { cantidad: true, cajones: true } },
      parte: { select: { fecha: true } },
    },
    orderBy: { creado_en: "asc" },
  });

  const modulos = new Map<string, { fila: Record<string, unknown> & { fecha: string }; cantidad: number; cajones: number }>();
  const reprocesos = new Map<string, { fecha: string; pedido_codigo: string | null; registros: number; piezas: number }>();
  const otros = new Map<string, { fecha: string; registros: number; minutos: number }>();
  const reclamos: { fecha: string; codigo_reclamo: string | null; modulos: number; cajones: number }[] = [];

  for (const r of filas) {
    const fecha = fechaISO(r.parte.fecha);
    if (r.tipo === "NORMAL") {
      const fila = { fecha, pedido_codigo: r.pedido_codigo, catalogo: r.catalogo, modelo: r.modelo, terminacion: r.terminacion, tipo_armado: r.tipo_armado, subtipo: r.subtipo, en_app: r.en_app };
      const k = JSON.stringify(Object.values(fila));
      const a = modulos.get(k) ?? { fila, cantidad: 0, cajones: 0 };
      a.cantidad++;
      a.cajones += r.cajones ?? 0;
      modulos.set(k, a);
    } else if (r.tipo === "REPROCESO") {
      const k = `${fecha}|${r.pedido_codigo}`;
      const a = reprocesos.get(k) ?? { fecha, pedido_codigo: r.pedido_codigo, registros: 0, piezas: 0 };
      a.registros++;
      a.piezas += r.piezas.reduce((t, p) => t + p.cantidad, 0);
      reprocesos.set(k, a);
    } else if (r.tipo === "RECLAMO") {
      reclamos.push({ fecha, codigo_reclamo: r.codigo_reclamo, modulos: r.modulos.reduce((t, m) => t + m.cantidad, 0), cajones: r.modulos.reduce((t, m) => t + m.cantidad * (m.cajones ?? 0), 0) });
    } else if (r.hora_inicio && r.hora_fin) {
      const a = otros.get(fecha) ?? { fecha, registros: 0, minutos: 0 };
      a.registros++;
      a.minutos += Math.max(0, Math.round((r.hora_fin.getTime() - r.hora_inicio.getTime()) / 60000));
      otros.set(fecha, a);
    }
  }

  const porFecha = <T extends { fecha: string }>(l: T[]) => l.sort((a, b) => a.fecha.localeCompare(b.fecha));
  return {
    desde: fechaISO(desde),
    hasta: fechaISO(hasta),
    modulos: porFecha([...modulos.values()].map((a) => ({ ...a.fila, cantidad: a.cantidad, cajones: a.cajones }))),
    reprocesos: porFecha([...reprocesos.values()]),
    reclamos: porFecha(reclamos),
    otros: porFecha([...otros.values()]),
  };
}

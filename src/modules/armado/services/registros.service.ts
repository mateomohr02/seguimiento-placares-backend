import { Prisma, type TipoArmado } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { mismoCodigo } from "../../calidad/services/pedidos";
import { objetivoDeCodigo } from "../../calidad/services/objetivo-codigo";
import { estacionesDeRegistros, exigirEstacionArmado } from "../acceso-armado";
import { registroDTO, registroInclude } from "../dto";
import type { OtroInput, ReclamoInput, ReprocesoInput } from "../armado.schema";
import { avancePedido } from "./avance.service";
import { infoModulo } from "./modulo-info";
import { asegurarParte } from "./partes.service";
import { rangoFechas } from "./indicadores.service";

// Registros de Armado de los cuatro tipos (diseño.md §24.1 y §24.8). Cada uno cuelga del parte del día de la estación.

/** Escaneo del QR (o código manual / etiqueta de pieza): registra el módulo como armado (Normal). Duplicado vigente → YA_ARMADO. */
export async function escanear(u: UsuarioAutenticado, estacionId: string, fecha: string, codigo: string) {
  await exigirEstacionArmado(u, estacionId, "CARGAR"); // 403 antes que un 404 por ID inexistente
  const o = await objetivoDeCodigo(codigo);
  const parte = await asegurarParte(u, estacionId, fecha);
  const modulo = await infoModulo(o);
  const buscarVigente = () =>
    prisma.armadoRegistro.findFirst({ where: { tipo: "NORMAL", pedido_codigo: mismoCodigo(o.pedido_codigo), id_escena: o.id_escena, cancelado_en: null }, include: registroInclude });

  let registro = await buscarVigente();
  let resultado: "ARMADO" | "YA_ARMADO" = "YA_ARMADO";
  if (!registro) {
    try {
      registro = await prisma.armadoRegistro.create({
        data: {
          parte_id: parte.id,
          tipo: "NORMAL",
          pedido_codigo: o.pedido_codigo,
          id_escena: o.id_escena,
          pedido_id: modulo.pedido_id,
          modulo_id: modulo.modulo_id,
          en_app: modulo.en_app,
          origen: o.origen,
          cliente: modulo.cliente,
          descripcion: modulo.descripcion,
          catalogo: modulo.catalogo,
          modelo: modulo.modelo,
          terminacion: modulo.terminacion,
          tipo_armado: modulo.tipo_armado,
          subtipo: modulo.subtipo,
          cajones: modulo.cajones,
          creado_por: u.id,
        },
        include: registroInclude,
      });
      resultado = "ARMADO";
    } catch (e) {
      // Otro puesto lo armó en el mismo instante (índice único parcial).
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      registro = await buscarVigente();
      if (!registro) throw e;
    }
  }
  return { resultado, registro: registroDTO(registro), modulo, avance: o.pedido ? await avancePedido(o.pedido_codigo) : null };
}

/** El módulo de un código para un reproceso: tiene que estar en la app (hay que elegir piezas de su despiece). */
async function objetivoConDespiece(codigo: string) {
  const o = await objetivoDeCodigo(codigo);
  if (!o.modulo) throw new AppError(`El pedido ${o.pedido_codigo} no está cargado en la app: no se pueden elegir piezas de su despiece.`, 404, { motivo: "PEDIDO_NO_EN_APP" });
  return { o, modulo: o.modulo };
}

const piezaDTO = (d: { id: string; articulo: string; descripcion: string | null; medida1: Prisma.Decimal; medida2: Prisma.Decimal; unidades: number }) => ({
  despiece_tipo_id: d.id,
  articulo: d.articulo,
  descripcion: d.descripcion,
  medida1: Number(d.medida1),
  medida2: Number(d.medida2),
  unidades: d.unidades,
});

const despieceDe = (moduloId: string) => prisma.despieceTipo.findMany({ where: { modulo_id: moduloId, estado: { not: "ELIMINADO" } }, orderBy: [{ articulo: "asc" }, { medida1: "desc" }, { medida2: "desc" }] });

/** Reproceso, paso 1: el módulo y las piezas de su despiece para elegir. No escribe. */
export async function identificarReproceso(u: UsuarioAutenticado, estacionId: string, codigo: string) {
  await exigirEstacionArmado(u, estacionId, "CARGAR");
  const { o, modulo } = await objetivoConDespiece(codigo);
  return { modulo: await infoModulo(o), piezas: (await despieceDe(modulo.id)).map(piezaDTO) };
}

export async function crearReproceso(u: UsuarioAutenticado, estacionId: string, fecha: string, body: ReprocesoInput) {
  await exigirEstacionArmado(u, estacionId, "CARGAR");
  const { o, modulo } = await objetivoConDespiece(body.codigo);
  const despiece = new Map((await despieceDe(modulo.id)).map((d) => [d.id, d]));
  const ids = new Set<string>();
  for (const p of body.piezas) {
    const d = despiece.get(p.despiece_tipo_id);
    if (!d) throw new AppError("Una de las piezas no pertenece al despiece de ese módulo.", 400);
    if (ids.has(p.despiece_tipo_id)) throw new AppError("Una pieza está repetida: sumá la cantidad en una sola fila.", 400);
    ids.add(p.despiece_tipo_id);
    if (p.cantidad > d.unidades) throw new AppError(`La pieza ${d.articulo} tiene ${d.unidades} unidad(es) en el despiece: no se pueden reprocesar ${p.cantidad}.`, 400);
  }
  const parte = await asegurarParte(u, estacionId, fecha);
  const info = await infoModulo(o);
  const r = await prisma.armadoRegistro.create({
    data: {
      parte_id: parte.id,
      tipo: "REPROCESO",
      pedido_codigo: o.pedido_codigo,
      id_escena: o.id_escena,
      pedido_id: info.pedido_id,
      modulo_id: info.modulo_id,
      en_app: true,
      origen: o.origen,
      cliente: info.cliente,
      descripcion: info.descripcion,
      catalogo: info.catalogo,
      modelo: info.modelo,
      terminacion: info.terminacion,
      tipo_armado: info.tipo_armado,
      subtipo: info.subtipo,
      observaciones: body.observaciones ?? null,
      creado_por: u.id,
      piezas: {
        create: body.piezas.map((p) => {
          const d = despiece.get(p.despiece_tipo_id)!;
          return { despiece_tipo_id: d.id, cantidad: p.cantidad, descripcion: d.descripcion, articulo: d.articulo, medida1: d.medida1, medida2: d.medida2 };
        }),
      },
    },
    include: registroInclude,
  });
  return registroDTO(r);
}

const modulosReclamo = (m: ReclamoInput["modulos"]) =>
  m.map((x, orden) => ({ cantidad: x.cantidad, tipo_armado: x.tipo_armado as TipoArmado, id_escena: x.id_escena ?? null, descripcion: x.descripcion ?? null, cajones: x.cajones ?? null, orden }));

export async function crearReclamo(u: UsuarioAutenticado, estacionId: string, fecha: string, body: ReclamoInput) {
  await exigirEstacionArmado(u, estacionId, "CARGAR");
  const parte = await asegurarParte(u, estacionId, fecha);
  const r = await prisma.armadoRegistro.create({
    data: { parte_id: parte.id, tipo: "RECLAMO", codigo_reclamo: body.codigo_reclamo, pedido_recorte: body.pedido_recorte ?? null, observaciones: body.observaciones ?? null, creado_por: u.id, modulos: { create: modulosReclamo(body.modulos) } },
    include: registroInclude,
  });
  return registroDTO(r);
}

export async function crearOtro(u: UsuarioAutenticado, estacionId: string, fecha: string, body: OtroInput) {
  await exigirEstacionArmado(u, estacionId, "CARGAR");
  const parte = await asegurarParte(u, estacionId, fecha);
  const r = await prisma.armadoRegistro.create({
    data: { parte_id: parte.id, tipo: "OTRO", hora_inicio: new Date(body.hora_inicio), hora_fin: new Date(body.hora_fin), observaciones: body.observaciones, creado_por: u.id },
    include: registroInclude,
  });
  return registroDTO(r);
}

/** Registro existente de ese tipo y vigente, con el control de acceso de su estación. */
async function registroEditable(u: UsuarioAutenticado, id: string, tipo: "RECLAMO" | "OTRO") {
  const r = await prisma.armadoRegistro.findUnique({ where: { id }, select: { id: true, tipo: true, cancelado_en: true, parte: { select: { estacion_trabajo_id: true } } } });
  if (!r || r.tipo !== tipo) throw new AppError(tipo === "RECLAMO" ? "Reclamo no encontrado." : "Registro no encontrado.", 404);
  await exigirEstacionArmado(u, r.parte.estacion_trabajo_id, "CARGAR");
  if (r.cancelado_en) throw new AppError("El registro está cancelado: no se puede modificar.", 409);
}

export async function editarReclamo(u: UsuarioAutenticado, id: string, body: ReclamoInput) {
  await registroEditable(u, id, "RECLAMO");
  const r = await prisma.$transaction(async (tx) => {
    await tx.armadoRegistroModulo.deleteMany({ where: { registro_id: id } });
    return tx.armadoRegistro.update({
      where: { id },
      data: { codigo_reclamo: body.codigo_reclamo, pedido_recorte: body.pedido_recorte ?? null, observaciones: body.observaciones ?? null, modulos: { create: modulosReclamo(body.modulos) } },
      include: registroInclude,
    });
  });
  return registroDTO(r);
}

export async function editarOtro(u: UsuarioAutenticado, id: string, body: OtroInput) {
  await registroEditable(u, id, "OTRO");
  return registroDTO(await prisma.armadoRegistro.update({ where: { id }, data: { hora_inicio: new Date(body.hora_inicio), hora_fin: new Date(body.hora_fin), observaciones: body.observaciones }, include: registroInclude }));
}

export async function cancelarRegistro(u: UsuarioAutenticado, id: string, motivo: string) {
  const r = await prisma.armadoRegistro.findUnique({ where: { id }, select: { cancelado_en: true, parte: { select: { estacion_trabajo_id: true } } } });
  if (!r) throw new AppError("Registro no encontrado.", 404);
  await exigirEstacionArmado(u, r.parte.estacion_trabajo_id, "CARGAR");
  if (r.cancelado_en) throw new AppError("Este registro ya estaba cancelado.", 409);
  // El filtro cancelado_en: null evita cancelar dos veces si dos puestos lo hacen a la vez.
  const n = await prisma.armadoRegistro.updateMany({ where: { id, cancelado_en: null }, data: { cancelado_en: new Date(), cancelado_por: u.id, motivo_cancelacion: motivo } });
  if (n.count === 0) throw new AppError("Este registro ya estaba cancelado.", 409);
  return registroDTO(await prisma.armadoRegistro.findUniqueOrThrow({ where: { id }, include: registroInclude }));
}

/** Registros por día: el operario ve los de sus estaciones; quien ve todo, todos. Por defecto, hoy. Cada fila trae además `fecha` y `estacion`. */
export async function registros(u: UsuarioAutenticado, desdeStr?: string, hastaStr?: string) {
  const { desde, hasta } = rangoFechas(desdeStr, hastaStr, 1);
  const propias = estacionesDeRegistros(u);
  const filas = await prisma.armadoRegistro.findMany({
    where: { parte: { fecha: { gte: desde, lte: hasta }, ...(propias ? { estacion_trabajo_id: { in: propias } } : {}) } },
    include: registroInclude,
    orderBy: { creado_en: "desc" },
  });
  return filas.map(registroDTO);
}

/** Historial de Escanear (diseño.md §24.6): lo que cargó este usuario en las últimas 24 h, como en Calidad (§23.20). */
export async function misRegistros24h(u: UsuarioAutenticado, ahora = new Date()) {
  const filas = await prisma.armadoRegistro.findMany({
    where: { creado_por: u.id, creado_en: { gte: new Date(ahora.getTime() - 24 * 60 * 60 * 1000) } },
    include: registroInclude,
    orderBy: { creado_en: "desc" },
    take: 300,
  });
  return filas.map(registroDTO);
}

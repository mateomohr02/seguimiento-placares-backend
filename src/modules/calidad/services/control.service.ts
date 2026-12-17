import { Prisma } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import type { UsuarioAutenticado } from "../../auth/auth.middleware";
import { exigirAccesoParte, exigirEstacionCalidad } from "../acceso-calidad";
import { controlDTO, controlInclude, partidaDTO } from "../dto";
import { avancePedido } from "./avance.service";
import { asegurarParte } from "./partes.service";
import { clasificar, objetivoDeCodigo, type Objetivo } from "./objetivo-codigo";
import { mismoCodigo, primeraLinea } from "./pedidos";

async function registrar(u: UsuarioAutenticado, estacionId: string, fecha: string, o: Objetivo) {
  const parte = await asegurarParte(u, estacionId, fecha);
  const buscarVigente = () => prisma.calidadControl.findFirst({ where: { pedido_codigo: mismoCodigo(o.pedido_codigo), id_escena: o.id_escena, cancelado_en: null }, include: controlInclude });

  let control = await buscarVigente();
  let resultado: "CONTROLADO" | "YA_CONTROLADO" = "YA_CONTROLADO";
  if (!control) {
    const clase = await clasificar(o);
    const descripcion = o.descripcionQR ?? (primeraLinea(o.modulo?.partida?.descripcion) || o.modulo?.descripcion) ?? "";
    try {
      control = await prisma.calidadControl.create({
        data: {
          parte_id: parte.id,
          pedido_codigo: o.pedido_codigo,
          id_escena: o.id_escena,
          pedido_id: o.pedido?.id ?? null,
          modulo_id: o.modulo?.id ?? null,
          en_app: !!o.pedido,
          es_accesorio: clase.es_accesorio,
          origen: o.origen,
          cliente: o.cliente,
          descripcion,
          catalogo: clase.catalogo,
          modelo: clase.modelo,
          terminacion: clase.terminacion,
          tipo: clase.tipo,
          controlado_por: u.id,
        },
        include: controlInclude,
      });
      resultado = "CONTROLADO";
    } catch (e) {
      // Otro puesto lo controló en el mismo instante (índice único parcial).
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
      control = await buscarVigente();
      if (!control) throw e;
    }
  }
  return {
    resultado,
    control: controlDTO(control),
    partida: o.modulo?.partida ? partidaDTO(o.modulo.partida) : null,
    avance: o.pedido ? await avancePedido(o.pedido_codigo) : null,
  };
}

/** Escaneo del QR de despacho o de una pieza: marca el módulo como controlado (no cambia el estado de corte de nada). */
export async function escanear(u: UsuarioAutenticado, estacionId: string, fecha: string, codigo: string) {
  await exigirEstacionCalidad(u, estacionId, "FIN_DE_LINEA"); // 403 antes que un 404 por ID inexistente
  return registrar(u, estacionId, fecha, await objetivoDeCodigo(codigo));
}

/** Para etiquetas ilegibles: se elige el módulo a mano. */
export async function controlarModulo(u: UsuarioAutenticado, estacionId: string, fecha: string, moduloId: string) {
  await exigirEstacionCalidad(u, estacionId, "FIN_DE_LINEA");
  const m = await prisma.modulo.findUnique({ where: { id: moduloId }, include: { partida: true, pedido: { select: { id: true, codigo_pedido: true, nombreComercial: true } } } });
  if (!m || m.estado === "ELIMINADO") throw new AppError("Módulo no encontrado.", 404);
  return registrar(u, estacionId, fecha, {
    pedido_codigo: m.pedido.codigo_pedido, id_escena: m.idEscena, origen: "MANUAL", pedido: m.pedido, modulo: m, cliente: m.pedido.nombreComercial, descripcionQR: null,
  });
}

async function controlConAcceso(u: UsuarioAutenticado, id: string) {
  const c = await prisma.calidadControl.findUnique({ where: { id }, include: { ...controlInclude, parte: { select: { estacion_trabajo_id: true } } } });
  if (!c) throw new AppError("Control no encontrado.", 404);
  await exigirAccesoParte(u, c.parte, "FIN_DE_LINEA");
  return c;
}

export async function cancelarControl(u: UsuarioAutenticado, id: string, motivo: string) {
  const c = await controlConAcceso(u, id);
  if (c.cancelado_en) throw new AppError("Esta marca ya estaba cancelada.", 409);
  // El filtro cancelado_en: null evita cancelar dos veces si dos puestos lo hacen a la vez.
  const r = await prisma.calidadControl.updateMany({ where: { id, cancelado_en: null }, data: { cancelado_en: new Date(), cancelado_por: u.id, motivo_cancelacion: motivo } });
  if (r.count === 0) throw new AppError("Esta marca ya estaba cancelada.", 409);
  return controlDTO(await prisma.calidadControl.findUniqueOrThrow({ where: { id }, include: controlInclude }));
}

export async function cambiarAccesorio(u: UsuarioAutenticado, id: string, esAccesorio: boolean) {
  const c = await controlConAcceso(u, id);
  if (c.cancelado_en) throw new AppError("La marca está cancelada: no se puede modificar.", 409);
  if (c.en_app) throw new AppError("Solo se puede cambiar en pedidos que no están en la app: en los demás, accesorio es el capítulo ACCESORIOS de la partida.", 409);
  return controlDTO(await prisma.calidadControl.update({ where: { id }, data: { es_accesorio: esAccesorio }, include: controlInclude }));
}

import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { partidaDesdeRow } from "../../sync/partida";
import { claveModulo, resolverModuloTermo, type ResolucionTermo, type TermoResuelto } from "../../sync/termolaminado";
import { resolverCajones, type CajonesResueltos, type ResolucionCajones } from "../../armado/resolver-cajones";
import { prepararOrden } from "./preparar-orden.service";

export interface ModuloPendienteDTO {
  pedido: string;
  modulo_id: number;
  descripcion: string;
  termo_despiece: number;
  termo_partida: number;
}

// diseño.md §5 / §3.6 — "Agregar orden": trae la cabecera y todas las
// piezas de corte de la orden (placares y cocinas: catálogos 4 y 3) desde TeoWin (solo lectura) y las escribe
// en la base propia dentro de una única transacción. Si ya existe una
// orden activa con el mismo codigoOrdenFabricacion, prepararOrden responde 409 (y, por si hubo una carga
// simultánea, el índice único parcial (§8.3) hace fallar el INSERT: errorController lo traduce a 409).
//
// Termolaminado: el servidor recalcula todo (despiece y partida por módulo). Los módulos donde despiece y
// partida coinciden quedan COINCIDE; los que difieren necesitan una resolución (DESPIECE, PARTIDA o MANUAL).
// Los módulos sin piezas de corte (partida con termolaminado, TeoWin no los corta) también se resuelven y se guardan
// aparte (modulo_termo_sin_corte): no son módulos de corte, pero suman al total del pedido.
// Si falta alguna, responde 422 con la lista de pendientes y NO escribe nada.
export async function syncOrdenFromTeowin(
  codigoOrdenFabricacion: number,
  resoluciones: ResolucionTermo[] = [],
  usuario: string,
  resolucionesCajones: ResolucionCajones[] = [],
) {
  const preparada = await prepararOrden(codigoOrdenFabricacion);
  const { cabecera } = preparada;

  // Resolución de cada módulo (antes de abrir la transacción: si algo falla, no se escribe nada).
  const porClave = new Map<string, ResolucionTermo>();
  for (const r of resoluciones) {
    const k = claveModulo(r.pedido, r.modulo_id);
    if (porClave.has(k)) throw new AppError(`Hay dos resoluciones para el módulo ${r.modulo_id} del pedido ${r.pedido}.`, 400);
    porClave.set(k, r);
  }
  const conocidos = new Set(
    preparada.pedidos.flatMap((p) => [...p.modulos, ...p.sin_piezas].map((m) => claveModulo(m.pedido, m.modulo_id))),
  );
  for (const [k, r] of porClave) {
    if (!conocidos.has(k)) throw new AppError(`El módulo ${r.modulo_id} del pedido ${r.pedido} no pertenece a la orden.`, 400);
  }

  // Cajones (diseño.md §24.4): no bloquea; lo que no se eligió vale el despiece.
  const cajonesPorClave = new Map<string, ResolucionCajones>();
  for (const r of resolucionesCajones) {
    const k = claveModulo(r.pedido, r.modulo_id);
    if (cajonesPorClave.has(k)) throw new AppError(`Hay dos resoluciones de cajones para el módulo ${r.modulo_id} del pedido ${r.pedido}.`, 400);
    cajonesPorClave.set(k, r);
  }
  const conCajones = new Map<string, CajonesResueltos>();
  for (const m of preparada.pedidos.flatMap((p) => p.modulos)) {
    const k = claveModulo(m.pedido, m.modulo_id);
    try {
      conCajones.set(k, resolverCajones(m.cajones_despiece, m.cajones_partida, cajonesPorClave.get(k)));
    } catch (err) {
      throw new AppError(err instanceof Error ? err.message : "Resolución de cajones inválida.", 400);
    }
  }
  const modulosConPiezas = new Set(preparada.pedidos.flatMap((p) => p.modulos.map((m) => claveModulo(m.pedido, m.modulo_id))));
  for (const [k, r] of cajonesPorClave) {
    if (!modulosConPiezas.has(k)) throw new AppError(`El módulo ${r.modulo_id} del pedido ${r.pedido} no pertenece a la orden (cajones).`, 400);
  }

  const resueltos = new Map<string, TermoResuelto>();
  const pendientes: ModuloPendienteDTO[] = [];
  for (const p of preparada.pedidos) {
    // Los módulos sin piezas de corte se resuelven igual que los demás (despiece 0 contra partida N).
    for (const m of [...p.modulos, ...p.sin_piezas]) {
      const k = claveModulo(m.pedido, m.modulo_id);
      let r: TermoResuelto | null;
      try {
        r = resolverModuloTermo(m, porClave.get(k));
      } catch (err) {
        throw new AppError(err instanceof Error ? err.message : "Resolución inválida.", 400);
      }
      if (r) resueltos.set(k, r);
      else {
        pendientes.push({
          pedido: m.pedido,
          modulo_id: m.modulo_id,
          descripcion: m.descripcion,
          termo_despiece: m.termo_despiece,
          termo_partida: m.termo_partida,
        });
      }
    }
  }
  if (pendientes.length > 0) {
    throw new AppError(
      `Hay ${pendientes.length} módulo(s) con diferencia entre despiece y partida sin resolver.`,
      422,
      { pendientes },
    );
  }
  const ahora = new Date();

  return prisma.$transaction(async (tx) => {
    // La orden nueva entra al final de la cartera (posicion = la mayor + 1, contando también eliminadas y archivadas).
    const ultima = await tx.orden.aggregate({ _max: { posicion: true } });
    const orden = await tx.orden.create({
      data: {
        posicion: (ultima._max.posicion ?? -1) + 1,
        codigoOrdenFabricacion: cabecera.numeroOrden,
        numeroOrdenCustom: cabecera.numeroOrdenCustom,
        descripcion: cabecera.descripcion,
        estado: "PENDIENTE",
      },
    });

    for (const p of preparada.pedidos) {
      const pedido = await tx.pedido.create({
        data: {
          orden_id: orden.id,
          codigo_pedido: p.codigo_pedido,
          referencia: p.info?.referencia ?? "",
          nombreComercial: p.info?.nombreComercial ?? "",
          estado: "PENDIENTE",
        },
      });

      for (const s of p.sin_piezas) {
        const termo = resueltos.get(claveModulo(s.pedido, s.modulo_id))!;
        await tx.moduloTermoSinCorte.create({
          data: {
            pedido_id: pedido.id,
            idEscena: s.modulo_id,
            descripcion: s.descripcion,
            termo_despiece: s.termo_despiece,
            termo_partida: s.termo_partida,
            termo_cantidad: termo.cantidad,
            termo_origen: termo.origen,
            termo_resuelto_por: usuario,
            termo_resuelto_en: ahora,
          },
        });
      }

      for (const m of p.modulos) {
        const termo = resueltos.get(claveModulo(m.pedido, m.modulo_id))!;
        const cajones = conCajones.get(claveModulo(m.pedido, m.modulo_id))!;
        const modulo = await tx.modulo.create({
          data: {
            pedido_id: pedido.id,
            idEscena: m.modulo_id,
            descripcion: m.descripcion,
            linea: m.linea,
            estado: "PENDIENTE",
            termo_despiece: m.termo_despiece,
            termo_partida: m.termo_partida,
            termo_cantidad: termo.cantidad,
            termo_origen: termo.origen,
            termo_resuelto_por: termo.resuelto ? usuario : null,
            termo_resuelto_en: termo.resuelto ? ahora : null,
            cajones_despiece: m.cajones_despiece,
            cajones_partida: m.cajones_partida,
            cajones_cantidad: cajones.cantidad,
            cajones_origen: cajones.origen,
            cajones_resuelto_por: cajones.resuelto ? usuario : null,
            cajones_resuelto_en: cajones.resuelto ? ahora : null,
          },
        });

        if (m.partida) {
          await tx.moduloPartida.create({ data: { modulo_id: modulo.id, ...partidaDesdeRow(m.partida) } });
        }

        for (const grupo of m.grupos) {
          const despieceTipo = await tx.despieceTipo.create({
            data: {
              modulo_id: modulo.id,
              familia: grupo.familia,
              articulo: grupo.articulo,
              color: grupo.color,
              descripcion: grupo.pieza_descripcion,
              medida1: grupo.medida1,
              medida2: grupo.medida2,
              medida3: null,
              idCatalogo: grupo.idCatalogo,
              unidades: grupo.idUnicos.length,
              se_termolamina: grupo.se_termolamina,
              estado: "PENDIENTE",
            },
          });

          await tx.piezaFisica.createMany({
            data: grupo.idUnicos.map((idUnico) => ({
              despiece_tipo_id: despieceTipo.id,
              idUnico,
              estado: "PENDIENTE" as const,
            })),
          });
        }
      }
    }

    return tx.orden.findUniqueOrThrow({
      where: { id: orden.id },
      include: { pedidos: { include: { modulos: { select: { linea: true } } } } },
    });
  });
}

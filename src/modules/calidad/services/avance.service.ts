import { prisma } from "../../../config/prisma";
import { agruparAccesorios } from "../accesorios";
import { calcularAvance, type ItemAvance } from "../avance";
import { controlDTO, controlInclude, pedidoTerminadoDTO, pedidoTerminadoInclude } from "../dto";
import { mismoCodigo, pedidoVigente, primeraLinea } from "./pedidos";
import { calidadDeModulos } from "../modulos-calidad";

// Avance de un pedido en Fin de línea (diseño.md §23.7). Los controles se asocian al módulo por pedido_codigo + ID de escena,
// así que una etiqueta escaneada antes de cargar el pedido en la app queda asociada sola cuando se carga.

const descripcionDe = (m: { descripcion: string; partida: { descripcion: string } | null }) => primeraLinea(m.partida?.descripcion) || m.descripcion;

export async function avancePedido(codigo: string) {
  const pedido = await pedidoVigente(codigo);
  const codigoReal = pedido?.codigo_pedido ?? codigo.trim().toUpperCase();
  const controles = await prisma.calidadControl.findMany({
    where: { pedido_codigo: mismoCodigo(codigoReal), cancelado_en: null },
    include: controlInclude,
    orderBy: { controlado_en: "desc" },
  });
  const modulos = pedido
    ? await prisma.modulo.findMany({ where: { pedido_id: pedido.id, estado: { not: "ELIMINADO" } }, include: { partida: true }, orderBy: { idEscena: "asc" } })
    : [];
  const terminado = await prisma.calidadPedidoTerminado.findFirst({
    where: { pedido_codigo: mismoCodigo(codigoReal), anulado_en: null },
    include: pedidoTerminadoInclude,
  });

  const porEscena = new Map(controles.map((c) => [c.id_escena, c]));
  const enModulos = new Set(modulos.map((m) => m.idEscena));
  const items: (ItemAvance & { modulo_id: string | null })[] = [
    ...modulos.map((m) => {
      const c = porEscena.get(m.idEscena);
      const capitulo = m.partida?.capitulo ?? null;
      return {
        modulo_id: m.id,
        es_accesorio: c ? c.es_accesorio : false, // §23.19: el capítulo ACCESORIOS ya no lo hace accesorio
        controlado: !!c,
        tipo: c?.tipo ?? capitulo,
        controlado_en: c?.controlado_en ?? null,
      };
    }),
    // Etiquetas del pedido cuyo ID no es un módulo de la app (p. ej. herrajes): cuentan como controladas.
    ...controles.filter((c) => !enModulos.has(c.id_escena)).map((c) => ({ modulo_id: null, es_accesorio: c.es_accesorio, controlado: true, tipo: c.tipo, controlado_en: c.controlado_en })),
  ];

  const resumen = calcularAvance(items, !!pedido, !!terminado);
  // En la lista del pedido se muestra solo el estado de la estación (diseño.md §23.12); la hora y quién quedan en el registro.
  const estados = await calidadDeModulos(codigoReal, modulos.map((m) => m.idEscena));
  return {
    pedido_codigo: codigoReal,
    pedido_id: pedido?.id ?? null,
    cliente: pedido?.nombreComercial ?? controles.find((c) => c.cliente)?.cliente ?? null,
    en_app: !!pedido,
    modulos: resumen.modulos,
    accesorios: resumen.accesorios,
    por_tipo: resumen.por_tipo,
    modulos_lista: modulos.map((m, i) => {
      const c = porEscena.get(m.idEscena);
      return {
        modulo_id: m.id,
        id_escena: m.idEscena,
        descripcion: descripcionDe(m),
        tipo: items[i].tipo,
        es_accesorio: items[i].es_accesorio,
        largo: m.partida?.largo ?? null,
        alto: m.partida?.alto ?? null,
        profundidad: m.partida?.profundidad ?? null,
        control: c ? { id: c.id, ...(estados.get(m.idEscena) ?? { estado: "Control de Calidad", color: null }) } : null,
      };
    }),
    accesorios_grupos: agruparAccesorios(
      modulos.flatMap((m, i) =>
        items[i].es_accesorio
          ? [{ id_escena: m.idEscena, descripcion: descripcionDe(m), largo: m.partida?.largo ?? null, alto: m.partida?.alto ?? null, profundidad: m.partida?.profundidad ?? null, controlado: items[i].controlado }]
          : [],
      ),
    ),
    pendientes: modulos.flatMap((m, i) => {
      const it = items[i];
      return it.controlado ? [] : [{ modulo_id: m.id, id_escena: m.idEscena, descripcion: descripcionDe(m), tipo: it.tipo, es_accesorio: it.es_accesorio }];
    }),
    controles: controles.map(controlDTO),
    terminado: terminado ? pedidoTerminadoDTO(terminado) : null,
    proponer_terminar: resumen.proponer_terminar,
  };
}
export type AvanceDTO = Awaited<ReturnType<typeof avancePedido>>;

/** Para marcar a mano: pedidos vigentes de la app por código o cliente (máx. 20). */
/** `sinTerminados`: deja afuera los pedidos que ya figuran como terminados (confirmación vigente, cualquier día; diseño.md §23.21). */
export async function buscarPedidos(q: string, sinTerminados = false) {
  const texto = q.trim();
  if (texto.length < 2) return [];
  const terminados = sinTerminados
    ? (await prisma.calidadPedidoTerminado.findMany({ where: { anulado_en: null }, select: { pedido_codigo: true }, distinct: ["pedido_codigo"] })).map((t) => t.pedido_codigo)
    : [];
  const pedidos = await prisma.pedido.findMany({
    where: {
      estado: { not: "ELIMINADO" },
      orden: { estado: { not: "ELIMINADO" } },
      ...(terminados.length ? { codigo_pedido: { notIn: terminados } } : {}),
      OR: [{ codigo_pedido: { contains: texto, mode: "insensitive" } }, { nombreComercial: { contains: texto, mode: "insensitive" } }],
    },
    orderBy: { creado_en: "desc" },
    take: 60,
    select: { id: true, codigo_pedido: true, nombreComercial: true },
  });
  const vistos = new Set<string>();
  return pedidos
    .filter((p) => !vistos.has(p.codigo_pedido.toUpperCase()) && vistos.add(p.codigo_pedido.toUpperCase()))
    .slice(0, 20)
    .map((p) => ({ pedido_codigo: p.codigo_pedido, cliente: p.nombreComercial as string | null, pedido_id: p.id }));
}

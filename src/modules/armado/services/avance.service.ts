import { prisma } from "../../../config/prisma";
import { mismoCodigo, pedidoVigente, primeraLinea } from "../../calidad/services/pedidos";
import { clasificarDesdePartida } from "../../calidad/clasificar-modulo";
import { clasificarArmado } from "../clasificar-armado";
import { cajonesDe, cajonesDeDespiece } from "./modulo-info";

// Avance de un pedido en Armado (diseño.md §24.8): módulos y cajones armados. Los registros Normal se asocian al módulo por
// pedido_codigo + ID de escena, así que lo escaneado antes de cargar el pedido en la app queda asociado solo.
const ESTADO_POR_DEFECTO = "Armado";

export async function avancePedido(codigo: string) {
  const pedido = await pedidoVigente(codigo);
  const codigoReal = pedido?.codigo_pedido ?? codigo.trim().toUpperCase();
  const registros = await prisma.armadoRegistro.findMany({
    where: { tipo: "NORMAL", pedido_codigo: mismoCodigo(codigoReal), cancelado_en: null },
    select: { id: true, id_escena: true, tipo_armado: true, cajones: true, cliente: true, parte: { select: { estacion: { select: { estado: { select: { nombre: true, color: true } } } } } } },
    orderBy: { creado_en: "desc" },
  });
  const modulos = pedido
    ? await prisma.modulo.findMany({ where: { pedido_id: pedido.id, estado: { not: "ELIMINADO" } }, include: { partida: true }, orderBy: { idEscena: "asc" } })
    : [];
  const deDespiece = await cajonesDeDespiece(modulos.map((m) => m.id));
  const porEscena = new Map(registros.map((r) => [r.id_escena, r]));

  const lista = modulos.map((m) => {
    const clase = clasificarDesdePartida(m.linea, m.partida);
    const descripcion = primeraLinea(m.partida?.descripcion) || m.descripcion;
    const r = porEscena.get(m.idEscena);
    const e = r?.parte.estacion.estado;
    return {
      modulo_id: m.id,
      id_escena: m.idEscena,
      descripcion,
      tipo_armado: clasificarArmado(m.linea, clase.tipo, m.partida?.descripcion || descripcion).tipo_armado,
      cajones: cajonesDe(m, deDespiece) as number | null,
      armado: r ? { registro_id: r.id, estado: e?.nombre ?? ESTADO_POR_DEFECTO, color: e?.color ?? null } : null,
    };
  });

  // Sin pedido en la app lo escaneado es todo lo que hay (no hay total contra qué comparar).
  const contables = pedido ? lista.filter((m) => m.tipo_armado !== "OTRO") : registros.filter((r) => r.tipo_armado !== "OTRO");
  const armados = pedido ? (contables as typeof lista).filter((m) => m.armado) : contables;
  const cajonesDe_ = (l: { cajones: number | null }[]) => l.reduce((t, x) => t + (x.cajones ?? 0), 0);
  return {
    pedido_codigo: codigoReal,
    pedido_id: pedido?.id ?? null,
    cliente: pedido?.nombreComercial ?? registros.find((r) => r.cliente)?.cliente ?? null,
    en_app: !!pedido,
    modulos: { total: contables.length, armados: armados.length },
    cajones: { total: cajonesDe_(contables), armados: cajonesDe_(armados) },
    modulos_lista: lista,
  };
}
export type ArmadoAvanceDTO = Awaited<ReturnType<typeof avancePedido>>;

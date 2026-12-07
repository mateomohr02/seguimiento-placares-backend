// Completa el total de termolaminado de los pedidos YA CARGADOS que no lo tienen (los cargados antes de la carga en dos
// pasos), sin eliminar ni recargar la orden: así no se pierden documentos, planos, escenas, hojas de corte ni el vínculo
// con la planificación (diseño.md §21.8). Recalcula de TeoWin (solo SELECT) con la misma regla que la carga.
//   npm run termolaminado:completar                                   vista previa: no escribe nada
//   npm run termolaminado:completar -- --orden=264000001              solo esa orden
//   npm run termolaminado:completar -- --resoluciones=archivo.csv     cómo resolver los módulos con diferencia
//   npm run termolaminado:completar -- --criterio=DESPIECE            criterio para los que no estén en el CSV
//                                     (decisión del usuario del 2026-12-07: DESPIECE para todos)
//   npm run termolaminado:completar -- --aplicar                      escribe (pedido por pedido, en transacción)
// Los módulos donde despiece y partida difieren se resuelven igual que en la carga (DESPIECE, PARTIDA o MANUAL con
// cantidad). Los que no tienen resolución quedan en `termolaminado-pendientes.csv` (en la carpeta actual) con el mismo
// formato que --resoluciones: se completa la columna «origen» (y «cantidad» si es MANUAL) y se vuelve a correr.
// Un pedido con algún módulo sin resolver no se escribe. Usa DATABASE_URL del .env; no toca pedidos que ya tienen total.
import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../src/config/prisma";
import { prepararOrden } from "../src/modules/ordenes/services/preparar-orden.service";
import { planificarTermoPedido, type ModuloAResolver } from "../src/modules/ordenes/services/completar-termo";
import { claveModulo, ORIGENES_TERMO, type ResolucionTermo } from "../src/modules/sync/termolaminado";

const AUTOR = "completar-termolaminado";
const CABECERA = "orden;pedido;modulo_id;descripcion;despiece;partida;origen;cantidad";

function leerResoluciones(archivo: string): Map<string, ResolucionTermo> {
  const out = new Map<string, ResolucionTermo>();
  const lineas = readFileSync(archivo, "utf8").replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  for (const [i, l] of lineas.slice(1).entries()) {
    const c = l.split(";");
    const origen = (c[6] ?? "").trim().toUpperCase();
    if (!origen) continue;
    if (!ORIGENES_TERMO.includes(origen as never) || origen === "COINCIDE") throw new Error(`${archivo}, línea ${i + 2}: origen «${origen}» inválido (DESPIECE, PARTIDA o MANUAL).`);
    const cantidad = c[7]?.trim() ? Number(c[7]) : null;
    out.set(claveModulo(c[1], Number(c[2])), { pedido: c[1], modulo_id: Number(c[2]), origen: origen as ResolucionTermo["origen"], cantidad });
  }
  return out;
}

async function main() {
  const aplicar = process.argv.includes("--aplicar");
  const soloOrden = process.argv.find((x) => x.startsWith("--orden="))?.slice(8);
  const archivoRes = process.argv.find((x) => x.startsWith("--resoluciones="))?.slice(15);
  const resoluciones = archivoRes ? leerResoluciones(archivoRes) : new Map<string, ResolucionTermo>();
  const criterioArg = process.argv.find((x) => x.startsWith("--criterio="))?.slice(11).toUpperCase();
  if (criterioArg && criterioArg !== "DESPIECE" && criterioArg !== "PARTIDA") throw new Error("--criterio tiene que ser DESPIECE o PARTIDA.");
  const criterio = criterioArg as "DESPIECE" | "PARTIDA" | undefined;
  console.log(aplicar ? "MODO APLICAR: se escriben los pedidos completos." : "VISTA PREVIA: no se escribe nada (agregá --aplicar para escribir).");
  if (criterio) console.log(`Módulos con diferencia sin resolución en el CSV: se usa ${criterio}.`);

  const ordenes = await prisma.orden.findMany({
    where: { estado: { not: "ELIMINADO" }, ...(soloOrden ? { codigoOrdenFabricacion: Number(soloOrden) } : {}) },
    orderBy: { codigoOrdenFabricacion: "asc" },
    select: {
      codigoOrdenFabricacion: true,
      numeroOrdenCustom: true,
      pedidos: {
        where: { estado: { not: "ELIMINADO" } },
        select: {
          id: true,
          codigo_pedido: true,
          modulos: { where: { estado: { not: "ELIMINADO" } }, select: { id: true, idEscena: true, termo_cantidad: true } },
          modulosTermoSinCorte: { where: { eliminado_en: null }, select: { id: true } },
        },
      },
    },
  });

  const pendientes: (ModuloAResolver & { orden: number })[] = [];
  const t = { pedidos: 0, yaTenian: 0, completos: 0, conPendientes: 0, escritos: 0, sinCorte: 0, sinDato: 0, errores: 0 };
  for (const o of ordenes) {
    const faltan = o.pedidos.filter((p) => p.modulos.every((m) => m.termo_cantidad === null) && p.modulosTermoSinCorte.length === 0);
    t.pedidos += o.pedidos.length;
    t.yaTenian += o.pedidos.length - faltan.length;
    if (faltan.length === 0) continue;
    let preparada;
    try {
      preparada = await prepararOrden(o.codigoOrdenFabricacion, { aceptarCargada: true });
    } catch (e) {
      t.errores++;
      console.log(`Orden ${o.numeroOrdenCustom}: no se pudo leer de TeoWin (${(e as Error).message}). Se saltea.`);
      continue;
    }
    for (const p of faltan) {
      const deTeowin = preparada.pedidos.find((x) => x.codigo_pedido.trim().toUpperCase() === p.codigo_pedido.trim().toUpperCase());
      if (!deTeowin) {
        t.errores++;
        console.log(`  ${p.codigo_pedido}: TeoWin ya no lo devuelve en la orden ${o.numeroOrdenCustom}. Se saltea.`);
        continue;
      }
      const plan = planificarTermoPedido(p.modulos, deTeowin, resoluciones, criterio);
      const total = [...plan.modulos, ...plan.sinCorte].reduce((s, m) => s + m.r.cantidad, 0);
      t.sinDato += plan.sinDato.length;
      if (plan.pendientes.length > 0) {
        t.conPendientes++;
        pendientes.push(...plan.pendientes.map((m) => ({ ...m, orden: o.codigoOrdenFabricacion })));
        console.log(`  ${p.codigo_pedido}: ${plan.pendientes.length} módulo(s) con diferencia sin resolver → no se completa.`);
        continue;
      }
      t.completos++;
      t.sinCorte += plan.sinCorte.length;
      const extra = [plan.sinCorte.length ? `${plan.sinCorte.length} sin piezas de corte` : "", plan.sinDato.length ? `${plan.sinDato.length} módulo(s) cargado(s) sin dato en TeoWin` : ""].filter(Boolean).join(", ");
      console.log(`  ${p.codigo_pedido}: total ${total}${extra ? ` (${extra})` : ""}`);
      if (!aplicar) continue;
      const ahora = new Date();
      await prisma.$transaction(async (tx) => {
        for (const m of plan.modulos) {
          await tx.modulo.update({
            where: { id: m.id },
            data: {
              termo_despiece: m.termo.termo_despiece,
              termo_partida: m.termo.termo_partida,
              termo_cantidad: m.r.cantidad,
              termo_origen: m.r.origen,
              termo_resuelto_por: m.r.resuelto ? AUTOR : null,
              termo_resuelto_en: m.r.resuelto ? ahora : null,
            },
          });
        }
        if (plan.sinCorte.length) {
          await tx.moduloTermoSinCorte.createMany({
            data: plan.sinCorte.map((s) => ({
              pedido_id: p.id,
              idEscena: s.modulo_id,
              descripcion: s.descripcion,
              termo_despiece: s.termo_despiece,
              termo_partida: s.termo_partida,
              termo_cantidad: s.r.cantidad,
              termo_origen: s.r.origen,
              termo_resuelto_por: AUTOR,
              termo_resuelto_en: ahora,
            })),
          });
        }
      });
      t.escritos++;
    }
  }

  if (pendientes.length) {
    const csv = [CABECERA, ...pendientes.map((m) => [m.orden, m.pedido, m.modulo_id, m.descripcion.replaceAll(";", ","), m.termo_despiece, m.termo_partida, "", ""].join(";"))].join("\r\n");
    writeFileSync("termolaminado-pendientes.csv", "﻿" + csv + "\r\n", "utf8");
    console.log(`\n${pendientes.length} módulo(s) a resolver en termolaminado-pendientes.csv (completá «origen»: DESPIECE, PARTIDA o MANUAL + cantidad).`);
  }
  console.log(
    `\nPedidos: ${t.pedidos}. Ya tenían total: ${t.yaTenian}. Se pueden completar: ${t.completos}${aplicar ? ` (escritos: ${t.escritos})` : ""}. ` +
      `Con módulos sin resolver: ${t.conPendientes}. Filas sin corte: ${t.sinCorte}. Módulos cargados sin dato en TeoWin: ${t.sinDato}. Errores: ${t.errores}.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

import { test } from "node:test";
import assert from "node:assert/strict";
import { planificarTermoPedido } from "./completar-termo";
import type { ModuloPreparado, ModuloSinPiezas } from "./preparar-orden.service";
import type { ResolucionTermo } from "../../sync/termolaminado";

const mod = (modulo_id: number, termo_despiece: number, termo_partida: number): ModuloPreparado => ({
  pedido: "P-1",
  modulo_id,
  descripcion: `M${modulo_id}`,
  linea: "PLACARES",
  grupos: [],
  partida: undefined,
  termo_despiece,
  termo_partida,
  cajones_despiece: 0,
  cajones_partida: null,
});
const sinPiezas = (modulo_id: number, termo_partida: number): ModuloSinPiezas => ({ pedido: "P-1", modulo_id, descripcion: `S${modulo_id}`, termo_despiece: 0, termo_partida });
const res = (...r: ResolucionTermo[]) => new Map(r.map((x) => [`${x.pedido}|${x.modulo_id}`, x]));

test("completar termo: los que coinciden se completan en el módulo cargado", () => {
  const plan = planificarTermoPedido([{ id: "a", idEscena: 1 }], { modulos: [mod(1, 4, 4)], sin_piezas: [] }, new Map());
  assert.deepEqual(plan.modulos.map((m) => [m.id, m.r.origen, m.r.cantidad]), [["a", "COINCIDE", 4]]);
  assert.equal(plan.pendientes.length, 0);
});

test("completar termo: sin resolución queda pendiente; con resolución se usa", () => {
  const p = { modulos: [mod(1, 4, 6)], sin_piezas: [] };
  assert.equal(planificarTermoPedido([{ id: "a", idEscena: 1 }], p, new Map()).pendientes.length, 1);
  const plan = planificarTermoPedido([{ id: "a", idEscena: 1 }], p, res({ pedido: "P-1", modulo_id: 1, origen: "PARTIDA" }));
  assert.deepEqual([plan.modulos[0].r.origen, plan.modulos[0].r.cantidad], ["PARTIDA", 6]);
});

test("completar termo: módulo no cargado va a sin corte (salvo cantidad 0); cargado que no está en TeoWin queda sin dato", () => {
  const plan = planificarTermoPedido(
    [{ id: "a", idEscena: 1 }, { id: "b", idEscena: 9 }],
    { modulos: [mod(1, 2, 2), mod(2, 3, 3), mod(3, 0, 0)], sin_piezas: [sinPiezas(4, 5)] },
    res({ pedido: "P-1", modulo_id: 4, origen: "PARTIDA" }),
  );
  assert.deepEqual(plan.modulos.map((m) => m.id), ["a"]);
  assert.deepEqual(plan.sinCorte.map((s) => [s.modulo_id, s.r.cantidad]), [[2, 3], [4, 5]]);
  assert.deepEqual(plan.sinDato, [9]);
});

test("completar termo: un «sin piezas» que ya está cargado como módulo se completa en el módulo", () => {
  const plan = planificarTermoPedido([{ id: "a", idEscena: 4 }], { modulos: [], sin_piezas: [sinPiezas(4, 5)] }, res({ pedido: "P-1", modulo_id: 4, origen: "DESPIECE" }));
  assert.deepEqual(plan.modulos.map((m) => [m.id, m.r.cantidad]), [["a", 0]]);
  assert.equal(plan.sinCorte.length, 0);
});

test("completar termo: el criterio general resuelve lo que no está en el CSV; el CSV manda", () => {
  const p = { modulos: [mod(1, 4, 6), mod(2, 1, 0)], sin_piezas: [sinPiezas(3, 2)] };
  const plan = planificarTermoPedido([{ id: "a", idEscena: 1 }, { id: "b", idEscena: 2 }], p, res({ pedido: "P-1", modulo_id: 1, origen: "PARTIDA" }), "DESPIECE");
  assert.equal(plan.pendientes.length, 0);
  assert.deepEqual(plan.modulos.map((m) => [m.id, m.r.origen, m.r.cantidad]), [["a", "PARTIDA", 6], ["b", "DESPIECE", 1]]);
  assert.equal(plan.sinCorte.length, 0); // sin piezas con despiece 0 → cantidad 0, no se guarda
});

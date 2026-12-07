import { test } from "node:test";
import assert from "node:assert/strict";
import { toOrdenPreviewDTO, type ModuloPreparado, type OrdenPreparada } from "./preparar-orden.service";
import { resolverModuloTermo, totalTermo } from "../../sync/termolaminado";

const modulo = (modulo_id: number, termo_despiece: number, termo_partida: number): ModuloPreparado => ({
  pedido: "P-1",
  modulo_id,
  descripcion: `M${modulo_id}`,
  linea: "PLACARES",
  grupos: [],
  partida: undefined,
  termo_despiece,
  termo_partida,
});

const orden = (sinPiezas: number[]): OrdenPreparada => ({
  cabecera: { numeroOrden: 1, numeroOrdenCustom: "X", descripcion: "" } as OrdenPreparada["cabecera"],
  pedidos: [
    {
      codigo_pedido: "P-1",
      info: null,
      modulos: [modulo(1, 4, 4), modulo(2, 3, 5)],
      sin_piezas: sinPiezas.map((n, i) => ({ pedido: "P-1", modulo_id: 50 + i, descripcion: "S", termo_despiece: 0 as const, termo_partida: n })),
    },
  ],
});

test("previsualizar: despiece del pedido no cuenta los sin piezas; partida sí; modulos[] trae todos", () => {
  const p = toOrdenPreviewDTO(orden([2, 1])).pedidos[0];
  assert.equal(p.termo_despiece, 7);
  assert.equal(p.termo_partida, 4 + 5 + 2 + 1);
  assert.equal(p.modulos.length, 2);
  assert.deepEqual(p.modulos_sin_piezas.map((m) => [m.termo_despiece, m.coincide]), [[0, false], [0, false]]);
  assert.equal(p.coincide, false);
});

test("un pedido con módulos coincidentes pero con sin piezas no coincide y hay diferencias", () => {
  const o = orden([2]);
  o.pedidos[0].modulos = [modulo(1, 4, 4)];
  const dto = toOrdenPreviewDTO(o);
  assert.equal(dto.pedidos[0].coincide, false);
  assert.equal(dto.hayDiferencias, true);
});

test("sin módulos sin piezas el contrato queda como antes", () => {
  const o = orden([]);
  o.pedidos[0].modulos = [modulo(1, 4, 4)];
  const dto = toOrdenPreviewDTO(o);
  assert.equal(dto.pedidos[0].coincide, true);
  assert.equal(dto.hayDiferencias, false);
  assert.deepEqual(dto.pedidos[0].modulos_sin_piezas, []);
});

test("fórmula del frontend: despiece del pedido + Σ(elegido − despiece) da el total que se guarda", () => {
  const dto = toOrdenPreviewDTO(orden([2, 1])).pedidos[0];
  // M2 (3 vs 5) por PARTIDA = 5, sin piezas 2 por PARTIDA = 2, sin piezas 1 por MANUAL = 0.
  const elegidos = [{ despiece: 3, cantidad: 5 }, { despiece: 0, cantidad: 2 }, { despiece: 0, cantidad: 0 }];
  const enVivo = dto.termo_despiece + elegidos.reduce((n, e) => n + e.cantidad - e.despiece, 0);
  // Lo que guarda el backend: M1 COINCIDE 4, M2 PARTIDA 5, sin piezas 2 y 0.
  const guardado = totalTermo([4, 5, 2, 0]);
  assert.equal(enVivo, guardado);
  assert.equal(guardado, 11);
});

test("un módulo sin piezas necesita resolución y MANUAL/PARTIDA/DESPIECE funcionan con despiece 0", () => {
  const m = { pedido: "P-1", modulo_id: 50, termo_despiece: 0, termo_partida: 2 };
  assert.equal(resolverModuloTermo(m, undefined), null);
  assert.equal(resolverModuloTermo(m, { pedido: "P-1", modulo_id: 50, origen: "PARTIDA" })?.cantidad, 2);
  assert.equal(resolverModuloTermo(m, { pedido: "P-1", modulo_id: 50, origen: "DESPIECE" })?.cantidad, 0);
  assert.equal(resolverModuloTermo(m, { pedido: "P-1", modulo_id: 50, origen: "MANUAL", cantidad: 7 })?.cantidad, 7);
});

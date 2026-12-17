import { test } from "node:test";
import assert from "node:assert/strict";
import type { TeowinModuloOculto3D } from "../../sync/teowin-orden.types";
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
  cajones_despiece: 3,
  cajones_partida: null,
});

const orden = (sinPiezas: number[], ocultos_3d: TeowinModuloOculto3D[] = []): OrdenPreparada => ({
  cabecera: { numeroOrden: 1, numeroOrdenCustom: "X", descripcion: "" } as OrdenPreparada["cabecera"],
  pedidos: [
    {
      codigo_pedido: "P-1",
      info: null,
      modulos: [modulo(1, 4, 4), modulo(2, 3, 5)],
      sin_piezas: sinPiezas.map((n, i) => ({ pedido: "P-1", modulo_id: 50 + i, descripcion: "S", termo_despiece: 0 as const, termo_partida: n })),
    },
  ],
  ocultos_3d,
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

test("ocultos 3D: lista a nivel de orden, ordenada, con articulo FAMILIA/ARTICULO y descripción por defecto", () => {
  const dto = toOrdenPreviewDTO(
    orden([], [
      { pedido: "P-2", modulo_id: 9, familia: "C ", articulo: "HEL-W ", descripcion: null },
      { pedido: "P-1", modulo_id: 2, familia: "PLP", articulo: "BI-AJG", descripcion: "PLACA" },
    ]),
  );
  // P-2 no tiene piezas de corte (no está en pedidos[]) y aparece igual.
  assert.deepEqual(dto.modulos_ocultos_3d, [
    { pedido: "P-1", modulo_id: 2, descripcion: "PLACA", articulo: "PLP/BI-AJG" },
    { pedido: "P-2", modulo_id: 9, descripcion: "Módulo 9", articulo: "C/HEL-W" },
  ]);
});

test("ocultos 3D: marca oculto_3d en modulos y en modulos_sin_piezas", () => {
  const oculto = (modulo_id: number): TeowinModuloOculto3D => ({ pedido: "P-1", modulo_id, familia: "F", articulo: "A", descripcion: null });
  const p = toOrdenPreviewDTO(orden([2], [oculto(2), oculto(50)])).pedidos[0];
  assert.deepEqual(p.modulos.map((m) => m.oculto_3d), [false, true]);
  assert.deepEqual(p.modulos_sin_piezas.map((m) => m.oculto_3d), [true]);
});

test("ocultos 3D: no cambian coincide, hayDiferencias ni totales", () => {
  const ocultos: TeowinModuloOculto3D[] = [{ pedido: "P-1", modulo_id: 2, familia: "F", articulo: "A", descripcion: null }];
  const sin = toOrdenPreviewDTO(orden([2]));
  const con = toOrdenPreviewDTO(orden([2], ocultos));
  assert.equal(con.hayDiferencias, sin.hayDiferencias);
  const [a, b] = [sin.pedidos[0], con.pedidos[0]];
  assert.deepEqual(
    [b.termo_despiece, b.termo_partida, b.coincide, b.modulos.map((m) => m.coincide)],
    [a.termo_despiece, a.termo_partida, a.coincide, a.modulos.map((m) => m.coincide)],
  );
});

test("sin ocultos: lista vacía", () => {
  const dto = toOrdenPreviewDTO(orden([2]));
  assert.deepEqual(dto.modulos_ocultos_3d, []);
  const p = dto.pedidos[0];
  assert.ok([...p.modulos, ...p.modulos_sin_piezas].every((m) => m.oculto_3d === false));
});

test("previsualizar: cajones del despiece contra el número de la partida (diseño.md §24.4)", () => {
  const o = orden([]);
  o.pedidos[0].modulos = [
    { ...modulo(1, 0, 0), cajones_despiece: 3, cajones_partida: 3 },
    { ...modulo(2, 0, 0), cajones_despiece: 2, cajones_partida: 3 },
    { ...modulo(3, 0, 0), cajones_despiece: 2, cajones_partida: null },
  ];
  const dto = toOrdenPreviewDTO(o);
  assert.deepEqual(dto.pedidos[0].modulos.map((m) => [m.cajones_despiece, m.cajones_partida, m.cajones_coincide, m.partida_texto]), [[3, 3, true, null], [2, 3, false, null], [2, null, true, null]]);
  assert.equal(dto.hay_diferencias_cajones, true);
  assert.equal(dto.hayDiferencias, false); // el aviso de cajones no toca el del termolaminado
  o.pedidos[0].modulos = o.pedidos[0].modulos.slice(0, 1);
  assert.equal(toOrdenPreviewDTO(o).hay_diferencias_cajones, false);
});

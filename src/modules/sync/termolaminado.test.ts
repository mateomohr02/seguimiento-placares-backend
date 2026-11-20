import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparDespiece, piezasSinEtiqueta } from "./agrupar-despiece";
import {
  contarLineasPartida,
  resolverModuloTermo,
  seTermolamina,
  termoDePartida,
  totalTermo,
  type ModuloTermo,
} from "./termolaminado";
import type { TeowinDespieceRow } from "./teowin-orden.types";

function fila(p: Partial<TeowinDespieceRow>): TeowinDespieceRow {
  return {
    orden_fabricacion: 1,
    pedido: "P-1",
    modulo_id: 10,
    pieza_tipo_id: 100,
    familia: "PZD",
    articulo: "PP",
    color: "PG",
    idCatalogo: 3,
    medida1: 700,
    medida2: 500,
    unidades: 1,
    idunico: null,
    pieza_descripcion: null,
    tablero_familia: "MDF",
    padre_familia: "PLP",
    padre_articulo: "B-AJG",
    se_termolamina: true,
    ...p,
  };
}

// ---- agruparDespiece ----

test("N etiquetas de una fila = N piezas con su idUnico", () => {
  const g = agruparDespiece([fila({ idunico: 11 }), fila({ idunico: 12 }), fila({ idunico: 13 })]);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].idUnicos, [11, 12, 13]);
});

test("una fila con unidades 0,5 es una pieza entera", () => {
  const g = agruparDespiece([fila({ unidades: 0.5 })]);
  assert.deepEqual(g[0].idUnicos, [null]);
});

test("filas sin etiqueta distintas no se agrupan entre sí (aunque tengan mismas medidas)", () => {
  const g = agruparDespiece([
    fila({ pieza_tipo_id: 1, unidades: 0.5 }),
    fila({ pieza_tipo_id: 2, unidades: 0.5 }),
    fila({ pieza_tipo_id: 3, unidades: 0.25 }),
    fila({ pieza_tipo_id: 4, unidades: 0.25 }),
  ]);
  assert.equal(g.length, 4);
  assert.equal(g.reduce((n, x) => n + x.idUnicos.length, 0), 4);
});

test("sin etiquetas: unidades entero > 1 = esa cantidad de piezas", () => {
  const g = agruparDespiece([fila({ unidades: 3 })]);
  assert.deepEqual(g[0].idUnicos, [null, null, null]);
  assert.equal(piezasSinEtiqueta(1), 1);
  assert.equal(piezasSinEtiqueta(0), 1);
});

test("filas distintas con etiquetas no se mezclan", () => {
  const g = agruparDespiece([
    fila({ pieza_tipo_id: 1, idunico: 1 }),
    fila({ pieza_tipo_id: 2, idunico: 2 }),
    fila({ pieza_tipo_id: 1, idunico: 3 }),
  ]);
  assert.equal(g.length, 2);
  assert.deepEqual(g.find((x) => x.pieza_tipo_id === 1)?.idUnicos, [1, 3]);
});

test("el grupo lleva se_termolamina", () => {
  const g = agruparDespiece([fila({ pieza_tipo_id: 1, se_termolamina: false }), fila({ pieza_tipo_id: 2, se_termolamina: true })]);
  assert.deepEqual(g.map((x) => x.se_termolamina), [false, true]);
});

// ---- seTermolamina ----

test("se termolamina si el tablero hijo es MDF", () => {
  assert.equal(seTermolamina({ tablero_familia: "MDF", padre_familia: "PLP", padre_articulo: "B-AJG" }), true);
  assert.equal(seTermolamina({ tablero_familia: "mdf" }), true);
});

test("no se termolamina con otros tableros", () => {
  for (const f of ["AGL", "FBP", "CHAP", "COMPA"]) assert.equal(seTermolamina({ tablero_familia: f }), false);
});

test("patas curvas (padre PTCPM/PTCPT con P_CURV/P_CUR_B) no se termolaminan", () => {
  assert.equal(seTermolamina({ tablero_familia: "MDF", padre_familia: "PTCPT", padre_articulo: "P_CURV" }), false);
  assert.equal(seTermolamina({ tablero_familia: "MDF", padre_familia: "PTCPM", padre_articulo: "P_CUR_B" }), false);
});

test("PTCPT con otro artículo (placa lateral con pata curva) sí se termolamina", () => {
  assert.equal(seTermolamina({ tablero_familia: "MDF", padre_familia: "PTCPT", padre_articulo: "PLPC" }), true);
});

// ---- partida ----

test("cuenta las líneas con entero + TERMOLAMINADO y quita el prefijo de composición", () => {
  const d = [
    "MUEBLE BAJO",
    "COMPOSICIÓN DEL ARTÍCULO: 2 PUERTA TERMOLAMINADO EN MACADAMIA",
    "3 FRENTE DE CAJON TERMOLAMINADO EN BLANCO",
    "1 TIRADOR DE ALUMINIO",
  ].join("\r\n");
  assert.equal(contarLineasPartida(d).porUnidad, 5);
});

test("excluye AJUSTE y color final melamina", () => {
  const d = [
    "2 PUERTA TERMOLAMINADO EN BLANCO",
    "1 AJUSTE TERMOLAMINADO EN BLANCO",
    "4 PUERTA TERMOLAMINADO EN MELAMINA BLANCO",
    "FALSO AJUSTE",
  ].join("\n");
  const c = contarLineasPartida(d);
  assert.equal(c.porUnidad, 2);
  assert.equal(c.ajuste, 1);
  assert.equal(c.melamina, 4);
});

test("el color final es lo que sigue al último EN", () => {
  assert.equal(contarLineasPartida("2 PUERTA TERMOLAMINADO EN GRIS EN MELAMINA NEGRA").porUnidad, 0);
  assert.equal(contarLineasPartida("2 PUERTA MELAMINA EN TERMOLAMINADO").porUnidad, 2); // sin ' EN ' posterior: cuenta
});

test("multiplica por las unidades de la partida", () => {
  assert.equal(termoDePartida("3 PUERTA TERMOLAMINADO EN BLANCO", 2), 6);
  assert.equal(termoDePartida("3 PUERTA TERMOLAMINADO EN BLANCO", null), 3);
  assert.equal(termoDePartida(null, 4), 0);
});

// ---- resolución ----

const mod = (d: number, p: number): ModuloTermo => ({ pedido: "P-1", modulo_id: 1, termo_despiece: d, termo_partida: p });

test("si coinciden queda COINCIDE sin resolución", () => {
  assert.deepEqual(resolverModuloTermo(mod(3, 3), undefined), { origen: "COINCIDE", cantidad: 3, resuelto: false });
});

test("si difieren y no hay resolución devuelve null (pendiente)", () => {
  assert.equal(resolverModuloTermo(mod(3, 0), undefined), null);
});

test("DESPIECE y PARTIDA ignoran la cantidad enviada", () => {
  assert.equal(resolverModuloTermo(mod(3, 0), { pedido: "P-1", modulo_id: 1, origen: "DESPIECE", cantidad: 99 })?.cantidad, 3);
  assert.equal(resolverModuloTermo(mod(3, 0), { pedido: "P-1", modulo_id: 1, origen: "PARTIDA", cantidad: 99 })?.cantidad, 0);
});

test("MANUAL exige entero >= 0", () => {
  const r = (cantidad: number | null) => () => resolverModuloTermo(mod(3, 0), { pedido: "P-1", modulo_id: 1, origen: "MANUAL", cantidad });
  assert.throws(r(-1));
  assert.throws(r(1.5));
  assert.throws(r(null));
  assert.equal(resolverModuloTermo(mod(3, 0), { pedido: "P-1", modulo_id: 1, origen: "MANUAL", cantidad: 0 })?.cantidad, 0);
});

test("totalTermo suma y devuelve null sin datos", () => {
  assert.equal(totalTermo([1, null, 2]), 3);
  assert.equal(totalTermo([null, undefined]), null);
  assert.equal(totalTermo([]), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcularExcesos,
  codigoSegunTipo,
  errorDeCodigo,
  esCodigoReclamo,
  mensajeExceso,
  resolverTipo,
  restanteDe,
  sumarPorCodigo,
} from "./tipo-registro";

test("código de reclamo: HT- y dígitos", () => {
  assert.ok(esCodigoReclamo("HT-1234"));
  assert.ok(!esCodigoReclamo("HT-"));
  assert.ok(!esCodigoReclamo("HT1234"));
  assert.ok(!esCodigoReclamo("HT-12A"));
  assert.ok(!esCodigoReclamo("26-02555"));
});

test("MUESTRAS fija el código; el resto lo normaliza", () => {
  assert.equal(codigoSegunTipo("MUESTRAS", "lo que sea"), "MUESTRA");
  assert.equal(codigoSegunTipo("CANTOS", " abc-1 "), "ABC-1");
});

test("errorDeCodigo por tipo", () => {
  const ok = { existe: true, total: 42 };
  assert.equal(errorDeCodigo("PEDIDO", "26-1", ok, true), null);
  assert.match(errorDeCodigo("PEDIDO", "26-1", undefined, true)!, /no está cargado en la app o no tiene piezas/);
  assert.match(errorDeCodigo("PEDIDO", "26-1", { existe: true, total: null }, true)!, /no tiene piezas/);
  assert.match(errorDeCodigo("PEDIDO", "26-1", { existe: true, total: 0 }, true)!, /no tiene piezas/);
  assert.equal(errorDeCodigo("REPROCESO", "26-1", { existe: true, total: null }, true), null);
  assert.match(errorDeCodigo("REPROCESO", "26-1", undefined, true)!, /no está cargado/);
  assert.equal(errorDeCodigo("RECLAMO", "HT-9", undefined, true), null);
  assert.match(errorDeCodigo("RECLAMO", "26-1", undefined, true)!, /HT-/);
  assert.equal(errorDeCodigo("CANTOS", "lo que sea", undefined, true), null);
  assert.equal(errorDeCodigo("ANTERIOR", "x", undefined, true), null);
  // Borrador: no se rechaza un código a medio tipear.
  assert.equal(errorDeCodigo("PEDIDO", "26-0", undefined, false), null);
  assert.equal(errorDeCodigo("RECLAMO", "H", undefined, false), null);
});

test("resolverTipo: compatibilidad y ANTERIOR", () => {
  assert.equal(resolverTipo(undefined, "ANTERIOR"), "ANTERIOR");
  assert.equal(resolverTipo(undefined, "PEDIDO"), "PEDIDO");
  assert.throws(() => resolverTipo(undefined, undefined), /falta el tipo/);
  assert.equal(resolverTipo("ANTERIOR", "ANTERIOR"), "ANTERIOR");
  assert.throws(() => resolverTipo("ANTERIOR", undefined), /solo existe en registros viejos/);
  assert.throws(() => resolverTipo("ANTERIOR", "PEDIDO"), /solo existe/);
  assert.equal(resolverTipo("PEDIDO", "ANTERIOR"), "PEDIDO");
  assert.equal(resolverTipo("CANTOS", undefined), "CANTOS");
});

test("tope: martes 22 de 42 en Lijado, el miércoles quedan 20; Encolado sigue con 42", () => {
  const totales = new Map<string, number | null>([["26-02555", 42]]);
  const lijadoCargado = new Map([["26-02555", 22]]);
  const encoladoCargado = new Map<string, number>();
  assert.equal(restanteDe(42, 22), 20);
  assert.deepEqual(calcularExcesos(sumarPorCodigo([{ codigo: "26-02555", cantidad: 20 }]), totales, lijadoCargado), []);
  const ex = calcularExcesos(sumarPorCodigo([{ codigo: "26-02555", cantidad: 25 }]), totales, lijadoCargado);
  assert.equal(ex.length, 1);
  assert.equal(mensajeExceso(ex[0]), "26-02555: quedan 20 de 42, intentaste cargar 25");
  assert.deepEqual(calcularExcesos(sumarPorCodigo([{ codigo: "26-02555", cantidad: 42 }]), totales, encoladoCargado), []);
});

test("tope: varias filas del mismo pedido se suman (sin distinguir mayúsculas); sin total no hay tope", () => {
  const totales = new Map<string, number | null>([["A-1", 10], ["B-2", null]]);
  const intentos = sumarPorCodigo([
    { codigo: "a-1", cantidad: 6 },
    { codigo: "A-1", cantidad: 5 },
    { codigo: "B-2", cantidad: 999 },
    { codigo: "", cantidad: 5 },
  ]);
  const ex = calcularExcesos(intentos, totales, new Map());
  assert.deepEqual(ex.map(mensajeExceso), ["A-1: quedan 10 de 10, intentaste cargar 11"]);
  // Pedido ya completo en otras planillas: restante 0, nunca negativo.
  const ex2 = calcularExcesos(new Map([["A-1", 1]]), totales, new Map([["A-1", 12]]));
  assert.equal(ex2[0].restante, 0);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { estadoPedido, porHora } from "./indicadores-calculo";

const est = (...x: [string, number, number][]) => x.map(([estacion, registros, cargado]) => ({ estacion, registros, cargado }));

test("estadoPedido: completo cuando las tres planillas llegan al total", () => {
  const r = estadoPedido(10, est(["LIJADO", 2, 10], ["ENCOLADO", 1, 10], ["PVC", 1, 12]));
  assert.equal(r.completo, true);
  assert.equal(r.siguiente, null);
  assert.equal(r.faltan.get("PVC"), 0);
});

test("estadoPedido: faltan y siguiente por la primera estación con faltante", () => {
  const r = estadoPedido(10, est(["LIJADO", 1, 10], ["ENCOLADO", 1, 4], ["PVC", 0, 0]));
  assert.equal(r.completo, false);
  assert.equal(r.faltan.get("ENCOLADO"), 6);
  assert.equal(r.faltan.get("PVC"), 10);
  assert.equal(r.siguiente, "ENCOLADO");
});

test("estadoPedido: sin total no hay faltan ni completo; siguiente = primera sin registros", () => {
  const r = estadoPedido(null, est(["LIJADO", 1, 0], ["ENCOLADO", 0, 0], ["PVC", 0, 0]));
  assert.equal(r.faltan.get("LIJADO"), null);
  assert.equal(r.completo, false);
  assert.equal(r.siguiente, "ENCOLADO");
  assert.equal(estadoPedido(null, est(["LIJADO", 1, 0])).siguiente, null);
});

test("porHora: null sin minutos y un decimal", () => {
  assert.equal(porHora(10, 0), null);
  assert.equal(porHora(10, 90), 6.7);
});

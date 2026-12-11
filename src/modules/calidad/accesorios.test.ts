import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparAccesorios, type AccesorioItem } from "./accesorios";

const a = (id_escena: number, descripcion: string, largo: number | null, controlado: boolean, alto: number | null = 10, profundidad: number | null = 5): AccesorioItem => ({
  id_escena, descripcion, largo, alto, profundidad, controlado,
});

test("misma descripción y medidas: un grupo con conteo de controlados", () => {
  const g = agruparAccesorios([a(30, "ESQUINERO PARA ZÓCALO", 100, true), a(10, "Esquinero para zócalo ", 100, false), a(20, "ESQUINERO  PARA ZÓCALO", 100, true)]);
  assert.deepEqual(g, [{ descripcion: "ESQUINERO PARA ZÓCALO", largo: 100, alto: 10, profundidad: 5, total: 3, controlados: 2, ids_escena: [10, 20, 30] }]);
});

test("medidas distintas (o ausentes): grupos separados", () => {
  const g = agruparAccesorios([a(1, "ZÓCALO", 100, true), a(2, "ZÓCALO", 200, false), a(3, "ZÓCALO", null, false), a(4, "ZÓCALO", 100, false, 11)]);
  assert.equal(g.length, 4);
  assert.deepEqual(g.map((x) => x.ids_escena), [[1], [4], [2], [3]]);
});

test("sin accesorios: lista vacía", () => assert.deepEqual(agruparAccesorios([]), []));

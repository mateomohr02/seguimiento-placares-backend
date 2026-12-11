import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularAvance, type ItemAvance } from "./avance";

const it = (tipo: string | null, controlado: boolean, es_accesorio = false, dia = 1): ItemAvance => ({
  tipo, controlado, es_accesorio, controlado_en: controlado ? new Date(Date.UTC(2026, 11, dia)) : null,
});

test("propone terminar cuando solo faltan accesorios", () => {
  const r = calcularAvance([it("BAJOS", true), it("ALTOS", true), it("ACC", false, true)], true, false);
  assert.deepEqual(r.modulos, { total: 2, controlados: 2 });
  assert.deepEqual(r.accesorios, { total: 1, controlados: 0 });
  assert.equal(r.proponer_terminar, true);
});

test("no propone si falta un módulo, si ya está terminado, si no está en la app o si no hay módulos", () => {
  assert.equal(calcularAvance([it("BAJOS", true), it("ALTOS", false)], true, false).proponer_terminar, false);
  assert.equal(calcularAvance([it("BAJOS", true)], true, true).proponer_terminar, false);
  assert.equal(calcularAvance([it("BAJOS", true)], false, false).proponer_terminar, false);
  assert.equal(calcularAvance([it("ACC", true, true)], true, false).proponer_terminar, false);
});

test("por_tipo: solo módulos, ordenado, con el último control", () => {
  const r = calcularAvance([it("BAJOS", true, false, 2), it("BAJOS", true, false, 5), it("BAJOS", false), it(null, false), it("ACC", true, true)], true, false);
  assert.deepEqual(r.por_tipo, [
    { tipo: "BAJOS", total: 3, controlados: 2, ultimo_control: "2026-12-05T00:00:00.000Z" },
    { tipo: null, total: 1, controlados: 0, ultimo_control: null },
  ]);
});

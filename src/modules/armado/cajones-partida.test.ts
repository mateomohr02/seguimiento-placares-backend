import { test } from "node:test";
import assert from "node:assert/strict";
import { cajonesDePartida } from "./cajones-partida";
import { cajonesCoinciden, cajonesPartidaDe, resolverCajones } from "./resolver-cajones";

test("cajonesDePartida: números del título, internos y casos de 26-02555", () => {
  const casos: [string | null, number | null][] = [
    ["BAJO CAJONERO CIRO TANDEMBOX 2 CAJONES CON CAJÓN INTERNO", 3],
    ["BAJO CIRO+ IZQUIERDO CON 3 CAJONES INTERNOS", 3],
    ["CAJONERA COLGANTE CIEGA PANTALONERA 2 CAJ. INTERNO", 2],
    ["BAJO CAJONERO URBAN TANDEMBOX 3 CAJONES GUIAS EH", 3],
    ["BAJO CAJONERO TANDEMBOX 1 CAJÓN H360", 1],
    ["CAJONERA COLGANTE 2 CAJON Y 1 CAJON PANTALONERO P/ PLACARES", 3],
    ["COLUMNA OBRA CON 4 CAJONES Y ESTANTES", 4],
    ["BAJO CAJONERO CIRO BACHA", null],
    ["", null],
    [null, null],
    // Solo cuenta la primera línea: las demás nombran frentes y guías.
    ["BAJO CAJONERO TANDEMBOX 3 CAJONES\n2 FREN DE CAJON MODELO PURA\n1 FREN DE CAJON", 3],
    ["1 FREN DE CAJON URBAN INFERIOR\nBajo cajonero Urba 3 Cajones", null],
    ["2 CAJONERAS", null],
  ];
  for (const [txt, esperado] of casos) assert.equal(cajonesDePartida(txt), esperado, String(txt));
});

test("cajonesPartidaDe multiplica por las unidades de la partida", () => {
  assert.equal(cajonesPartidaDe("BAJO 3 CAJONES", 2), 6);
  assert.equal(cajonesPartidaDe("BAJO 3 CAJONES", null), 3);
  assert.equal(cajonesPartidaDe("BAJO CAJONERO BACHA", 2), null);
});

test("resolverCajones: coincide, sin resolución = despiece, partida y manual", () => {
  assert.deepEqual(resolverCajones(3, 3, undefined), { origen: "COINCIDE", cantidad: 3, resuelto: false });
  assert.deepEqual(resolverCajones(2, null, undefined), { origen: "COINCIDE", cantidad: 2, resuelto: false });
  assert.deepEqual(resolverCajones(2, 3, undefined), { origen: "DESPIECE", cantidad: 2, resuelto: false });
  assert.deepEqual(resolverCajones(2, 3, { origen: "DESPIECE" }), { origen: "DESPIECE", cantidad: 2, resuelto: true });
  assert.deepEqual(resolverCajones(2, 3, { origen: "PARTIDA" }), { origen: "PARTIDA", cantidad: 3, resuelto: true });
  assert.deepEqual(resolverCajones(2, 3, { origen: "MANUAL", cantidad: 5 }), { origen: "MANUAL", cantidad: 5, resuelto: true });
  assert.throws(() => resolverCajones(2, 3, { origen: "MANUAL" }));
  assert.throws(() => resolverCajones(2, null, { origen: "PARTIDA" }));
  assert.throws(() => resolverCajones(2, 3, { origen: "MANUAL", cantidad: -1 }));
  // Una resolución sobre un módulo que coincide se ignora.
  assert.equal(resolverCajones(3, 3, { origen: "MANUAL", cantidad: 9 }).cantidad, 3);
  assert.equal(cajonesCoinciden(2, 3), false);
});

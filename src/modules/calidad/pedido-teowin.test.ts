import { test } from "node:test";
import assert from "node:assert/strict";
import { mapearModulo, tipoDesdeCapitulo } from "./pedido-teowin";

test("tipo desde el capítulo", () => {
  const casos: [string | null, string][] = [
    ["MUEBLES ALTOS", "ALACENA"], ["Muebles Bajos", "BAJO"], ["COLUMNAS", "COLUMNA"], ["PLACAS TERMINALES", "PLACA"],
    ["PLACARES CIRO", "PLACARD"], ["Placarés Y VESTIDORES URBAN", "PLACARD"], ["VESTIDORES PLACARD", "PLACARD"], ["PLACARDS", "PLACARD"], ["ACCESORIOS", "OTRO"], [null, "OTRO"],
  ];
  for (const [cap, tipo] of casos) assert.equal(tipoDesdeCapitulo(cap), tipo, String(cap));
});

test("mapearModulo arma modelo, título y cantidad", () => {
  const m = mapearModulo({ id_escena: 7, cantidad: 2, capitulo: "PLACARES URBAN", titulo_partida: "", descripcion_partida: "Placard 2 puertas\nMODELO URBAN TERMOLAMINADO 3D" });
  assert.deepEqual(m, { id_escena: 7, descripcion: "Placard 2 puertas", cantidad: 2, tipo: "PLACARD", acabado: "PVC", modelo: "URBAN", capitulo: "PLACARES URBAN" });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { parsearCodigo } from "./parsear-codigo";

const QR = ["NEO1", "cr-04359", "12", "Perez Juan", "Rosario", "BAJO URBAN TERMOLAMINADO 3D IZQUIERDO", "600", "720", "560", "1", "2"];

test("QR con TAB", () => {
  assert.deepEqual(parsearCodigo(QR.join("\t") + "\r\n"), {
    tipo: "QR", pedido_codigo: "CR-04359", id_escena: 12, cliente: "Perez Juan", descripcion: "BAJO URBAN TERMOLAMINADO 3D IZQUIERDO",
  });
});

test("QR con | y con campos faltantes al final", () => {
  assert.deepEqual(parsearCodigo("NEO1|CR-1|7"), { tipo: "QR", pedido_codigo: "CR-1", id_escena: 7, cliente: null, descripcion: null });
  assert.equal(parsearCodigo(QR.join("|"))?.tipo, "QR");
});

test("QR inválido: sin NEO1, sin pedido, sin id o id no numérico", () => {
  assert.equal(parsearCodigo(["XXX", ...QR.slice(1)].join("\t")), null);
  assert.equal(parsearCodigo(["NEO1", "", "12"].join("\t")), null);
  assert.equal(parsearCodigo("NEO1\tCR-1"), null);
  assert.equal(parsearCodigo("NEO1\tCR-1\tabc"), null);
  assert.equal(parsearCodigo("NEO1 CR-1 12"), null);
});

test("pieza de 7 dígitos; otra cantidad de dígitos y basura son inválidos", () => {
  assert.deepEqual(parsearCodigo(" 1234567\n"), { tipo: "PIEZA", idUnico: 1234567 });
  assert.equal(parsearCodigo("123456"), null);
  assert.equal(parsearCodigo("12345678"), null);
  assert.equal(parsearCodigo("hola"), null);
  assert.equal(parsearCodigo(""), null);
});

test("código manual: pedido + ID con espacio o barra, sin distinguir mayúsculas", () => {
  const esperado = { tipo: "MANUAL", pedido_codigo: "TR-01358_001", id_escena: 10 };
  assert.deepEqual(parsearCodigo("TR-01358_001 10"), esperado);
  assert.deepEqual(parsearCodigo("tr-01358_001/10"), esperado);
  assert.deepEqual(parsearCodigo("  tr-01358_001   10 \r\n"), esperado);
  assert.deepEqual(parsearCodigo("TR-01358_001 / 10"), esperado);
});

test("código manual inválido: sin ID, ID no numérico, más de dos partes o ID enorme", () => {
  assert.equal(parsearCodigo("TR-01358_001"), null);
  assert.equal(parsearCodigo("TR-01358_001 diez"), null);
  assert.equal(parsearCodigo("TR-01358_001 10 20"), null);
  assert.equal(parsearCodigo("TR-01358_001/10/2"), null);
  assert.equal(parsearCodigo("TR-01358_001 1234567890"), null);
  assert.equal(parsearCodigo("/10"), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MotivoAltaSchema, MotivoEdicionSchema, motivosInvalidos, normalizarNombreMotivo, ordenarMotivos } from "./motivo-reclamo";

test("normaliza: sin acentos, minúsculas y espacios simples", () => {
  assert.equal(normalizarNombreMotivo("  Pieza   DAÑADA "), "pieza danada");
  assert.equal(normalizarNombreMotivo("pieza danada"), normalizarNombreMotivo("Pieza dañada"));
  assert.equal(normalizarNombreMotivo("Daño\ten transporte"), "dano en transporte");
});

test("la lista inicial de la migración coincide con la normalización", () => {
  const sql = readFileSync(join(__dirname, "../../../prisma/migrations/20261221180000_motivo_reclamo/migration.sql"), "utf8");
  const filas = [...sql.matchAll(/^\s*\('([^']+)', '([^']+)'\)[,;]/gm)];
  assert.equal(filas.length, 8);
  for (const [, nombre, normalizado] of filas) assert.equal(normalizado, normalizarNombreMotivo(nombre), nombre);
});

test("orden: por nombre en español y «Otro» al final", () => {
  const nombres = ["Otro", "Pieza dañada", "Error de armado", "Ñandú", "Medida incorrecta"].map((nombre) => ({ nombre }));
  assert.deepEqual(ordenarMotivos(nombres).map((m) => m.nombre), ["Error de armado", "Medida incorrecta", "Ñandú", "Pieza dañada", "Otro"]);
});

test("schemas: nombre de 3 a 60 recortado; la edición pide algo", () => {
  assert.equal(MotivoAltaSchema.parse({ nombre: "  Golpe  " }).nombre, "Golpe");
  for (const nombre of ["ab", " a ", "x".repeat(61), 5, undefined]) assert.throws(() => MotivoAltaSchema.parse({ nombre }));
  assert.deepEqual(MotivoEdicionSchema.parse({ activo: false }), { activo: false });
  assert.throws(() => MotivoEdicionSchema.parse({}));
});

test("motivosInvalidos: inexistente o de baja, salvo el que el reclamo ya tenía", () => {
  const m = new Map([["a", { activo: true }], ["b", { activo: false }]]);
  assert.deepEqual(motivosInvalidos(["a", "a"], m), []);
  assert.deepEqual(motivosInvalidos(["a", "b", "c"], m), ["b", "c"]);
  assert.deepEqual(motivosInvalidos(["b", "c"], m, new Set(["b", "c"])), ["c"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { esCodigoReclamoValido, ReclamoSchema } from "./reclamo";

test("código HT-<dígitos>", () => {
  assert.equal(esCodigoReclamoValido("HT-123"), true);
  assert.equal(esCodigoReclamoValido(" ht-0045 "), true);
  for (const mal of ["HT-", "HT123", "HT-12a", "XX-12", "", "HT- 12"]) assert.equal(esCodigoReclamoValido(mal), false, mal);
});

test("schema: normaliza, limita módulos y vacía a null", () => {
  const r = ReclamoSchema.parse({ codigo: "ht-9", modulos: 3, pedido_original: "", observaciones: " roto " });
  assert.deepEqual(r, { codigo: "HT-9", modulos: 3, pedido_original: null, observaciones: "roto" });
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: 1001 }));
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: -1 }));
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: 1.5 }));
  assert.throws(() => ReclamoSchema.parse({ codigo: "mal", modulos: 1 }));
});

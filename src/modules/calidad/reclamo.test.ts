import { test } from "node:test";
import assert from "node:assert/strict";
import { esCodigoReclamoValido, ReclamoSchema, totalModulos } from "./reclamo";

test("código HT-<dígitos>", () => {
  assert.equal(esCodigoReclamoValido("HT-123"), true);
  assert.equal(esCodigoReclamoValido(" ht-0045 "), true);
  for (const mal of ["HT-", "HT123", "HT-12a", "XX-12", "", "HT- 12"]) assert.equal(esCodigoReclamoValido(mal), false, mal);
});

const MOTIVO = "7b0f1c1e-6a52-4d57-9f0a-2d0c5a1b9e11";
const mod = { cantidad: 2, tipo: "BAJO", acabado: "MELAMINA", motivo_id: MOTIVO };

test("schema: normaliza, vacía a null y exige detalle", () => {
  const r = ReclamoSchema.parse({ codigo: "ht-9", pedido_recorte: "  26-03204 ", modulos: [{ ...mod, id_escena: 1 }, { ...mod, cantidad: 3, modelo: "", id_escena: 2 }], observaciones: " roto " });
  assert.equal(r.codigo, "HT-9");
  assert.equal(r.pedido_recorte, "26-03204");
  assert.equal(r.observaciones, "roto");
  assert.equal(r.modulos[1].modelo, null);
  assert.equal(totalModulos(r.modulos), 5);
  assert.equal(ReclamoSchema.parse({ codigo: "HT-1", pedido_recorte: " ", modulos: [mod] }).pedido_recorte, null);
});

test("schema: rechaza lo inválido", () => {
  const mal = (b: object) => assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: [mod], ...b }));
  mal({ codigo: "mal" });
  mal({ modulos: [] });
  mal({ modulos: Array.from({ length: 501 }, () => mod) });
  mal({ modulos: [{ ...mod, cantidad: 0 }] });
  mal({ modulos: [{ ...mod, cantidad: 1001 }] });
  mal({ modulos: [{ ...mod, cantidad: 1.5 }] });
  mal({ modulos: [{ ...mod, tipo: "MESA" }] });
  mal({ modulos: [{ ...mod, acabado: "VIDRIO" }] }); // valor viejo, ya no se acepta
  mal({ pedido_recorte: "x".repeat(61), modulos: [{ ...mod, id_escena: 1 }] });
  mal({ pedido_recorte: "26-03204", modulos: [{ ...mod, id_escena: 1 }, mod] }); // número TeoWin con una fila a mano
  mal({ modulos: [{ ...mod, id_escena: 1 }] }); // fila de TeoWin sin número
  mal({ modulos: 3 });
});

test("schema: el motivo es obligatorio en cada fila y tiene que ser un id", () => {
  const { motivo_id: _, ...sinMotivo } = mod;
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: [sinMotivo] }));
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: [{ ...mod, motivo_id: null }] }));
  assert.throws(() => ReclamoSchema.parse({ codigo: "HT-1", modulos: [{ ...mod, motivo_id: "otro" }] }));
  assert.equal(ReclamoSchema.parse({ codigo: "HT-1", modulos: [mod] }).modulos[0].motivo_id, MOTIVO);
});

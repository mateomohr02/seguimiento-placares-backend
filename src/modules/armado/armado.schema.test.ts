import { test } from "node:test";
import assert from "node:assert/strict";
import { CargarOrdenSchema } from "../ordenes/schemas/create-orden.schema";
import { puedeCargar, puedeVer } from "./acceso-armado";
import { CancelarSchema, OtroSchema, ReclamoSchema, ReprocesoSchema } from "./armado.schema";
import { resumenDeRegistros } from "./resumen";

const uuid = "123e4567-e89b-42d3-a456-426614174000";

test("reclamo: HT-<número> obligatorio, normaliza y pide al menos un módulo", () => {
  const ok = ReclamoSchema.parse({ codigo_reclamo: " ht-123 ", pedido_recorte: " 26-02669 ", modulos: [{ cantidad: 2, tipo_armado: "BAJO", cajones: 3 }] });
  assert.equal(ok.codigo_reclamo, "HT-123");
  assert.equal(ok.pedido_recorte, "26-02669");
  assert.equal(ReclamoSchema.parse({ codigo_reclamo: "HT-1", pedido_recorte: "", modulos: [{ cantidad: 1, tipo_armado: "OTRO" }] }).pedido_recorte, null);
  assert.equal(ReclamoSchema.safeParse({ codigo_reclamo: "123", modulos: [{ cantidad: 1, tipo_armado: "OTRO" }] }).success, false);
  assert.equal(ReclamoSchema.safeParse({ codigo_reclamo: "HT-1", modulos: [] }).success, false);
  assert.equal(ReclamoSchema.safeParse({ codigo_reclamo: "HT-1", modulos: [{ cantidad: 0, tipo_armado: "BAJO" }] }).success, false);
  assert.equal(ReclamoSchema.safeParse({ codigo_reclamo: "HT-1", modulos: [{ cantidad: 1, tipo_armado: "PLACARD" }] }).success, false);
});

test("otro: horas ISO con fin posterior al inicio y observación de 3 a 500", () => {
  const base = { hora_inicio: "2026-12-15T10:00:00.000Z", hora_fin: "2026-12-15T11:30:00.000Z", observaciones: "Limpieza" };
  assert.equal(OtroSchema.safeParse(base).success, true);
  assert.equal(OtroSchema.safeParse({ ...base, hora_fin: base.hora_inicio }).success, false);
  assert.equal(OtroSchema.safeParse({ ...base, hora_fin: "2026-12-15T09:00:00.000Z" }).success, false);
  assert.equal(OtroSchema.safeParse({ ...base, observaciones: "ab" }).success, false);
  assert.equal(OtroSchema.safeParse({ ...base, hora_inicio: "10:00" }).success, false);
});

test("reproceso y cancelar: piezas ≥ 1 con cantidad positiva; motivo de 3 a 300", () => {
  assert.equal(ReprocesoSchema.safeParse({ codigo: "X 1", piezas: [{ despiece_tipo_id: uuid, cantidad: 1 }] }).success, true);
  assert.equal(ReprocesoSchema.safeParse({ codigo: "X 1", piezas: [] }).success, false);
  assert.equal(ReprocesoSchema.safeParse({ codigo: "X 1", piezas: [{ despiece_tipo_id: "no", cantidad: 1 }] }).success, false);
  assert.equal(ReprocesoSchema.safeParse({ codigo: "X 1", piezas: [{ despiece_tipo_id: uuid, cantidad: 0 }] }).success, false);
  assert.equal(CancelarSchema.safeParse({ motivo: "ab" }).success, false);
  assert.equal(CancelarSchema.safeParse({ motivo: "Se escaneó dos veces" }).success, true);
});

test("carga de orden: resoluciones_cajones es opcional y valida la cantidad manual", () => {
  const base = { codigoOrdenFabricacion: 123 };
  assert.deepEqual(CargarOrdenSchema.parse(base).resoluciones_cajones, []);
  assert.equal(CargarOrdenSchema.safeParse({ ...base, resoluciones_cajones: [{ pedido: "P", modulo_id: 1, origen: "PARTIDA" }] }).success, true);
  assert.equal(CargarOrdenSchema.safeParse({ ...base, resoluciones_cajones: [{ pedido: "P", modulo_id: 1, origen: "MANUAL", cantidad: 4 }] }).success, true);
  assert.equal(CargarOrdenSchema.safeParse({ ...base, resoluciones_cajones: [{ pedido: "P", modulo_id: 1, origen: "MANUAL" }] }).success, false);
  assert.equal(CargarOrdenSchema.safeParse({ ...base, resoluciones_cajones: [{ pedido: "P", modulo_id: 1, origen: "OTRA" }] }).success, false);
});

test("acceso: carga el operario de una estación con Armado o el admin; ve también quien ve todo", () => {
  const op = { rol: "fabrica", permisos: ["armado.controlar"], estaciones: [{ id: "e1", armado: true }, { id: "e2", armado: false }] };
  assert.equal(puedeCargar(op, "e1"), true);
  assert.equal(puedeCargar(op, "e2"), false);
  assert.equal(puedeCargar({ ...op, rol: "admin", estaciones: [] }, "e9"), true);
  assert.equal(puedeVer(op, "e2"), false);
  assert.equal(puedeVer({ ...op, permisos: ["calidad.indicadores"], estaciones: [] }, "e2"), true);
  assert.equal(puedeCargar({ rol: "tecnica", estaciones: [] }, "e1"), false);
  const encargado = { ...op, rol: "encargado", permisos: ["armado.controlar", "calidad.indicadores"] };
  assert.equal(puedeCargar(encargado, "e1"), true);
  assert.equal(puedeCargar(encargado, "e2"), false);
  assert.equal(puedeVer(encargado, "e2"), true);
});

test("resumen del parte: módulos y cajones (sin Otros), reprocesos, reclamos y minutos; lo cancelado no cuenta", () => {
  const r = (x: Partial<Parameters<typeof resumenDeRegistros>[0][number]>) => ({ tipo: "NORMAL" as const, tipo_armado: "BAJO", cajones: 0, hora_inicio: null, hora_fin: null, cancelado_en: null, piezas: [], modulos: [], ...x });
  const res = resumenDeRegistros(
    [
      r({ cajones: 3, tipo_armado: "CAJONERA" }),
      r({ cajones: 2 }),
      r({ tipo_armado: "OTRO" }),
      r({ cajones: 9, cancelado_en: new Date() }),
      r({ tipo: "REPROCESO", piezas: [{ cantidad: 2 }, { cantidad: 1 }] }),
      r({ tipo: "RECLAMO", modulos: [{ cantidad: 2 }, { cantidad: 3 }] }),
      r({ tipo: "OTRO", hora_inicio: "2026-12-15T10:00:00.000Z", hora_fin: "2026-12-15T11:30:00.000Z" }),
    ],
    2,
  );
  assert.deepEqual(res, { modulos: 2, cajones: 5, otros_modulos: 1, reprocesos: 1, piezas_reproceso: 3, reclamos: 1, modulos_reclamo: 5, minutos_otros: 90, personas: 2 });
});

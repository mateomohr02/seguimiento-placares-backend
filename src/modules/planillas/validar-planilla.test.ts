import { test } from "node:test";
import assert from "node:assert/strict";
import { FilaSchema, type FilaInput } from "./schemas/planilla.schema";
import { aplicarTipos, codigosAConsultar, resolverTipos, validarGuardada, versionVigente } from "./validar-planilla";
import type { InfoPedido, TipoRegistro } from "./tipo-registro";

const fila = (p: Record<string, unknown>): FilaInput => FilaSchema.parse(p);
const OK = new Map<string, InfoPedido>([
  ["26-02555", { existe: true, total: 44 }],
  ["SIN-TOTAL", { existe: true, total: null }],
]);

test("el schema acepta tipo, lo deja undefined si falta y rechaza uno inválido", () => {
  assert.equal(fila({ tipo: "PEDIDO" }).tipo, "PEDIDO");
  assert.equal(fila({}).tipo, undefined);
  assert.equal(fila({ tipo: "" }).tipo, undefined);
  assert.throws(() => fila({ tipo: "OTRO" }));
});

test("resolverTipos: fila nueva sin tipo falla; existente sin tipo conserva el suyo", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const persistidos = new Map<string, TipoRegistro>([[id, "ANTERIOR"]]);
  assert.deepEqual(resolverTipos([fila({ id })], persistidos), ["ANTERIOR"]);
  assert.throws(() => resolverTipos([fila({})], persistidos), /Fila 1: falta el tipo/);
  assert.throws(() => resolverTipos([fila({ tipo: "ANTERIOR" })], persistidos), /Fila 1/);
});

test("Lijado/Encolado: cierre según tipo", () => {
  const cierra = (f: Record<string, unknown>) => {
    const filas = [fila(f)];
    const tipos = resolverTipos(filas, new Map());
    validarGuardada("LIJADO", filas, tipos);
    return aplicarTipos("LIJADO", filas, tipos, OK, true)[0];
  };
  assert.equal(cierra({ tipo: "PEDIDO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "26-02555", cantidad_piezas: 5 }).tipo, "PEDIDO");
  // PEDIDO sin total o inexistente se rechaza; REPROCESO con pedido cargado sin total pasa.
  assert.throws(() => cierra({ tipo: "PEDIDO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "SIN-TOTAL", cantidad_piezas: 5 }), /no tiene piezas a termolaminar/);
  assert.throws(() => cierra({ tipo: "PEDIDO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "NOEXISTE", cantidad_piezas: 5 }), /no está cargado en la app/);
  assert.equal(cierra({ tipo: "REPROCESO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "SIN-TOTAL", cantidad_piezas: 500 }).cantidad_piezas, 500);
  assert.throws(() => cierra({ tipo: "REPROCESO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "NOEXISTE", cantidad_piezas: 5 }), /no está cargado/);
  // RECLAMO: formato HT-
  assert.equal(cierra({ tipo: "RECLAMO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "ht-123", cantidad_piezas: 5 }).pedido_codigo, "HT-123");
  assert.throws(() => cierra({ tipo: "RECLAMO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "26-02555", cantidad_piezas: 5 }), /HT-/);
  // MUESTRAS fija el código, ignora lo que venga y no exige código
  assert.equal(cierra({ tipo: "MUESTRAS", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "loquesea", cantidad_piezas: 3 }).pedido_codigo, "MUESTRA");
  assert.equal(cierra({ tipo: "MUESTRAS", hora_inicio: "08:00", hora_fin: "09:00", cantidad_piezas: 3 }).pedido_codigo, "MUESTRA");
  // CANTOS: código libre, hora fin obligatoria, sin cantidad
  const c = cierra({ tipo: "CANTOS", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "lo que sea", cantidad_piezas: 9 });
  assert.equal(c.cantidad_piezas, null);
  assert.throws(() => cierra({ tipo: "CANTOS", hora_inicio: "08:00", pedido_codigo: "X" }), /hora de fin/);
  assert.throws(() => cierra({ tipo: "PEDIDO", hora_inicio: "08:00", hora_fin: "09:00", pedido_codigo: "26-02555" }), /cantidad de piezas/);
  // la hora de fin es obligatoria en todos los tipos al guardar
  assert.throws(() => cierra({ tipo: "PEDIDO", hora_inicio: "08:00", pedido_codigo: "26-02555", cantidad_piezas: 5 }), /Fila 1: falta la hora de fin\./);
});

test("borrador: no rechaza códigos a medio tipear, pero respeta el tipo", () => {
  const filas = [fila({ tipo: "PEDIDO", pedido_codigo: "26-0", cantidad_piezas: 3 })];
  const tipos = resolverTipos(filas, new Map());
  assert.equal(aplicarTipos("LIJADO", filas, tipos, new Map(), false)[0].pedido_codigo, "26-0");
});

test("PVC: tandas por tipo", () => {
  const cierra = (f: Record<string, unknown>) => {
    const filas = [fila(f)];
    const tipos = resolverTipos(filas, new Map());
    validarGuardada("PVC", filas, tipos);
    return aplicarTipos("PVC", filas, tipos, OK, true)[0];
  };
  const base = { hora_inicio: "08:00", hora_fin: "09:00", mesa_tamano: "GRANDE", mesa_cantidad: 2 };
  const ped = cierra({ ...base, tipo: "PEDIDO", pedidos: [{ pedido_codigo: "26-02555", cantidad_piezas: 5 }] });
  assert.equal(ped.pedidos.length, 1);
  assert.throws(() => cierra({ ...base, tipo: "PEDIDO", pedidos: [{ pedido_codigo: "SIN-TOTAL", cantidad_piezas: 5 }] }), /Fila 1, pedido 1 \(SIN-TOTAL\)/);
  assert.throws(() => cierra({ ...base, tipo: "RECLAMO", pedidos: [{ pedido_codigo: "X1", cantidad_piezas: 5 }] }), /HT-/);
  // MUESTRAS: una sola línea MUESTRA con la suma; color y mesas se conservan
  const m = cierra({ ...base, tipo: "MUESTRAS", colores: "mac", pedidos: [{ pedido_codigo: "a", cantidad_piezas: 2 }, { pedido_codigo: "", cantidad_piezas: 3 }] });
  assert.deepEqual(m.pedidos.map((p) => [p.pedido_codigo, p.cantidad_piezas]), [["MUESTRA", 5]]);
  assert.equal(m.colores, "MAC");
  // CANTOS: sin mesas ni cantidad; pedidos libres; hora fin obligatoria
  const c = cierra({ tipo: "CANTOS", hora_inicio: "08:00", hora_fin: "09:00", pedidos: [{ pedido_codigo: "libre" }] });
  assert.equal(c.mesa_cantidad, null);
  assert.equal(c.pedidos[0].cantidad_piezas, null);
  assert.throws(() => cierra({ tipo: "CANTOS", hora_inicio: "08:00", pedidos: [{ pedido_codigo: "libre" }] }), /hora de fin/);
  assert.throws(() => cierra({ ...base, hora_fin: null, tipo: "PEDIDO", pedidos: [{ pedido_codigo: "26-02555", cantidad_piezas: 5 }] }), /hora de fin/);
});

test("codigosAConsultar: solo PEDIDO/REPROCESO o sin tipo", () => {
  const filas = [
    fila({ tipo: "PEDIDO", pedido_codigo: "A" }),
    fila({ tipo: "CANTOS", pedido_codigo: "B" }),
    fila({ pedido_codigo: "C" }),
    fila({ tipo: "REPROCESO", pedido_codigo: "D" }),
  ];
  assert.deepEqual(codigosAConsultar("LIJADO", filas), ["A", "C", "D"]);
});

test("versionVigente: ausente no controla; null solo si no existe; ISO compara por milisegundos", () => {
  const d = new Date("2026-12-03T10:00:00.123Z");
  assert.ok(versionVigente(d, undefined));
  assert.ok(versionVigente(null, undefined));
  assert.ok(versionVigente(null, null));
  assert.ok(!versionVigente(d, null));
  assert.ok(!versionVigente(null, d.toISOString()));
  assert.ok(versionVigente(d, d.toISOString()));
  assert.ok(!versionVigente(d, "2026-12-03T10:00:00.124Z"));
  assert.ok(!versionVigente(d, "basura"));
});

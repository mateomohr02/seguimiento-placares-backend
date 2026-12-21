import { test } from "node:test";
import assert from "node:assert/strict";
import { estacionesDeRegistros, puedeCargar, puedeCargarReclamos, puedeVer, puedeVerTodo } from "./acceso-calidad";

const est = (id: string, calidad: boolean, reclamos: boolean) => ({ id, calidad, reclamos });
const op = { permisos: ["calidad.controlar"], estaciones: [est("A", true, false), est("B", false, true)] };
const gerencia = { permisos: ["calidad.indicadores"], estaciones: [] };
const tecnica = { permisos: ["calidad.controlar", "calidad.indicadores", "planillas.configurar"], estaciones: [] };

test("el operario carga solo la planilla de su estación", () => {
  assert.equal(puedeCargar(op, "A", "FIN_DE_LINEA"), true);
  assert.equal(puedeCargar(op, "A", "RECLAMOS"), false);
  assert.equal(puedeCargar(op, "B", "RECLAMOS"), true);
  assert.equal(puedeCargar(op, "B", "FIN_DE_LINEA"), false);
  assert.equal(puedeCargar(op, "C", "FIN_DE_LINEA"), false);
});

test("técnica y gerencia ven todo pero no cargan sin ser operarias", () => {
  for (const u of [gerencia, tecnica]) {
    assert.equal(puedeVerTodo(u), true);
    assert.equal(puedeVer(u, "A"), true);
    assert.equal(puedeCargar(u, "A", "FIN_DE_LINEA"), false);
    assert.equal(puedeCargar(u, "A", "RECLAMOS"), false);
  }
});

test("admin carga en cualquier estación sin ser operario", () => {
  const admin = { rol: "admin", permisos: ["calidad.controlar", "calidad.indicadores", "planillas.configurar"], estaciones: [] };
  assert.equal(puedeCargar(admin, "A", "FIN_DE_LINEA"), true);
  assert.equal(puedeCargar(admin, "B", "RECLAMOS"), true);
  assert.equal(puedeCargar({ ...tecnica, rol: "tecnica" }, "A", "FIN_DE_LINEA"), false);
});

test("encargado: carga solo en su estación y ve todas", () => {
  const encargado = { rol: "encargado", permisos: ["calidad.controlar", "calidad.indicadores"], estaciones: [est("A", true, false)] };
  assert.equal(puedeCargar(encargado, "A", "FIN_DE_LINEA"), true);
  assert.equal(puedeCargar(encargado, "A", "RECLAMOS"), false);
  assert.equal(puedeCargar(encargado, "B", "FIN_DE_LINEA"), false);
  assert.equal(puedeVerTodo(encargado), true);
  assert.equal(puedeVer(encargado, "B"), true);
  assert.equal(estacionesDeRegistros(encargado), null);
});

test("un operario no ve estaciones ajenas", () => {
  assert.equal(puedeVerTodo(op), false);
  assert.equal(puedeVer(op, "B"), true);
  assert.equal(puedeVer(op, "C"), false);
});

test("registros: el operario ve solo sus estaciones de Fin de línea; quien ve todo, todas", () => {
  assert.deepEqual(estacionesDeRegistros(op), ["A"]);
  assert.deepEqual(estacionesDeRegistros({ permisos: ["calidad.controlar"], estaciones: [] }), []);
  assert.equal(estacionesDeRegistros(gerencia), null);
  assert.equal(estacionesDeRegistros(tecnica), null);
});

test("fecha del parte: desde 2020 y hasta mañana (margen de zona horaria)", async () => {
  const { fechaDe } = await import("./acceso-calidad");
  const ahora = new Date("2026-12-09T15:00:00Z");
  assert.equal(fechaDe("2026-12-09", ahora).toISOString().slice(0, 10), "2026-12-09");
  assert.equal(fechaDe("2026-12-10", ahora).toISOString().slice(0, 10), "2026-12-10");
  assert.equal(fechaDe("2020-01-01", ahora).toISOString().slice(0, 10), "2020-01-01");
  for (const mala of ["0001-12-09", "2019-12-31", "2026-12-11", "2026-02-30", "9-12-2026"]) assert.throws(() => fechaDe(mala, ahora), mala);
});

test("puedeCargarReclamos: admin, u operario de una estación con Reclamos (§23.29)", () => {
  assert.equal(puedeCargarReclamos(op), true);
  assert.equal(puedeCargarReclamos({ permisos: ["calidad.controlar"], estaciones: [est("A", true, false)] }), false);
  assert.equal(puedeCargarReclamos({ permisos: [], estaciones: [est("B", false, true)] }), false);
  assert.equal(puedeCargarReclamos(tecnica), false);
  assert.equal(puedeCargarReclamos({ rol: "admin", permisos: [], estaciones: [] }), true);
});

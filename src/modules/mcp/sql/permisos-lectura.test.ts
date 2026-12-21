import { test } from "node:test";
import assert from "node:assert/strict";
import { COLUMNAS_CERRADAS, COLUMNAS_REVISADAS_ABIERTAS, TABLAS_CERRADAS, planDePermisos } from "./permisos-lectura";
import { modelosDelSchema, parsearSchema } from "./schema-prisma";
import { armarTablas } from "./esquema";

test("planDePermisos excluye tablas y columnas cerradas", () => {
  const plan = planDePermisos([
    { tabla: "usuario", columna: "id" },
    { tabla: "usuario", columna: "pin" },
    { tabla: "token_api", columna: "hash" },
    { tabla: "hoja_corte", columna: "contenido" },
    { tabla: "hoja_corte", columna: "nombre" },
  ]);
  assert.deepEqual([...plan.entries()], [["usuario", ["id"]], ["hoja_corte", ["nombre"]]]);
});

// Seguridad que crece con la app: una columna nueva con nombre sospechoso obliga a decidir si se cierra o se revisa.
test("columnas con nombre sensible están cerradas o revisadas", () => {
  const sensible = /pin|hash|clave|password|contrasen|secret|token|contenido/i;
  for (const m of modelosDelSchema()) {
    if (TABLAS_CERRADAS.includes(m.tabla)) continue;
    for (const c of m.campos) {
      if (!sensible.test(c.columna)) continue;
      const id = `${m.tabla}.${c.columna}`;
      assert.ok(COLUMNAS_CERRADAS.includes(id) || id in COLUMNAS_REVISADAS_ABIERTAS, `Columna sensible nueva: ${id}. Agregala a COLUMNAS_CERRADAS o a COLUMNAS_REVISADAS_ABIERTAS con el motivo.`);
    }
  }
});

test("las columnas cerradas y revisadas existen en el schema (no quedan listas viejas)", () => {
  const existentes = new Set(modelosDelSchema().flatMap((m) => m.campos.map((c) => `${m.tabla}.${c.columna}`)));
  for (const id of [...COLUMNAS_CERRADAS, ...Object.keys(COLUMNAS_REVISADAS_ABIERTAS)]) assert.ok(existentes.has(id), `No existe ${id} en schema.prisma.`);
});

test("parsearSchema toma tabla, columna y comentarios", () => {
  const [m] = parsearSchema(`// Una tabla.\n// Segunda línea.\nmodel Foo {\n  id Int @id\n  // nota arriba\n  otroNombre String @map("otro_nombre")\n  x Int // al lado\n  bars Bar[]\n  @@map("foo_t")\n}\nmodel Bar {\n  id Int\n}`);
  assert.equal(m.tabla, "foo_t");
  assert.equal(m.descripcion, "Una tabla. Segunda línea.");
  assert.deepEqual(m.campos.map((c) => [c.columna, c.descripcion]), [["id", ""], ["otro_nombre", "nota arriba"], ["x", "al lado"]]);
});

test("armarTablas omite cerradas y agrega FKs y descripciones", () => {
  const modelos = parsearSchema(`// Usuarios.\nmodel U {\n  id Int\n  pin String // secreto\n  @@map("usuario")\n}`);
  const t = armarTablas(
    [{ tabla: "usuario", columna: "id", tipo: "integer", nulo: "NO" }, { tabla: "usuario", columna: "pin", tipo: "text", nulo: "NO" }],
    [{ tabla: "usuario", columna: "id", tabla_ref: "x", columna_ref: "y" }],
    modelos,
  );
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].columnas.map((c) => c.nombre), ["id"]);
  assert.equal(t[0].descripcion, "Usuarios.");
  assert.deepEqual(t[0].clavesForaneas, [{ columna: "id", referencia: "x.y" }]);
});

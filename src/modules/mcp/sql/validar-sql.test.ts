import { test } from "node:test";
import assert from "node:assert/strict";
import { validarSql } from "./validar-sql";

test("acepta SELECT y WITH, quita comentarios y ; final", () => {
  assert.equal(validarSql("  select 1 -- hola\n;"), "select 1");
  assert.equal(validarSql("/* x */ WITH a AS (SELECT 1) SELECT * FROM a"), "WITH a AS (SELECT 1) SELECT * FROM a");
});

test("no confunde literales con palabras ni comentarios", () => {
  assert.equal(validarSql("SELECT 'delete; -- no' AS x"), "SELECT 'delete; -- no' AS x");
  assert.equal(validarSql('SELECT "set" FROM t'), 'SELECT "set" FROM t');
});

test("rechaza vacío, varias consultas y no-SELECT", () => {
  assert.throws(() => validarSql("  -- nada ;"), /vacía/);
  assert.throws(() => validarSql("SELECT 1; SELECT 2"), /una sola consulta/);
  assert.throws(() => validarSql("EXPLAIN SELECT 1"), /SELECT o WITH/);
});

test("rechaza palabras de escritura", () => {
  for (const q of ["SELECT 1; DROP TABLE x", "WITH a AS (DELETE FROM t RETURNING *) SELECT * FROM a", "select pg_sleep(5)", "SELECT * FROM t FOR UPDATE", "SELECT dblink('x','y')"])
    assert.throws(() => validarSql(q), AppErrorLike, q);
});
function AppErrorLike(e: unknown) {
  return e instanceof Error;
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { clasificarDesdePartida, clasificarDesdeQR, modeloDeTexto } from "./clasificar-modulo";

const cocina = (capitulo: string | null, descripcion: string) => clasificarDesdePartida("COCINAS", { capitulo, descripcion });

test("cocina URBAN termolaminado: modelo sin sufijo y PVC", () => {
  const c = cocina("MÓDULOS BAJOS", "BAJO 2 PUERTAS\nMODELO URBAN TERMOLAMINADO 3D\nCOLOR BLANCO");
  assert.deepEqual(c, { catalogo: "COCINAS", modelo: "URBAN", terminacion: "PVC", tipo: "MÓDULOS BAJOS", es_accesorio: false });
});

test("CIRO+ vidrio marco de aluminio: aluminio con vidrio y modelo CIRO+", () => {
  const c = cocina("MÓDULOS ALTOS", "MODELO CIRO+ VIDRIO MARCO DE ALUMINIO");
  assert.equal(c.modelo, "CIRO+");
  assert.equal(c.terminacion, "ALUMINIO_VIDRIO");
});

test("solo vidrio: el modelo queda con el texto original", () => {
  const c = cocina("MÓDULOS ALTOS", "MODELO VIDRIO MARCO DE ALUMINIO");
  assert.equal(c.modelo, "VIDRIO MARCO DE ALUMINIO");
  assert.equal(c.terminacion, "ALUMINIO_VIDRIO");
});

test("PURA sin sufijo: melamina; mayúsculas y espacios se normalizan", () => {
  const c = cocina("COLUMNAS", "x\n  modelo   pura ");
  assert.equal(c.modelo, "PURA");
  assert.equal(c.terminacion, "MELAMINA");
});

test("placares: el modelo sale del capítulo", () => {
  const p = (capitulo: string) => clasificarDesdePartida("PLACARES", { capitulo, descripcion: "Placard 2 puertas" });
  assert.equal(p("PLACARES Y VESTIDORES NEO DESIGN").modelo, "NEO DESIGN");
  assert.equal(p("PLACARES NEO EXPRESSION").modelo, "NEO EXPRESSION");
  assert.equal(p("PLACARES NEO EXPRESSION").terminacion, "MELAMINA");
  assert.equal(p("PLACARES NEO EXPRESSION").catalogo, "PLACARES");
});

test("el capítulo ACCESORIOS no lo hace accesorio (§23.19); sin partida todo queda en null", () => {
  assert.equal(cocina("ACCESORIOS", "MODELO URBAN").es_accesorio, false);
  assert.equal(cocina("ACCESORIOS", "MODELO URBAN").tipo, "ACCESORIOS");
  assert.deepEqual(clasificarDesdePartida("COCINAS", null), { catalogo: "COCINAS", modelo: null, terminacion: null, tipo: null, es_accesorio: false });
  assert.equal(clasificarDesdePartida("PLACARES", { capitulo: "OTRO", descripcion: "x" }).modelo, null);
});

test("QR sin pedido en la app: modelo y terminación de la descripción", () => {
  const c = clasificarDesdeQR("BAJO URBAN TERMOLAMINADO 3D IZQUIERDO", null);
  assert.deepEqual(c, { catalogo: null, modelo: "URBAN", terminacion: "PVC", tipo: null, es_accesorio: false });
});

test("QR con módulo de referencia: catálogo, tipo y accesorio salen de él", () => {
  const c = clasificarDesdeQR("ALACENA CIRO+ VIDRIO", { catalogo: "COCINAS", tipo: "MÓDULOS ALTOS", es_accesorio: false });
  assert.deepEqual(c, { catalogo: "COCINAS", modelo: "CIRO+", terminacion: "MELAMINA_VIDRIO", tipo: "MÓDULOS ALTOS", es_accesorio: false });
});

test("acabados de §23.25: puerta o frente de vidrio, termolaminado con vidrio, herrajes de aluminio en placares", () => {
  assert.equal(cocina("MÓDULOS ALTOS", "ALACENA\nMODELO URBAN\n1 PUERTA MODELO VIDRIO MARCO COLOR ALUMINIO EN VIDRIO TONALIZADO GRIS").terminacion, "MELAMINA_VIDRIO");
  assert.equal(cocina("MÓDULOS ALTOS", "MODELO LONDON TERMOLAMINADO 3D\n1 PUERTA EN VIDRIO BRONCE").terminacion, "PVC_VIDRIO");
  assert.equal(cocina("COLUMNAS", "MODELO CIRO+ MARCO DE ALUMINIO").terminacion, "ALUMINIO");
  assert.equal(cocina("MÓDULOS ALTOS", "MODELO URBAN\n2 ESTANTES DE VIDRIO").terminacion, "MELAMINA"); // un estante no es frente
  const placard = (d: string) => clasificarDesdePartida("PLACARES", { capitulo: "PLACARES NEO EXPRESSION", descripcion: d }).terminacion;
  assert.equal(placard("PLACARD\n4 TIRADOR LATERAL PUERTA PLACARD EN ALUMINIO ANODIZADO"), "MELAMINA");
  assert.equal(placard("PLACARD\n1 PERFIL LINEA PARA AGARRE MARCO DE ALUMINIO EN NEGRO EPOXI"), "MELAMINA");
  assert.equal(placard("PLACARD\n2 PUERTA PLACARD BATIENTE MODELO EXPRESSION VIEW EN VIDRIO BRONCE"), "MELAMINA_VIDRIO");
});

test("CIRO+ gana sobre CIRO y no hay coincidencias dentro de otra palabra", () => {
  assert.equal(modeloDeTexto("BAJO CIRO+ 2P"), "CIRO+");
  assert.equal(modeloDeTexto("BAJO CIRO 2P"), "CIRO");
  assert.equal(modeloDeTexto("PLACARD NEO DESIGN"), "NEO DESIGN");
  assert.equal(modeloDeTexto("ESPURAS"), null);
  assert.equal(modeloDeTexto("SIN MODELO"), null);
});

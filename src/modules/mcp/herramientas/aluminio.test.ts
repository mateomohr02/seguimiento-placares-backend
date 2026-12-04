import { test } from "node:test";
import assert from "node:assert/strict";
import { clasificarPartidaAluminio, familiaArticulo, modeloEspecialObjetivo, ORIGEN_VIDRIADA } from "./aluminio";

// Casos tomados del criterio de IdentificadorMA (identificar_ma.py).

test("aluminio: los grupos VMA (7), VMAPL (6) y FV (4) más CMA, CMAB y CV", () => {
  assert.equal(ORIGEN_VIDRIADA.size, 20);
  assert.equal(ORIGEN_VIDRIADA.get("AMAH"), "VMA");
  assert.equal(ORIGEN_VIDRIADA.get("AMA4"), "VMAPL");
  assert.equal(ORIGEN_VIDRIADA.get("AV600"), "FV");
  assert.equal(ORIGEN_VIDRIADA.get("CMAB"), "CMAB");
  assert.equal(ORIGEN_VIDRIADA.get("CCIPA"), undefined); // pendiente en el programa original: no se agrega
});

test("aluminio: modelo de especial por la línea MODELO y por palabra completa", () => {
  assert.equal(modeloEspecialObjetivo("PUERTA\nMODELO LONDON TERMOLAMINADO 3D\nL=600"), "LONDON");
  assert.equal(modeloEspecialObjetivo("x\n  modelo   vidrio   marco de aluminio  \ny"), "VIDRIO MARCO");
  assert.equal(modeloEspecialObjetivo("MODELO HERENCIA POLIMERO"), "HERENCIA");
  assert.equal(modeloEspecialObjetivo("MODELO LONDONES"), null);
  assert.equal(modeloEspecialObjetivo("MODELO PURA TERMOLAMINADO 3D\n1 PUERTA LONDON EN ..."), null); // London fuera de la línea MODELO
  assert.equal(modeloEspecialObjetivo("2 PUERTA MODELO VIDRIO MARCO"), null); // MODELO no al comienzo de la línea
  assert.equal(modeloEspecialObjetivo(null), null);
});

test("aluminio: clasificación de una partida", () => {
  assert.deepEqual(familiaArticulo(" amah /1pd/FGG"), { familia: "AMAH", articulo: "1PD" });
  const c = (linea: string, referencia: string, descripcion = "") => clasificarPartidaAluminio({ linea, referencia, descripcion });
  assert.equal(c("COCINAS", "AMAH/1PD/FGG").vidriada, "VMA>AMAH");
  assert.equal(c("COCINAS", "CV/X/FS").vidriada, "CV>CV");
  assert.equal(c("PLACARES", "AMAH/1PD/FGG").vidriada, null); // solo Catálogo 3 (cocinas)
  assert.equal(c("COCINAS", "ES_F/FABRI_1/FS", "MODELO LONDON TERMOLAMINADO 3D").vidriada, "ESPECIAL LONDON>ES_F");
  assert.equal(c("COCINAS", "ES_F/FABRI_1/FS", "MODELO URBAN").vidriada, null);
  assert.equal(c("COCINAS", "B/BALU/FS").bajo_aluminio, true);
  assert.equal(c("COCINAS", "BUR/LBALU/FS").bajo_aluminio, true);
  assert.equal(c("COCINAS", "B/BALURAN/FS").bajo_aluminio, false); // artículo exacto
  assert.equal(c("PLACARES", "B/BALU/FS").bajo_aluminio, false);
});

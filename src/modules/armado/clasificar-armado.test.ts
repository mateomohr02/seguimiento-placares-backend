import { test } from "node:test";
import assert from "node:assert/strict";
import { clasificarArmado, subtipoDe } from "./clasificar-armado";

const c = (l: "COCINAS" | "PLACARES" | null, cap: string | null, d: string) => clasificarArmado(l, cap, d).tipo_armado;

test("cocinas: por descripción y por capítulo", () => {
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "BAJO CAJONERO CIRO TANDEMBOX 2 CAJONES CON CAJÓN INTERNO"), "CAJONERA");
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "Bajo cajonera ciro 3 cajones"), "CAJONERA");
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "ALACENA PARA CAMPANA"), "ALACENA");
  assert.equal(c("COCINAS", "MÓDULOS ALTOS", "ALACENA 2 PUERTAS"), "ALACENA");
  assert.equal(c("COCINAS", "MÓDULOS ALTOS", "REPISA 1200"), "ALACENA");
  assert.equal(c("COCINAS", "MÓDULOS ALTOS", "MARCO Y PUERTA"), "ALACENA");
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "BAJO 2 PUERTAS"), "BAJO");
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "BANDEJERO"), "BAJO");
  assert.equal(c("COCINAS", "COLUMNAS", "COLUMNA PORTA HORNO Y MICRO"), "COLUMNA");
  assert.equal(c("COCINAS", "COLUMNAS", "SOBRE ARMARIO"), "COLUMNA");
  assert.equal(c("COCINAS", "MÓDULOS BAJOS", "ESPECIAL Nº1"), "ESPECIAL");
  assert.equal(c("COCINAS", "MÓDULOS ALTOS", "MODULO PARA FABRICACIÓN DE ESPECIAL"), "ESPECIAL");
  assert.equal(c("COCINAS", "PLACAS TERMINALES", "PLACA LATERAL DE ALACENA"), "OTRO");
  assert.equal(c("COCINAS", "ACCESORIOS", "PERFIL URBAN"), "OTRO");
  assert.equal(c("COCINAS", null, "ZÓCALO"), "OTRO");
});

test("placares: cajonera, módulo especial y el resto es Otro", () => {
  assert.equal(c("PLACARES", "PLACARES NEO EXPRESSION", "CAJONERA ALTA 5 CAJONES P/ PLACARES"), "CAJONERA_PLACARD");
  assert.equal(c("PLACARES", "PLACARES Y VESTIDORES NEO DESIGN", "AJUSTE CAJONERA MEDIA"), "OTRO");
  assert.equal(c("PLACARES", "PLACARES Y VESTIDORES NEO DESIGN", "MODULO ESPECIAL 2 PUERTAS"), "ESPECIAL");
  assert.equal(c("PLACARES", "PLACARES NEO EXPRESSION", "PLACARD 2 PUERTAS BATIENTES"), "OTRO");
  assert.equal(c("PLACARES", "PLACAS TERMINALES", "PLACA LATERAL"), "OTRO");
});

test("sin línea conocida se prueban las reglas de cocinas y de placares", () => {
  assert.equal(c(null, null, "BAJO CAJONERO URBAN 3 CAJONES"), "CAJONERA");
  assert.equal(c(null, null, "CAJONERA MEDIA 3 CAJONES"), "CAJONERA_PLACARD");
  assert.equal(c(null, null, "PLACARD"), "OTRO");
});

test("subtipo: primeras palabras hasta el primer número, con la primera línea", () => {
  assert.equal(subtipoDe("BAJO CAJONERO CIRO TANDEMBOX 2 CAJONES"), "BAJO CAJONERO CIRO");
  assert.equal(subtipoDe("Alacena 2 puertas"), "ALACENA");
  assert.equal(subtipoDe("2 PUERTAS"), null);
  assert.equal(clasificarArmado("COCINAS", "MÓDULOS ALTOS", "\nALACENA 2 PUERTAS\nMODELO").subtipo, "ALACENA");
});

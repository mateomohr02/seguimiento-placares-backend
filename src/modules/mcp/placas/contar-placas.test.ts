import { test } from "node:test";
import assert from "node:assert/strict";
import { agruparPlacas, extraerPlacaDePagina } from "./contar-placas";

test("extraerPlacaDePagina: material/grosor/color desde el código AGL/18/2750/FSG", () => {
  const texto = "Hoja de corte\nOrden 263500002 Cliente X\nMaterial: AGL/18/2750/FSG  Placa 1";
  assert.deepEqual(extraerPlacaDePagina(texto), { orden: 263500002, material: "AGL", color: "FSG", grosor: 18 });
});

test("extraerPlacaDePagina: toma la primera coincidencia del código de material", () => {
  const texto = "Orden 1\nFBP/3/2750/FBLA\nAGL/18/2750/FGG";
  assert.deepEqual(extraerPlacaDePagina(texto), { orden: 1, material: "FBP", color: "FBLA", grosor: 3 });
});

test("extraerPlacaDePagina: fallback por Familia/Artículo con color de la lista", () => {
  const texto = "Orden 42\nFamília / Artículo: AGL/15 Placa lisa FGG";
  assert.deepEqual(extraerPlacaDePagina(texto), { orden: 42, material: "AGL", color: "FGG", grosor: 15 });
});

test("extraerPlacaDePagina: el fallback acepta Familia/Articulo sin tildes y espacios variables", () => {
  const texto = "Orden   7\nFamilia/Articulo:   MDF/18\nacabado FV";
  assert.deepEqual(extraerPlacaDePagina(texto), { orden: 7, material: "MDF", color: "FV", grosor: 18 });
});

test("extraerPlacaDePagina: el fallback busca por substring y gana el primero de la lista", () => {
  assert.equal(extraerPlacaDePagina("Orden 1\nFamilia / Artículo: AGL/18\nFSC")?.color, "FSC");
  // Solo "FSN" en el texto: "FS" (antes en la lista) también está contenido, así que gana "FS".
  assert.equal(extraerPlacaDePagina("Orden 1\nFamilia / Artículo: AGL/18\nFSN")?.color, "FS");
  // "FT" está dentro de "FTX": matchea por substring.
  assert.equal(extraerPlacaDePagina("Orden 1\nFamilia / Artículo: AGL/18\nFTX")?.color, "FT");
});

test("extraerPlacaDePagina: fallback sin ningún color de la lista da null", () => {
  assert.equal(extraerPlacaDePagina("Orden 5\nFamília / Artículo: AGL/18\nsin color"), null);
});

test("extraerPlacaDePagina: sin número de orden da null", () => {
  assert.equal(extraerPlacaDePagina("AGL/18/2750/FBLA"), null);
});

test("extraerPlacaDePagina: sin material ni familia da null", () => {
  assert.equal(extraerPlacaDePagina("Orden 10\nPágina de resumen"), null);
  assert.equal(extraerPlacaDePagina(""), null);
});

test("extraerPlacaDePagina: 'Orden:123' (sin espacio) no cuenta", () => {
  assert.equal(extraerPlacaDePagina("Orden:123\nAGL/18/2750/FBLA"), null);
});

test("agruparPlacas: cuenta y ordena por orden, material, color, grosor", () => {
  const r = (orden: number, material: string, color: string, grosor: number) => ({ orden, material, color, grosor });
  const res = agruparPlacas([
    r(20, "AGL", "FGG", 18),
    r(10, "FBP", "FBLA", 3),
    r(10, "AGL", "FGG", 18),
    r(10, "AGL", "FGG", 15),
    r(20, "AGL", "FGG", 18),
    r(10, "AGL", "FBLA", 18),
    r(10, "AGL", "FGG", 18),
  ]);
  assert.deepEqual(res, [
    { ...r(10, "AGL", "FBLA", 18), cantidad: 1 },
    { ...r(10, "AGL", "FGG", 15), cantidad: 1 },
    { ...r(10, "AGL", "FGG", 18), cantidad: 2 },
    { ...r(10, "FBP", "FBLA", 3), cantidad: 1 },
    { ...r(20, "AGL", "FGG", 18), cantidad: 2 },
  ]);
});

test("agruparPlacas: lista vacía", () => {
  assert.deepEqual(agruparPlacas([]), []);
});

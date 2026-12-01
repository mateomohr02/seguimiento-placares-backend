import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describirFiltros,
  diasEntre,
  filtroDeOrden,
  hoyISO,
  infoPagina,
  limitesDeRango,
  paginarLista,
  rangoFechas,
  resolverPaginacion,
  sumarDias,
  textoSinResultados,
} from "./comun";
import { agruparPiezasPorTipo, armarFiltroOrdenes } from "./ordenes";
import { armarFiltroPedidos, clasificarLineas, contarPorLinea } from "./buscar-pedidos";
import { calcularFaltantes, tiposAplicables } from "./documentacion";
import { avanceDe } from "./planillas";
import { resolverVentana } from "./planificacion";
import { agruparPorMaterial, sumarGrupos } from "./placas";

const AHORA = new Date("2026-11-26T15:00:00Z");

test("paginación: límites por defecto, tope 200 y página mínima 1", () => {
  assert.deepEqual(resolverPaginacion(), { limite: 50, pagina: 1, skip: 0 });
  assert.deepEqual(resolverPaginacion(500, 3), { limite: 200, pagina: 3, skip: 400 });
  assert.deepEqual(resolverPaginacion(0, 0), { limite: 1, pagina: 1, skip: 0 });
  assert.deepEqual(infoPagina(101, resolverPaginacion(50, 2)), { total: 101, pagina: 2, limite: 50, paginas: 3, hay_mas: true });
  assert.equal(infoPagina(0, resolverPaginacion()).paginas, 1);
  const r = paginarLista([1, 2, 3, 4, 5], resolverPaginacion(2, 3));
  assert.deepEqual(r.items, [5]);
  assert.equal(r.paginacion.hay_mas, false);
});

test("rango de fechas: 90 días por defecto, tope de 400 y validaciones", () => {
  assert.equal(hoyISO(new Date("2026-11-26T01:00:00Z")), "2026-11-25"); // en Argentina todavía es el 25
  assert.deepEqual(rangoFechas(undefined, undefined, AHORA), { desde: "2026-08-28", hasta: "2026-11-26", por_defecto: true });
  assert.deepEqual(rangoFechas("2026-11-01", undefined, AHORA), { desde: "2026-11-01", hasta: "2026-11-26", por_defecto: false });
  assert.equal(rangoFechas(undefined, "2026-06-30", AHORA).desde, "2026-04-01");
  assert.equal(diasEntre("2026-01-01", "2027-02-05"), 400);
  assert.doesNotThrow(() => rangoFechas("2026-01-01", "2027-02-05", AHORA));
  assert.throws(() => rangoFechas("2026-01-01", "2027-02-06", AHORA), /400 días/);
  assert.throws(() => rangoFechas("2026-12-01", "2026-11-01", AHORA), /posterior/);
  assert.throws(() => rangoFechas("2026-13-01", undefined, AHORA), /desde/);
  assert.equal(sumarDias("2026-02-28", 1), "2026-03-01");
});

test("límites de un rango en hora de la fábrica (UTC-3)", () => {
  const l = limitesDeRango({ desde: "2026-11-01", hasta: "2026-11-30" });
  assert.equal(l.gte.toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(l.lt.toISOString(), "2026-12-01T03:00:00.000Z");
});

test("filtroDeOrden: uuid, número de fabricación / custom y texto", () => {
  assert.deepEqual(filtroDeOrden("264700003"), { OR: [{ codigoOrdenFabricacion: 264700003 }, { numeroOrdenCustom: "264700003" }] });
  assert.deepEqual(filtroDeOrden("12345678901234"), { numeroOrdenCustom: "12345678901234" });
  assert.deepEqual(filtroDeOrden("1F8180CC-6A57-4E63-8741-6AE6FF8D7A45"), { id: "1f8180cc-6a57-4e63-8741-6ae6ff8d7a45" });
  assert.deepEqual(filtroDeOrden("OF-1"), { numeroOrdenCustom: { equals: "OF-1", mode: "insensitive" } });
});

test("sin resultados: nombra los filtros y avisa que la app solo conoce lo cargado", () => {
  const t = textoSinResultados("ningún pedido", { texto: "aluminio", linea: undefined, codigo: "" });
  assert.match(t, /texto=aluminio/);
  assert.doesNotMatch(t, /linea=/);
  assert.match(t, /solo conoce lo que se cargó/);
  assert.equal(describirFiltros({}), "sin filtros");
});

test("armarFiltroOrdenes: vigentes, archivadas solo si se piden, y cada filtro", () => {
  const base = armarFiltroOrdenes({ rango: null }) as { AND: unknown[] };
  assert.deepEqual(base.AND, [{ estado: { not: "ELIMINADO" } }, { archivada_en: null }]);
  const con = armarFiltroOrdenes({ numero: "264703", estado: "LISTA", linea: "COCINAS", incluir_archivadas: true, rango: { desde: "2026-11-01", hasta: "2026-11-30" } }) as { AND: Record<string, unknown>[] };
  assert.equal(con.AND.some((c) => "archivada_en" in c), false);
  assert.ok(con.AND.some((c) => (c as { estado?: unknown }).estado === "LISTA"));
  assert.ok(con.AND.some((c) => "creado_en" in c));
  assert.ok(con.AND.some((c) => "OR" in c && JSON.stringify(c).includes("264703")));
  assert.ok(JSON.stringify(con).includes('"linea":"COCINAS"'));
});

test("armarFiltroPedidos: textos en módulos, línea, termolaminado y fechas", () => {
  const f = armarFiltroPedidos({ textos: ["ciro", "london"], linea: "PLACARES", color: "REED GREEN", con_termolaminado: true, fecha_por: "CARGA", rango: { desde: "2026-11-01", hasta: "2026-11-30" } });
  const s = JSON.stringify(f);
  assert.equal((s.match(/ciro/g) ?? []).length >= 3, true);
  assert.ok(s.includes("london"));
  assert.ok(s.includes('"linea":"PLACARES"'));
  // El color se busca en la partida del módulo, no en el código de color de las piezas.
  assert.ok(s.includes('"partida":{"is":{"OR":[{"descripcion":{"contains":"REED GREEN"'));
  assert.ok(!s.includes('"color":{"contains"'));
  assert.ok(s.includes('"termo_cantidad":{"gt":0}'));
  assert.ok(s.includes("creado_en"));
  assert.ok(!s.includes("planificacionItems"));
  const p = JSON.stringify(armarFiltroPedidos({ textos: [], fecha_por: "PLANIFICACION", plantillas: ["CALIDAD"], rango: { desde: "2026-11-04", hasta: "2026-11-30" } }));
  assert.ok(p.includes("planificacionItems"));
  assert.ok(p.includes("2026-11-02T00:00:00.000Z")); // el lunes de la semana del 4/11
  const sin = JSON.stringify(armarFiltroPedidos({ textos: [], con_termolaminado: false, fecha_por: "CARGA", rango: null }));
  assert.ok(sin.includes('"NOT"'));
  assert.ok(!sin.includes("creado_en"));
});

test("clasificar y contar por línea (placares, cocinas, mixtos)", () => {
  assert.equal(clasificarLineas(["PLACARES", "COCINAS"]), "MIXTO");
  assert.equal(clasificarLineas([]), "SIN_MODULOS");
  assert.deepEqual(contarPorLinea([["PLACARES"], ["COCINAS"], ["PLACARES", "COCINAS"], ["PLACARES"], []]), { placares: 2, cocinas: 1, mixtos: 1, sin_modulos: 1, total: 5 });
});

test("faltantes por línea: los de placares/cocinas solo si el pedido tiene esa línea", () => {
  assert.deepEqual(tiposAplicables([]), ["NOTA_PEDIDO", "DETALLE_REMISION"]);
  assert.deepEqual(tiposAplicables(["PLACARES"]), ["NOTA_PEDIDO", "DETALLE_REMISION", "ESCANDALLO_PLACARES", "HERRAJES_PLACARES", "ACCESORIOS_PLACARES"]);
  assert.equal(tiposAplicables(["COCINAS"]).length, 4);
  assert.equal(tiposAplicables(["PLACARES", "COCINAS"]).length, 7);
  const f = calcularFaltantes(["COCINAS"], new Map([["NOTA_PEDIDO", 2], ["HERRAJES_PLACARES", 1]]));
  assert.deepEqual(f.faltan.map((x) => x.tipo), ["DETALLE_REMISION", "HERRAJES_COCINAS", "ACCESORIOS_COCINAS"]);
  assert.deepEqual(f.presentes.map((x) => [x.tipo, x.cantidad, x.aplica]), [["NOTA_PEDIDO", 2, true], ["HERRAJES_PLACARES", 1, false]]);
});

test("avance: el restante nunca es negativo", () => {
  assert.deepEqual(avanceDe(10, 4), { total: 10, cargado: 4, restante: 6, completo: false });
  assert.deepEqual(avanceDe(10, 12), { total: 10, cargado: 12, restante: 0, completo: true });
});

test("ventana de planificación: una sola forma, semana actual por defecto", () => {
  assert.deepEqual(resolverVentana({}, "2026-11-26"), { semanaDesde: "2026-11-23", semanaHasta: "2026-11-23", descripcion: "la semana actual (2026-11-23)" });
  const d = resolverVentana({ dia: "2026-11-26" }, "2026-11-26");
  assert.equal(d.diaDesde, "2026-11-26");
  assert.equal(d.semanaDesde, "2026-11-23");
  assert.equal(resolverVentana({ semana: "2026-11-29" }, "2026-11-26").semanaDesde, "2026-11-23"); // domingo → su lunes
  const r = resolverVentana({ desde: "2026-11-04", hasta: "2026-12-10" }, "2026-11-26");
  assert.equal(r.semanaDesde, "2026-11-02");
  assert.equal(r.semanaHasta, "2026-12-07");
  assert.throws(() => resolverVentana({ dia: "2026-11-26", semana: "2026-11-23" }, "2026-11-26"), /una sola forma/);
  assert.throws(() => resolverVentana({ semana: "2026-02-30" }, "2026-11-26"), /semana/i);
});

test("piezas de un módulo agrupadas por tipo", () => {
  const t1 = { familia: "PZD", articulo: "PP", color: "FGG", descripcion: null, medida1: 700, medida2: 500, se_termolamina: true };
  const t2 = { ...t1, articulo: "AA", medida1: 100 };
  const g = agruparPiezasPorTipo([
    { estado: "CORTADA", despiece_tipo_id: "a", despieceTipo: t1 },
    { estado: "PENDIENTE", despiece_tipo_id: "a", despieceTipo: t1 },
    { estado: "PENDIENTE", despiece_tipo_id: "b", despieceTipo: t2 },
  ]);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0], { familia: "PZD", articulo: "AA", color: "FGG", descripcion: null, medida1: "100", medida2: "500", termolamina: true, total: 1, cortadas: 0, pendientes: 1 });
  assert.equal(g[1].total, 2);
  assert.equal(g[1].cortadas, 1);
});

test("placas: se agrupan por material, color y grosor sin separar por número de orden del PDF", () => {
  const g = agruparPorMaterial([
    { orden: 1, material: "MDF", color: "FGG", grosor: 18 },
    { orden: 2, material: "MDF", color: "FGG", grosor: 18 },
    { orden: 1, material: "AGL", color: "FBLA", grosor: 15 },
  ]);
  assert.deepEqual(g, [
    { material: "AGL", color: "FBLA", grosor: 15, cantidad: 1 },
    { material: "MDF", color: "FGG", grosor: 18, cantidad: 2 },
  ]);
  assert.deepEqual(sumarGrupos([g, g]).map((x) => x.cantidad), [2, 4]);
});

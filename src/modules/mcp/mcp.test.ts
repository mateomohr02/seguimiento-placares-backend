import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { AppError } from "../../utils/AppError";
import { LimitadorVentana, MAX_RESPUESTA_BYTES, MSG_RATE_LIMIT, conTimeout, verificarTamanoRespuesta } from "./limites";
import { ejecutarHerramienta as ejecutarReal, herramientasPermitidas, textoDeRespuesta } from "./mcp.server";
import { hayQuePurgar, recortarArgumentos } from "./registro";
import {
  DIAS_TOKEN_MAX,
  estadoDeToken,
  generarToken,
  hashearToken,
  leerTokenDeEncabezado,
  sumarDias,
  tieneFormatoDeToken,
  validarVencimiento,
} from "./token-formato";
import type { ContextoMcp, HerramientaMcp } from "./herramienta";

// ---- Token: formato y hash ----

test("generarToken: formato nst_ + 43 caracteres base64url, prefijo de 12 y hash sha256 hex", () => {
  const t = generarToken();
  assert.match(t.secreto, /^nst_[A-Za-z0-9_-]{43}$/);
  assert.equal(t.prefijo, t.secreto.slice(0, 12));
  assert.equal(t.prefijo.length, 12);
  assert.match(t.hash, /^[0-9a-f]{64}$/);
  assert.equal(t.hash, hashearToken(t.secreto));
  assert.ok(tieneFormatoDeToken(t.secreto));
});

test("generarToken: dos tokens nunca coinciden y el hash no contiene el secreto", () => {
  const a = generarToken();
  const b = generarToken();
  assert.notEqual(a.secreto, b.secreto);
  assert.notEqual(a.hash, b.hash);
  assert.ok(!a.hash.includes(a.secreto.slice(4)));
});

test("hashearToken es determinista y distingue tokens", () => {
  assert.equal(hashearToken("nst_a"), hashearToken("nst_a"));
  assert.notEqual(hashearToken("nst_a"), hashearToken("nst_b"));
  // Valor conocido de sha256("abc").
  assert.equal(hashearToken("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("leerTokenDeEncabezado: solo acepta Bearer con formato válido", () => {
  const t = generarToken().secreto;
  assert.equal(leerTokenDeEncabezado(`Bearer ${t}`), t);
  assert.equal(leerTokenDeEncabezado(`Bearer   ${t}  `), t);
  assert.equal(leerTokenDeEncabezado(undefined), null);
  assert.equal(leerTokenDeEncabezado(""), null);
  assert.equal(leerTokenDeEncabezado(t), null); // sin "Bearer "
  assert.equal(leerTokenDeEncabezado("Bearer nst_corto"), null);
  assert.equal(leerTokenDeEncabezado("Bearer eyJhbGciOi.firma"), null); // token de sesión de PIN
  assert.equal(leerTokenDeEncabezado(`Bearer ${t}x`), null);
});

// ---- Token: estado y vencimiento ----

test("estadoDeToken: ACTIVO, VENCIDO y REVOCADO (revocado manda sobre vencido)", () => {
  const ahora = new Date("2026-12-01T12:00:00Z");
  const futuro = new Date("2026-12-02T12:00:00Z");
  const pasado = new Date("2026-11-30T12:00:00Z");
  assert.equal(estadoDeToken({ vence_en: futuro, revocado_en: null }, ahora), "ACTIVO");
  assert.equal(estadoDeToken({ vence_en: pasado, revocado_en: null }, ahora), "VENCIDO");
  assert.equal(estadoDeToken({ vence_en: ahora, revocado_en: null }, ahora), "VENCIDO"); // vence_en > now es lo que vale
  assert.equal(estadoDeToken({ vence_en: futuro, revocado_en: pasado }, ahora), "REVOCADO");
  assert.equal(estadoDeToken({ vence_en: pasado, revocado_en: pasado }, ahora), "REVOCADO");
});

test("validarVencimiento: entre ahora + 1 hora y ahora + 365 días", () => {
  const ahora = new Date("2026-12-01T12:00:00Z");
  assert.equal(validarVencimiento(sumarDias(ahora, 60), ahora), null);
  assert.equal(validarVencimiento(new Date(ahora.getTime() + 60 * 60_000), ahora), null); // justo 1 hora
  assert.match(validarVencimiento(new Date(ahora.getTime() + 59 * 60_000), ahora) ?? "", /1 hora/);
  assert.match(validarVencimiento(new Date(ahora.getTime() - 1000), ahora) ?? "", /1 hora/);
  assert.equal(validarVencimiento(sumarDias(ahora, DIAS_TOKEN_MAX), ahora), null);
  assert.match(validarVencimiento(new Date(sumarDias(ahora, DIAS_TOKEN_MAX).getTime() + 1), ahora) ?? "", /365/);
  assert.match(validarVencimiento(new Date("x"), ahora) ?? "", /no es válida/);
});

// ---- Rate limit y límites ----

test("LimitadorVentana: 120 por minuto por clave, y vuelve a dejar pasar al correr la ventana", () => {
  const l = new LimitadorVentana(120, 60_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 120; i++) assert.equal(l.intentar("a", t0 + i), true, `llamada ${i + 1}`);
  assert.equal(l.intentar("a", t0 + 500), false);
  assert.equal(l.intentar("b", t0 + 500), true); // otra clave no se ve afectada
  assert.equal(l.intentar("a", t0 + 59_000), false);
  assert.equal(l.intentar("a", t0 + 60_000), true); // la primera salió de la ventana
});

test("conTimeout: resuelve si llega a tiempo y rechaza con 504 si no", async () => {
  assert.equal(await conTimeout(Promise.resolve(7), 50), 7);
  await assert.rejects(
    conTimeout(new Promise(() => {}), 20),
    (e: unknown) => e instanceof AppError && e.statusCode === 504 && /30 segundos/.test(e.message),
  );
});

test("verificarTamanoRespuesta: tope de 200 KB", () => {
  assert.equal(verificarTamanoRespuesta("a".repeat(MAX_RESPUESTA_BYTES)).length, MAX_RESPUESTA_BYTES);
  assert.throws(
    () => verificarTamanoRespuesta("a".repeat(MAX_RESPUESTA_BYTES + 1)),
    (e: unknown) => e instanceof AppError && e.statusCode === 413 && /muy grande/.test(e.message),
  );
  // Cuenta bytes, no caracteres: "ñ" ocupa 2.
  assert.throws(() => verificarTamanoRespuesta("ñ".repeat(MAX_RESPUESTA_BYTES / 2 + 1)));
});

// ---- Registro ----

test("recortarArgumentos: deja igual lo chico y resume lo que pasa de 4 KB", () => {
  assert.equal(recortarArgumentos(undefined), undefined);
  assert.deepEqual(recortarArgumentos({ numero: 12, texto: "ñandú" }), { numero: 12, texto: "ñandú" });
  const grande = recortarArgumentos({ x: "y".repeat(10_000) }) as { _recortado: boolean; vista: string };
  assert.equal(grande._recortado, true);
  assert.ok(Buffer.byteLength(JSON.stringify(grande), "utf8") <= 4096);
});

test("hayQuePurgar: como mucho una vez por hora", () => {
  const h = 60 * 60_000;
  assert.equal(hayQuePurgar(0, 5 * h), true);
  assert.equal(hayQuePurgar(10 * h, 10 * h + h - 1), false);
  assert.equal(hayQuePurgar(10 * h, 11 * h), true);
});

// ---- Filtro de herramientas por permisos ----

const fake = (nombre: string, permisos: string[], escribe: boolean, ejecutar?: HerramientaMcp["ejecutar"]): HerramientaMcp =>
  ({
    nombre,
    titulo: nombre,
    descripcion: nombre,
    permisos,
    escribe,
    entrada: { x: z.string().optional() },
    ejecutar: ejecutar ?? (async () => ({ datos: { ok: true } })),
  }) as HerramientaMcp;

const catalogo = [
  fake("lee_libre", [], false),
  fake("lee_precios", ["modulos.precios"], false),
  fake("lee_indicadores", ["planillas.indicadores"], false),
  fake("carga", [], true),
  fake("carga_con_permiso", ["documentacion.gestionar"], true),
];
const nombres = (hs: HerramientaMcp[]) => hs.map((h) => h.nombre);

test("herramientasPermitidas: solo lectura para quien no tiene mcp.cargar", () => {
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, ["mcp.usar"])), ["lee_libre"]);
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, ["mcp.usar", "modulos.precios", "planillas.indicadores"])), [
    "lee_libre",
    "lee_precios",
    "lee_indicadores",
  ]);
});

test("herramientasPermitidas: las de carga exigen mcp.cargar además de sus permisos", () => {
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, ["mcp.usar", "mcp.cargar"])), ["lee_libre", "carga"]);
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, ["mcp.usar", "mcp.cargar", "documentacion.gestionar"])), [
    "lee_libre",
    "carga",
    "carga_con_permiso",
  ]);
  // Tener el permiso de la herramienta sin mcp.cargar no alcanza.
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, ["mcp.usar", "documentacion.gestionar"])), ["lee_libre"]);
  assert.deepEqual(nombres(herramientasPermitidas(catalogo, [])), ["lee_libre"]); // sin permisos, solo las libres de lectura
});

// ---- Ejecución de una herramienta ----

// Sin registro en la base: las pruebas puras no tocan la base.
const ejecutarHerramienta = (h: HerramientaMcp, c: ContextoMcp, l: LimitadorVentana = new LimitadorVentana()) => ejecutarReal(h, c, l, async () => {});
const ctx = (): ContextoMcp =>
  ({ usuario: { id: "u1", permisos: ["mcp.usar"] }, tokenId: "t-" + Math.random(), appUrl: "https://x" }) as unknown as ContextoMcp;

test("ejecutarHerramienta: arma el texto con resumen + JSON, y los AppError salen como isError sin stack", async () => {
  const ok = await ejecutarHerramienta(fake("a", [], false, async () => ({ texto: "Resumen", datos: { n: 1 } })), ctx())({});
  assert.equal(ok.isError, undefined);
  assert.deepEqual(ok.content, [{ type: "text", text: 'Resumen\n\n{"n":1}' }]);
  assert.equal(textoDeRespuesta({ datos: [1] }), "[1]");

  const mal = await ejecutarHerramienta(
    fake("b", [], false, async () => {
      throw new AppError("No existe esa orden.", 404);
    }),
    ctx(),
  )({});
  assert.equal(mal.isError, true);
  assert.deepEqual(mal.content, [{ type: "text", text: "No existe esa orden." }]);

  const raro = await ejecutarHerramienta(
    fake("c", [], false, async () => {
      throw new Error("detalle interno con stack");
    }),
    ctx(),
  )({});
  assert.equal(raro.isError, true);
  assert.deepEqual(raro.content, [{ type: "text", text: "Error interno del servidor." }]);
});

test("ejecutarHerramienta: respeta el rate limit y el tope de respuesta", async () => {
  const limitador = new LimitadorVentana(2, 60_000);
  const c = ctx();
  const h = fake("d", [], false);
  const correr = ejecutarHerramienta(h, c, limitador);
  assert.equal((await correr({})).isError, undefined);
  assert.equal((await correr({})).isError, undefined);
  const r = await correr({});
  assert.equal(r.isError, true);
  assert.deepEqual(r.content, [{ type: "text", text: MSG_RATE_LIMIT }]);

  const grande = await ejecutarHerramienta(fake("e", [], false, async () => ({ datos: "a".repeat(MAX_RESPUESTA_BYTES) })), ctx())({});
  assert.equal(grande.isError, true);
  assert.match((grande.content[0] as { text: string }).text, /muy grande/);
});

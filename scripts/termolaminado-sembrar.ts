// Siembra la base de PRUEBA con planillas de ejemplo de Termolaminado (Lijado → Encolado → PVC) con tipos de registro,
// para ver los indicadores y la trazabilidad (diseño.md §14.16). Solo corre contra `Neostone_test`.
//   npm run termolaminado:sembrar                     (planillas)
//   npm run termolaminado:sembrar -- --planificacion  (además, la planificación de ejemplo de septiembre/octubre)
// Usa su propia estación de trabajo «Demo Termolaminado» (la crea si falta) y en cada corrida reemplaza SOLO las planillas
// de esa estación: no toca otras estaciones ni sus planillas. Cubre los últimos 10 días hábiles hasta hoy (hoy queda en borrador).
// Registros PEDIDO solo sobre pedidos reales con total de termolaminado y sin pasarse del tope (cuenta lo ya cargado en
// otras estaciones): unos llegan al total en las 3 planillas (Completo), otros quedan En proceso. Además hay Reproceso
// (uno sobre un pedido sin total → «Sin total»), Reclamo, Muestras y Cantos. Las fotos de PVC son imágenes de relleno.
import { Prisma, type PlanillaEstacion, type TipoRegistro } from "@prisma/client";
import { deflateSync, crc32 } from "node:zlib";
import { prisma } from "../src/config/prisma";
import { cargadoPorPedido, infoPedidos } from "../src/modules/planillas/services/tope-termolaminado.service";

const AREA = "TERMOLAMINADO"; // área de las planillas de producción (planilla_produccion.area)
const ESTACION_TRABAJO = "Demo Termolaminado";
const USUARIO = "siembra-demo"; // autor que queda en creado_por / modificado_por de lo sembrado
const DIAS_HABILES = 10;

// Generador pseudoaleatorio con semilla fija (la siembra es repetible).
let semilla = 20261019;
const rnd = () => {
  semilla = (semilla * 1664525 + 1013904223) % 4294967296;
  return semilla / 4294967296;
};
const entre = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const elegir = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

const COLORES = ["MAC", "NM", "BB", "CAJUN", "HG", "GG", "NS"];
const OBSERVACIONES = ["", "", "", "Completo", "Sin novedades", "Falta una pieza, sigue mañana", "Cocina final", "Pieza con golpe, se rehace"];
const COLOCACION = ["Completa", "Solo laterales", "Frentes", "Completa, 2 mm", "Frentes y tapas"];
const PERFILADO = ["Perfilado OK", "Corte a medida", "Perfilado y lijado de canto", ""];

// PNG liso de relleno (64×64) para las fotos de ejemplo.
function png(r: number, g: number, b: number): Buffer {
  const w = 64;
  const raw = Buffer.alloc((w * 3 + 1) * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3);
  const chunk = (tipo: string, datos: Buffer) => {
    const t = Buffer.concat([Buffer.from(tipo, "latin1"), datos]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(datos.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(t));
    return Buffer.concat([len, t, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(w, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

// Planificación de ejemplo (diseño.md §14.4 y §19.5). Las filas pertenecen a la planificación (`plantilla`), no a una estación.
// TERMOLAMINADO: filas en las semanas 21/09, 28/09 y 05/10; CALIDAD: filas por día, de lunes a sábado, en la semana 05/10. Las
// filas con N° TW de un pedido real de la base quedan asociadas (hay que tener órdenes cargadas); además se siembra una fila SIN
// pedido por planificación. El cliente es texto libre.
// Modelo, color, compromiso, módulos y observaciones son de ejemplo.
const CLIENTES = ["Gabriel Jurado", "Nicolás Ellember", "Victoria Sobrero", "Valeria Orzuza", "Graciela Prada", "Carlos Peralta"];

async function sembrarPlanificacion(listoTermoId: string) {
  const reales = await prisma.pedido.findMany({
    where: { estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    select: { id: true, codigo_pedido: true },
    orderBy: { codigo_pedido: "asc" },
    take: 24,
  });
  const semanas = ["2026-09-21", "2026-09-28", "2026-10-05"];
  const modelos = ["LONDON", "HERENCIA", "URBAN TERM", "LONDON + PURA"];
  const pedidos = reales.slice(0, 12);
  const calidadPedidos = reales.slice(12, 18);

  // Estación de Calidad (sin estado ni planillas) con la planificación CALIDAD asignada.
  let calidad = await prisma.estacionTrabajo.findFirst({ where: { nombre: { equals: "calidad1", mode: "insensitive" } } });
  if (!calidad) calidad = await prisma.estacionTrabajo.create({ data: { nombre: "calidad1" } });
  await prisma.estacionTrabajo.update({ where: { id: calidad.id }, data: { plantilla_planificacion: "CALIDAD" } });

  const semanasSembradas = [...semanas].map(d);
  await prisma.planificacionItem.deleteMany({ where: { plantilla: { in: ["TERMOLAMINADO", "CALIDAD"] }, semana_inicio: { in: semanasSembradas } } });

  let items = 0;
  const ordenPorLista = new Map<string, number>();
  const siguiente = (clave: string) => {
    const n = ordenPorLista.get(clave) ?? 0;
    ordenPorLista.set(clave, n + 1);
    return n;
  };
  const cliente = (i: number) => CLIENTES[i % CLIENTES.length];
  for (const [i, p] of pedidos.entries()) {
    const semana = semanas[i % semanas.length];
    const item = await prisma.planificacionItem.create({
      data: {
        plantilla: "TERMOLAMINADO",
        pedido_id: p.id,
        n_tw: p.codigo_pedido,
        cliente: cliente(i),
        semana_inicio: d(semana),
        orden: siguiente(`T${semana}`),
        modelo: elegir(modelos),
        color: elegir(COLORES),
        compromiso: new Date(d(semana).getTime() + 11 * 86_400_000),
      },
    });
    items++;
    if (i % 3 === 0) {
      await prisma.planificacionMarca.create({ data: { item_id: item.id, estado_id: listoTermoId, marcado_por: USUARIO, marcado_en: new Date(`${semana}T18:00:00Z`) } });
    }
  }
  // Una fila de Termolaminado sin pedido asociado (N° TW que no existe en la app).
  await prisma.planificacionItem.create({
    data: { plantilla: "TERMOLAMINADO", n_tw: "XX-00000", cliente: "Cliente sin pedido", semana_inicio: d(semanas[2]), orden: siguiente(`T${semanas[2]}`), modelo: "LONDON", color: "MAC" },
  });
  items++;

  // Calidad: una fila por pedido real repartidas de lunes a sábado de la semana 05/10, con módulos de ejemplo.
  const lunes = d("2026-10-05");
  for (const [i, p] of calidadPedidos.entries()) {
    const dia = new Date(lunes.getTime() + (i % 6) * 86_400_000);
    await prisma.planificacionItem.create({
      data: {
        plantilla: "CALIDAD",
        pedido_id: p.id,
        n_tw: p.codigo_pedido,
        cliente: cliente(i + 2),
        semana_inicio: lunes,
        dia,
        orden: siguiente(`C${dia.toISOString().slice(0, 10)}`),
        modelo: elegir(modelos),
        modulos: entre(4, 24),
      },
    });
    items++;
  }
  await prisma.planificacionItem.create({
    data: { plantilla: "CALIDAD", n_tw: "XX-00001", cliente: "Cliente sin pedido", semana_inicio: lunes, dia: lunes, orden: siguiente(`C${lunes.toISOString().slice(0, 10)}`), modelo: "HERENCIA", modulos: 8 },
  });
  items++;
  console.log(`Planificación sembrada: ${items} filas (Termolaminado: ${pedidos.length} sobre pedidos reales y 1 sin pedido; Calidad: ${calidadPedidos.length} sobre pedidos reales y 1 sin pedido).`);
}

// Últimos `n` días hábiles hasta hoy (fecha local), en ISO.
function ultimosDiasHabiles(n: number): string[] {
  const out: string[] = [];
  for (let d = new Date(); out.length < n; d = new Date(d.getTime() - 86_400_000)) {
    if (d.getDay() >= 1 && d.getDay() <= 5) out.unshift(d.toLocaleDateString("sv-SE"));
  }
  return out;
}

/** Un registro a sembrar: fila de Lijado/Encolado, o pedido de una tanda de PVC (`tanda` agrupa los de la misma tanda). */
interface Reg {
  estacion: PlanillaEstacion;
  dia: number;
  tipo: TipoRegistro;
  codigo: string;
  piezas: number | null;
  tanda?: string;
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!/\/Neostone_test(\?|$)/.test(url)) {
    console.error("Este script solo corre contra la base Neostone_test (DATABASE_URL no apunta a ella). No se hizo nada.");
    process.exit(1);
  }

  const listoTermo =
    (await prisma.estadoProduccion.findUnique({ where: { nombre: "Listo Termolaminado" } })) ??
    (await prisma.estadoProduccion.create({ data: { nombre: "Listo Termolaminado", color: "#16a34a", orden: 0 } }));
  let estacionTrabajo = await prisma.estacionTrabajo.findFirst({ where: { nombre: { equals: ESTACION_TRABAJO, mode: "insensitive" } } });
  if (!estacionTrabajo) estacionTrabajo = await prisma.estacionTrabajo.create({ data: { nombre: ESTACION_TRABAJO, estado_id: listoTermo.id } });
  for (const planilla of ["LIJADO", "ENCOLADO", "PVC"] as PlanillaEstacion[]) {
    await prisma.estacionTrabajoPlanilla.upsert({
      where: { estacion_trabajo_id_planilla: { estacion_trabajo_id: estacionTrabajo.id, planilla } },
      update: {},
      create: { estacion_trabajo_id: estacionTrabajo.id, planilla },
    });
  }

  // Se reemplaza lo sembrado antes (solo las planillas de la estación demo; filas, fotos y versiones caen en cascada).
  const borradas = await prisma.planillaProduccion.deleteMany({ where: { estacion_trabajo_id: estacionTrabajo.id } });
  console.log(`Planillas anteriores de «${ESTACION_TRABAJO}» borradas: ${borradas.count}`);

  // Pedidos reales: cuánto se puede cargar sin pasarse del tope en ninguna planilla (lo de otras estaciones cuenta).
  const reales = await prisma.pedido.findMany({
    where: { estado: { not: "ELIMINADO" }, orden: { estado: { not: "ELIMINADO" } } },
    select: { id: true, codigo_pedido: true },
    orderBy: { codigo_pedido: "asc" },
  });
  const idPorCodigo = new Map(reales.map((p) => [p.codigo_pedido.toUpperCase(), p.id]));
  const codigos = [...idPorCodigo.keys()];
  const [info, ...cargados] = await Promise.all([infoPedidos(codigos), ...(["LIJADO", "ENCOLADO", "PVC"] as const).map((e) => cargadoPorPedido(prisma, e, codigos))]);
  const libres = codigos
    .map((c) => ({ c, total: info.get(c)?.total ?? 0, libre: Math.min(...cargados.map((m) => (info.get(c)?.total ?? 0) - (m.get(c) ?? 0))) }))
    .filter((p) => p.total >= 4 && p.libre === p.total && p.total <= 80) // sin nada cargado antes: el estado sale solo de la demo
    .sort((a, b) => a.total - b.total || a.c.localeCompare(b.c));
  const elegidos = libres.filter((_, i) => i % Math.max(1, Math.floor(libres.length / 8)) === 0).slice(0, 8);
  const sinTotal = codigos.find((c) => info.get(c)?.existe && !info.get(c)?.total); // total nulo o 0 = «Sin total»
  if (elegidos.length === 0) console.warn("No hay pedidos cargados con total de termolaminado libre: solo se siembran Reproceso, Reclamo, Muestras y Cantos.");

  const dias = ultimosDiasHabiles(DIAS_HABILES);
  const ultimo = dias.length - 1;
  const en = (n: number) => Math.min(ultimo, n);
  const regs: Reg[] = [];
  // 0-2: llegan al total en las 3 planillas (Completo). 3-5: total en Lijado, mitad en Encolado (En proceso). 6-7: mitad en Lijado.
  for (const [i, p] of elegidos.entries()) {
    const d0 = en(i);
    if (i < 3) {
      const mitad = Math.ceil(p.total / 2);
      regs.push({ estacion: "LIJADO", dia: d0, tipo: "PEDIDO", codigo: p.c, piezas: mitad });
      regs.push({ estacion: "LIJADO", dia: en(d0 + 1), tipo: "PEDIDO", codigo: p.c, piezas: p.total - mitad });
      regs.push({ estacion: "ENCOLADO", dia: en(d0 + 1), tipo: "PEDIDO", codigo: p.c, piezas: p.total });
      regs.push({ estacion: "PVC", dia: en(d0 + 2), tipo: "PEDIDO", codigo: p.c, piezas: p.total });
    } else if (i < 6) {
      regs.push({ estacion: "LIJADO", dia: d0, tipo: "PEDIDO", codigo: p.c, piezas: p.total });
      regs.push({ estacion: "ENCOLADO", dia: en(d0 + 2), tipo: "PEDIDO", codigo: p.c, piezas: Math.ceil(p.total / 2) });
    } else {
      regs.push({ estacion: "LIJADO", dia: d0, tipo: "PEDIDO", codigo: p.c, piezas: Math.ceil(p.total / 2) });
    }
  }
  // Los otros tipos de registro.
  if (elegidos[0]) regs.push({ estacion: "LIJADO", dia: en(5), tipo: "REPROCESO", codigo: elegidos[0].c, piezas: 2 });
  if (sinTotal) regs.push({ estacion: "ENCOLADO", dia: en(4), tipo: "REPROCESO", codigo: sinTotal, piezas: 3 });
  regs.push({ estacion: "LIJADO", dia: en(2), tipo: "RECLAMO", codigo: "HT-1234", piezas: 4 });
  regs.push({ estacion: "PVC", dia: en(6), tipo: "RECLAMO", codigo: "HT-1240", piezas: 2, tanda: "reclamo" });
  regs.push({ estacion: "LIJADO", dia: en(3), tipo: "MUESTRAS", codigo: "MUESTRA", piezas: 6 });
  regs.push({ estacion: "PVC", dia: en(7), tipo: "MUESTRAS", codigo: "MUESTRA", piezas: 5, tanda: "muestras" });
  if (elegidos[1]) {
    regs.push({ estacion: "ENCOLADO", dia: en(6), tipo: "CANTOS", codigo: elegidos[1].c, piezas: null });
    regs.push({ estacion: "PVC", dia: en(8), tipo: "CANTOS", codigo: elegidos[1].c, piezas: null, tanda: "cantos" });
  }

  const colores = [[200, 170, 130], [60, 60, 60], [230, 230, 230], [150, 100, 60], [120, 120, 130]];
  const operarios = ["Fabián", "Carlos"];
  let planillas = 0;
  let registros = 0;
  let fotos = 0;

  for (const [d, fecha] of dias.entries()) {
    for (const estacion of ["LIJADO", "ENCOLADO", "PVC"] as PlanillaEstacion[]) {
      const delDia = regs.filter((r) => r.estacion === estacion && r.dia === d);
      if (delDia.length === 0) continue;
      const borrador = d === ultimo; // hoy queda en borrador
      const cierre = new Date(`${fecha}T20:30:00Z`);
      const elegidosOp = rnd() < 0.5 ? operarios : [elegir(operarios)];
      const creada = await prisma.planillaProduccion.create({
        data: {
          area: AREA,
          estacion,
          estacion_trabajo_id: estacionTrabajo.id,
          fecha: new Date(`${fecha}T00:00:00Z`),
          estado: borrador ? "BORRADOR" : "GUARDADA",
          operarios: elegidosOp,
          operarios_planilla: { create: elegidosOp.map((nombre, orden) => ({ nombre, bloqueado: true, orden })) },
          creado_por: USUARIO,
          modificado_por: USUARIO,
          creado_en: new Date(`${fecha}T09:10:00Z`),
          actualizado_en: borrador ? new Date(`${fecha}T17:00:00Z`) : cierre,
          guardada_en: borrador ? null : cierre,
        },
      });
      planillas++;

      // Lijado y Encolado: un registro por fila. PVC: los PEDIDO del día en tandas de 1 a 3; los otros tipos, tanda propia.
      const grupos: Reg[][] = [];
      if (estacion === "PVC") {
        const pedidos = delDia.filter((r) => !r.tanda);
        for (let i = 0; i < pedidos.length; ) {
          const n = Math.min(pedidos.length - i, entre(1, 3));
          grupos.push(pedidos.slice(i, i + n));
          i += n;
        }
        for (const r of delDia.filter((x) => x.tanda)) grupos.push([r]);
      } else {
        for (const r of delDia) grupos.push([r]);
      }

      let reloj = estacion === "PVC" ? 7 * 60 + 40 : 6 * 60 + 10;
      for (const [orden, grupo] of grupos.entries()) {
        const r = grupo[0];
        const dur = entre(25, 110);
        const inicio = reloj;
        const fin = borrador && orden === grupos.length - 1 ? null : reloj + dur; // el borrador de hoy tiene una fila en curso
        reloj += dur + entre(5, 25);
        const pvc = estacion === "PVC";
        const cantos = r.tipo === "CANTOS";
        const piezas = grupo.reduce((t, x) => t + (x.piezas ?? 0), 0);
        const fila = await prisma.planillaFila.create({
          data: {
            planilla_id: creada.id,
            orden,
            tipo: r.tipo,
            hora_inicio: hhmm(inicio),
            hora_fin: fin === null ? null : hhmm(fin),
            pedido_codigo: pvc ? "" : r.codigo,
            pedido_id: pvc ? null : (idPorCodigo.get(r.codigo) ?? null),
            cantidad_piezas: cantos ? null : piezas,
            observaciones: elegir(OBSERVACIONES) || null,
            colocacion_pvc: pvc ? elegir(COLOCACION) : null,
            perfilado: pvc ? elegir(PERFILADO) || null : null,
            colores: pvc ? elegir(COLORES) : null,
            mesa_tamano: pvc && !cantos ? elegir(["CHICA", "GRANDE"] as const) : null,
            mesa_cantidad: pvc && !cantos ? entre(1, 4) : null,
            pedidos: pvc
              ? { create: grupo.map((x, j) => ({ orden: j, pedido_codigo: x.codigo, pedido_id: idPorCodigo.get(x.codigo) ?? null, cantidad_piezas: x.piezas ?? 0 })) }
              : undefined,
          },
        });
        registros++;
        if (pvc) {
          for (let k = 0; k < elegir([0, 1, 1, 2]); k++) {
            const [cr, cg, cb] = elegir(colores);
            const contenido = png(cr, cg, cb);
            await prisma.planillaFoto.create({ data: { fila_id: fila.id, mime: "image/png", tamano: contenido.length, contenido } });
            fotos++;
          }
        }
      }
    }
  }

  // Una planilla guardada corregida después, con su versión previa.
  const corregida = await prisma.planillaProduccion.findFirst({
    where: { estacion_trabajo_id: estacionTrabajo.id, estacion: "LIJADO", estado: "GUARDADA" },
    orderBy: { fecha: "asc" },
    include: { filas: { orderBy: { orden: "asc" } } },
  });
  if (corregida && corregida.filas[0]) {
    const f = corregida.filas[0];
    await prisma.planillaVersion.create({
      data: {
        planilla_id: corregida.id,
        version: 1,
        datos: { estado: "GUARDADA", operarios: corregida.operarios, filas: corregida.filas.map((x) => ({ ...x, fotos: 0, cantidad_piezas: x.id === f.id ? (x.cantidad_piezas ?? 0) - 2 : x.cantidad_piezas })) } as unknown as Prisma.InputJsonValue,
        guardada_por: USUARIO,
        guardada_en: corregida.guardada_en ?? corregida.actualizado_en,
        reemplazada_por: USUARIO,
        reemplazada_en: new Date(corregida.actualizado_en.getTime() + 20 * 60_000),
      },
    });
    console.log("Planilla corregida de ejemplo:", corregida.estacion, corregida.fecha.toISOString().slice(0, 10));
  }

  // La planificación de ejemplo borra y recarga filas de las planificaciones compartidas: solo si se pide.
  if (process.argv.includes("--planificacion")) await sembrarPlanificacion(listoTermo.id);

  console.log(`Sembrado: ${planillas} planillas, ${registros} registros, ${fotos} fotos (${dias[0]} a ${dias[ultimo]}). Estación de trabajo: ${ESTACION_TRABAJO}.`);
  console.log(`Pedidos: ${elegidos.map((p) => `${p.c} (${p.total})`).join(", ") || "ninguno"}. Sin total (Reproceso): ${sinTotal ?? "ninguno"}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

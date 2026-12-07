import { z } from "zod";
import { Prisma, type DocumentoPedidoTipo } from "@prisma/client";
import { prisma } from "../../../config/prisma";
import { AppError } from "../../../utils/AppError";
import { PERMISOS } from "../../auth/permisos";
import { CargarOrdenSchema } from "../../ordenes/schemas/create-orden.schema";
import { previsualizarOrden, type OrdenPreviewDTO } from "../../ordenes/services/preparar-orden.service";
import { syncOrdenFromTeowin } from "../../ordenes/services/sync-orden.service";
import { toOrdenResponseDTO } from "../../ordenes/mappers/to-orden-response.dto";
import { ETIQUETA_TIPO, TIPOS_DOCUMENTO } from "../../documentos-pedido/schemas/documento-pedido.schema";
import { definirHerramienta } from "../herramienta";
import { crearTicketSubida, TICKET_MINUTOS, type DestinoSubida } from "../subidas-tickets";
import { errorDeValidacion, esUuid, resolverOrden, resolverPedido, rutas, url } from "./comun";

// Herramientas de carga (solo admin: `escribe: true` exige además `mcp.cargar`). Usan los MISMOS servicios que
// POST /ordenes/previsualizar y POST /ordenes (que leen TeoWin en solo lectura) y los mismos mensajes de error.

const codigoOrden = z.number().int().positive().describe("Número de orden de fabricación de TeoWin (entero de 9 dígitos, ej. 264700003).");

/** Los errores con `data` (p. ej. los módulos pendientes de un 422) pierden la data en el MCP: se pasa al mensaje. */
export function aplanarError(err: unknown): never {
  const v = errorDeValidacion(err);
  if (v) throw v;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new AppError("Ya existe una orden activa con ese número (409): ya está cargada.", 409);
  }
  if (err instanceof AppError && err.data !== undefined && err.data !== null) {
    throw new AppError(`${err.message} Detalle: ${JSON.stringify(err.data)}`, err.statusCode, err.data);
  }
  throw err;
}

/** Resumen de la previsualización: los módulos que coinciden solo se cuentan; los que difieren se listan para resolverlos. */
export function resumirPreview(p: OrdenPreviewDTO) {
  return {
    orden: { numero_fabricacion: p.codigoOrdenFabricacion, numero_custom: p.numeroOrdenCustom, descripcion: p.descripcion },
    hay_diferencias: p.hayDiferencias,
    pedidos: p.pedidos.map((pe) => {
      const conDiferencia = pe.modulos.filter((m) => !m.coincide);
      return {
        codigo_pedido: pe.codigo_pedido,
        referencia: pe.referencia,
        nombre_comercial: pe.nombreComercial,
        termo_segun_despiece: pe.termo_despiece,
        termo_segun_partida: pe.termo_partida,
        coincide: pe.coincide,
        modulos_total: pe.modulos.length,
        modulos_que_coinciden: pe.modulos.length - conDiferencia.length,
        modulos_con_diferencia: conDiferencia.map((m) => ({ pedido: m.pedido, modulo_id: m.modulo_id, descripcion: m.descripcion, termo_despiece: m.termo_despiece, termo_partida: m.termo_partida })),
        modulos_sin_piezas_de_corte_con_termolaminado_en_partida: pe.modulos_sin_piezas.map((m) => ({ pedido: m.pedido, modulo_id: m.modulo_id, descripcion: m.descripcion, termo_despiece: m.termo_despiece, termo_partida: m.termo_partida })),
      };
    }),
  };
}

export const previsualizarOrdenHerramienta = definirHerramienta({
  nombre: "previsualizar_orden",
  titulo: "Previsualizar la carga de una orden",
  descripcion:
    "Primer paso para cargar una orden nueva: lee la orden en TeoWin (solo lectura) y muestra lo que se cargaría, SIN escribir nada: pedidos, módulos y, por pedido, el termolaminado según el despiece y según la partida. " +
    "Lista los módulos CON DIFERENCIA entre despiece y partida (y los módulos sin piezas de corte con termolaminado en la partida), que hay que resolver al cargar. " +
    "Falla igual que la pantalla si la orden no existe en TeoWin (404), ya está cargada (409) o no tiene piezas de corte (422). " +
    "Usala SIEMPRE antes de cargar_orden y mostrale el resultado al usuario. Solo admin.",
  permisos: [PERMISOS.ORDENES_GESTIONAR],
  escribe: true,
  entrada: { orden: codigoOrden },
  async ejecutar(a) {
    const prev = await previsualizarOrden(a.orden);
    const datos = resumirPreview(prev);
    const nDif = datos.pedidos.reduce((n, p) => n + p.modulos_con_diferencia.length + p.modulos_sin_piezas_de_corte_con_termolaminado_en_partida.length, 0);
    return {
      texto: prev.hayDiferencias
        ? `La orden ${prev.codigoOrdenFabricacion} se puede cargar, pero hay ${nDif} módulo(s) con diferencia que hay que resolver. NO elijas por el usuario: preguntale, módulo por módulo, si usar el valor del DESPIECE, el de la PARTIDA o una cantidad MANUAL, y recién entonces llamá a cargar_orden con sus respuestas.`
        : `La orden ${prev.codigoOrdenFabricacion} se puede cargar sin resoluciones: no hay diferencias entre despiece y partida. Confirmá con el usuario antes de llamar a cargar_orden.`,
      datos,
    };
  },
});

export const cargarOrden = definirHerramienta({
  nombre: "cargar_orden",
  titulo: "Cargar una orden en la app",
  descripcion:
    "ESCRIBE en la app: carga una orden de TeoWin (cabecera, pedidos, módulos, piezas, partidas y termolaminado) igual que el botón «Agregar orden». " +
    "ANTES de usarla: 1) llamá a previsualizar_orden; 2) mostrale al usuario el resultado; 3) si hay módulos con diferencia entre despiece y partida, PREGUNTÁLE al usuario cómo resolver CADA UNO (DESPIECE, PARTIDA o MANUAL con una cantidad entera >= 0). " +
    "NUNCA elijas una resolución por tu cuenta ni la repitas para todos sin que el usuario lo diga; 4) recién con su confirmación llamá a esta herramienta con `resoluciones`. " +
    "Si falta resolver algún módulo responde error 422 con la lista de pendientes y no escribe nada; si la orden ya está cargada, 409; si no existe en TeoWin, 404; si TeoWin falla leyendo partidas, 502. No borra ni modifica órdenes existentes. Solo admin.",
  permisos: [PERMISOS.ORDENES_GESTIONAR],
  escribe: true,
  entrada: {
    orden: codigoOrden,
    resoluciones: z
      .array(
        z.object({
          pedido: z.string().describe("Código del pedido, tal cual lo devolvió previsualizar_orden."),
          modulo_id: z.number().int().describe("idEscena del módulo, tal cual lo devolvió previsualizar_orden."),
          origen: z.enum(["DESPIECE", "PARTIDA", "MANUAL"]).describe("Qué valor usar para el termolaminado del módulo: el del despiece, el de la partida o una cantidad manual."),
          cantidad: z.number().int().min(0).optional().describe("Solo con origen MANUAL: cantidad de piezas a termolaminar (entero >= 0). Con DESPIECE o PARTIDA se ignora."),
        }),
      )
      .max(5000)
      .optional()
      .describe("Resolución de cada módulo con diferencia (los que coinciden no hace falta). Cada una debe haber sido elegida por el usuario."),
  },
  async ejecutar(a, ctx) {
    try {
      // Mismo esquema que POST /ordenes (valida la cantidad MANUAL).
      const body = CargarOrdenSchema.parse({ codigoOrdenFabricacion: a.orden, resoluciones: a.resoluciones ?? [] });
      const orden = await syncOrdenFromTeowin(body.codigoOrdenFabricacion, body.resoluciones, ctx.usuario.nombre_completo);
      const dto = toOrdenResponseDTO(orden);
      return {
        texto: `Orden ${dto.codigoOrdenFabricacion} cargada: ${dto.pedidosCount} pedido(s).`,
        datos: {
          orden: { id: dto.id, numero_fabricacion: dto.codigoOrdenFabricacion, numero_custom: dto.numeroOrdenCustom, descripcion: dto.descripcion, estado: dto.estado, lineas: dto.lineas, pedidos: dto.pedidosCount, link: url(ctx, rutas.orden(dto.id)) },
        },
      };
    } catch (e) {
      aplanarError(e);
    }
  },
});

// ───────────────────────── preparar_subida ─────────────────────────

const NOMBRE_MAX = 80;

export function instruccionesSubida(urlSubida: string) {
  return [
    // --ssl-no-revoke: el curl de Windows (Schannel) no puede consultar la revocación del certificado de la autoridad
    // local de Caddy y falla (código 35). Sigue validando la cadena del certificado; solo omite esa consulta.
    `Subí el archivo con: curl.exe -sS --ssl-no-revoke -H "Authorization: Bearer <tu token>" -F "archivo=@<ruta del archivo>" ${urlSubida}`,
    "Reemplazá <ruta del archivo> por la ruta local del archivo y <tu token> por el token del MCP (está en la configuración de Claude Code; no se lo pidas al usuario por la conversación).",
    `El archivo NO se lee ni se manda por la conversación: lo sube curl directamente. El enlace sirve una sola vez y vence en ${TICKET_MINUTOS} minutos.`,
    "Si curl se queja del certificado de la red interna, avisale al usuario en vez de desactivar la verificación por tu cuenta (nunca uses -k ni --insecure).",
  ];
}

export const prepararSubida = definirHerramienta({
  nombre: "preparar_subida",
  titulo: "Preparar la subida de un archivo",
  descripcion:
    "ESCRIBE en la app (en dos pasos): valida el destino y devuelve una URL de un solo uso (vence en 10 minutos) y las instrucciones con curl para subir ahí el archivo. El archivo no pasa por la conversación. " +
    "Destinos: DOCUMENTO (PDF de un pedido; requiere `pedido` y `documento_tipo`), PLANO (imagen JPG/PNG/WEBP o PDF de un pedido; `pedido`, opcional `modulo`), ESCENA (.3d de TeoWin de un pedido; `pedido`) y HOJA_CORTE (PDF de una orden; `orden`, o `pedido` para usar su orden). " +
    "`pedido` es el código (o id); `orden` el número de fabricación, custom o id (sirve también para desambiguar un código de pedido repetido). `modulo` es el idEscena dentro del pedido o el id del módulo. " +
    "`nombre` es la etiqueta que se muestra (máx. 80; en DOCUMENTO es opcional y por defecto el nombre del tipo). Máximo 40 MB por archivo. Valida que el destino exista y esté vigente; no sube nada por sí sola. Solo admin.",
  permisos: [PERMISOS.DOCUMENTACION_GESTIONAR],
  escribe: true,
  entrada: {
    destino: z.enum(["DOCUMENTO", "PLANO", "ESCENA", "HOJA_CORTE"]).describe("Qué se va a subir."),
    pedido: z.string().optional().describe("Código o id del pedido (DOCUMENTO, PLANO, ESCENA; en HOJA_CORTE sirve para tomar su orden)."),
    orden: z.string().optional().describe("Número o id de la orden (HOJA_CORTE; en los demás destinos solo desambigua el código del pedido)."),
    documento_tipo: z.enum(TIPOS_DOCUMENTO).optional().describe("Solo DOCUMENTO: NOTA_PEDIDO, DETALLE_REMISION, ESCANDALLO_PLACARES, HERRAJES_PLACARES, ACCESORIOS_PLACARES, HERRAJES_COCINAS o ACCESORIOS_COCINAS."),
    modulo: z.string().optional().describe("Solo PLANO (opcional): idEscena del módulo dentro del pedido, o id del módulo, para asociar el plano."),
    nombre: z.string().optional().describe("Nombre a mostrar del archivo (1 a 80 caracteres)."),
  },
  async ejecutar(a, ctx) {
    const nombreRecortado = a.nombre?.trim() ?? "";
    if (nombreRecortado.length > NOMBRE_MAX) throw new AppError(`El nombre no puede superar los ${NOMBRE_MAX} caracteres.`, 400);
    let destino: DestinoSubida;
    let descripcion: string;
    let pantalla: string;

    if (a.destino === "HOJA_CORTE") {
      if (!nombreRecortado) throw new AppError("Falta el nombre de la hoja de corte (`nombre`).", 400);
      let ordenId: string;
      if (a.orden) ordenId = (await resolverOrden(a.orden)).id;
      else if (a.pedido) ordenId = (await resolverPedido(a.pedido)).orden_id;
      else throw new AppError("Para una hoja de corte indicá la `orden` (o un `pedido` de esa orden).", 400);
      const o = await resolverOrden(ordenId);
      destino = { tipo: "HOJA_CORTE", ordenId: o.id, nombre: nombreRecortado };
      descripcion = `Hoja de corte «${nombreRecortado}» (PDF) para la orden ${o.codigoOrdenFabricacion} (${o.numeroOrdenCustom})`;
      pantalla = rutas.hojasCorte(o.id);
    } else {
      if (!a.pedido) throw new AppError("Indicá el `pedido` (código o id).", 400);
      const p = await resolverPedido(a.pedido, a.orden);
      if (a.destino === "DOCUMENTO") {
        if (!a.documento_tipo) throw new AppError("Para un DOCUMENTO indicá `documento_tipo`.", 400);
        const tipo = a.documento_tipo as DocumentoPedidoTipo;
        const nombre = nombreRecortado || ETIQUETA_TIPO[tipo];
        destino = { tipo: "DOCUMENTO", pedidoId: p.id, documentoTipo: tipo, nombre };
        descripcion = `Documento «${ETIQUETA_TIPO[tipo]}» (PDF) para el pedido ${p.codigo_pedido}`;
      } else if (a.destino === "PLANO") {
        if (!nombreRecortado) throw new AppError("Falta el nombre del plano (`nombre`).", 400);
        let moduloId: string | null = null;
        if (a.modulo?.trim()) {
          const ref = a.modulo.trim();
          const m = esUuid(ref)
            ? await prisma.modulo.findUnique({ where: { id: ref.toLowerCase() }, select: { id: true, pedido_id: true, estado: true } })
            : Number.isInteger(Number(ref))
              ? await prisma.modulo.findFirst({ where: { pedido_id: p.id, idEscena: Number(ref), estado: { not: "ELIMINADO" } }, select: { id: true, pedido_id: true, estado: true } })
              : null;
          if (!m || m.pedido_id !== p.id || m.estado === "ELIMINADO") throw new AppError(`El módulo «${ref}» no pertenece al pedido ${p.codigo_pedido}.`, 400);
          moduloId = m.id;
        }
        destino = { tipo: "PLANO", pedidoId: p.id, moduloId, nombre: nombreRecortado };
        descripcion = `Plano «${nombreRecortado}» (JPG, PNG, WEBP o PDF) para el pedido ${p.codigo_pedido}${moduloId ? ` (asociado al módulo ${a.modulo})` : ""}`;
      } else {
        if (!nombreRecortado) throw new AppError("Falta el nombre de la escena (`nombre`).", 400);
        destino = { tipo: "ESCENA", pedidoId: p.id, nombre: nombreRecortado };
        descripcion = `Escena 3D «${nombreRecortado}» (.3d de TeoWin) para el pedido ${p.codigo_pedido}`;
      }
      pantalla = rutas.pedido(p.id);
    }

    const ticket = crearTicketSubida(ctx.tokenId, ctx.usuario.id, destino);
    const urlSubida = `${ctx.appUrl.replace(/\/+$/, "")}/api/mcp/subidas/${ticket.id}`;
    return {
      texto: `${descripcion}. Subí el archivo con curl a la URL indicada antes de que venza (${TICKET_MINUTOS} min); es de un solo uso.`,
      datos: {
        url: urlSubida,
        vence_en: new Date(ticket.vence).toISOString(),
        destino: descripcion,
        instrucciones: instruccionesSubida(urlSubida),
        pantalla_destino: url(ctx, pantalla),
      },
    };
  },
});

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { AppError } from "../../utils/AppError";
import { PERMISOS } from "../auth/permisos";
import type { ContextoMcp, HerramientaMcp } from "./herramienta";
import { HERRAMIENTAS } from "./herramientas";
import { conTimeout, limitadorLlamadas, MSG_RATE_LIMIT, verificarTamanoRespuesta, type LimitadorVentana } from "./limites";
import { registrarLlamada, type LlamadaRegistrada } from "./registro";

// Servidor MCP (diseño.md §22). Se arma uno nuevo por request (modo sin estado) con las herramientas que el usuario
// del token puede usar, así Claude solo ve lo que le corresponde.

const NOMBRE_SERVIDOR = "seguimiento-productivo";
const VERSION_SERVIDOR = "1.0.0";

/** Herramientas que puede usar quien tiene `permisos`: todos los permisos de la herramienta y, si escribe, `mcp.cargar`. */
export function herramientasPermitidas<H extends Pick<HerramientaMcp, "permisos" | "escribe">>(catalogo: readonly H[], permisos: readonly string[]): H[] {
  return catalogo.filter((h) => h.permisos.every((p) => permisos.includes(p)) && (!h.escribe || permisos.includes(PERMISOS.MCP_CARGAR)));
}

const error = (mensaje: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: mensaje }] });

/** Texto de error para el modelo: los AppError con su mensaje; el resto, genérico (sin stack ni detalles internos). */
function mensajeDeError(e: unknown): string {
  if (e instanceof AppError) return e.message;
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`;
  }
  return "Error interno del servidor.";
}

/** Texto de la respuesta: el resumen (si hay) y los datos como JSON. */
export const textoDeRespuesta = (r: { texto?: string; datos: unknown }): string =>
  (r.texto ? `${r.texto}\n\n` : "") + (JSON.stringify(r.datos) ?? "null");

export function ejecutarHerramienta(
  h: HerramientaMcp,
  ctx: ContextoMcp,
  limitador: LimitadorVentana = limitadorLlamadas,
  registrar: (l: LlamadaRegistrada) => Promise<void> = registrarLlamada,
) {
  return async (args: unknown): Promise<CallToolResult> => {
    if (!limitador.intentar(ctx.tokenId)) return error(MSG_RATE_LIMIT);
    const inicio = Date.now();
    let respuesta: CallToolResult;
    let mensajeError: string | null = null;
    try {
      const r = await conTimeout(h.ejecutar(args as never, ctx));
      respuesta = { content: [{ type: "text", text: verificarTamanoRespuesta(textoDeRespuesta(r)) }] };
    } catch (e) {
      mensajeError = mensajeDeError(e);
      if (!(e instanceof AppError) && !(e instanceof ZodError)) console.error(`[mcp] ${h.nombre}:`, e);
      respuesta = error(mensajeError);
    }
    // Sin await: el registro no demora la respuesta (registrarLlamada no tira).
    void registrar({
      tokenId: ctx.tokenId,
      usuarioId: ctx.usuario.id,
      herramienta: h.nombre,
      argumentos: args,
      ok: mensajeError === null,
      error: mensajeError,
      duracionMs: Date.now() - inicio,
    });
    return respuesta;
  };
}

export function crearServidorMcp(ctx: ContextoMcp, catalogo: readonly HerramientaMcp[] = HERRAMIENTAS): McpServer {
  const server = new McpServer({ name: NOMBRE_SERVIDOR, version: VERSION_SERVIDOR });
  for (const h of herramientasPermitidas(catalogo, ctx.usuario.permisos)) {
    // Los tipos genéricos del SDK con un shape dinámico se vuelven demasiado profundos: se registra con tipos sueltos.
    const registrar = server.registerTool.bind(server) as (nombre: string, config: object, cb: unknown) => unknown;
    registrar(
      h.nombre,
      {
        title: h.titulo,
        description: h.descripcion,
        inputSchema: h.entrada,
        annotations: { readOnlyHint: !h.escribe, destructiveHint: false, openWorldHint: false },
      },
      ejecutarHerramienta(h, ctx),
    );
  }
  return server;
}

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { env } from "../../config/env";
import { AppError } from "../../utils/AppError";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/ApiResponse";
import { PERMISOS } from "../auth/permisos";
import { crearDocumento } from "../documentos-pedido/services/documentos-pedido.service";
import { crearEscena } from "../escenas-pedido/services/escenas-pedido.service";
import { crearHoja, MAX_PDF_BYTES } from "../hojas-corte/services/hojas-corte.service";
import { crearPlano } from "../planos-pedido/services/planos-pedido.service";
import { autenticarTokenApi } from "./auth-token";
import type { ContextoMcp } from "./herramienta";
import { crearServidorMcp } from "./mcp.server";
import { registrarLlamada } from "./registro";
import { consumirTicketSubida, type TicketSubida } from "./subidas-tickets";

// Endpoint del MCP (diseño.md §22). Montado en app.ts en /api/mcp ANTES del `autenticar` de sesión: usa su propio
// middleware con token de API. Transporte Streamable HTTP sin estado y con respuesta JSON.
export const mcpRouter = Router();

const noPermitido = (_req: Request, res: Response) => {
  res.setHeader("Allow", "POST");
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Método no permitido: este MCP funciona sin sesiones, usá POST." }, id: null });
};

mcpRouter.post(
  "/",
  autenticarTokenApi,
  catchAsync(async (req, res) => {
    const ctx: ContextoMcp = { usuario: req.usuario!, tokenId: req.tokenApiId!, appUrl: env.APP_URL_PUBLICA };
    const server = crearServidorMcp(ctx);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    // El parser JSON global ya leyó el body: se le pasa ya parseado.
    await transport.handleRequest(req, res, req.body);
  }),
);
mcpRouter.get("/", noPermitido);
mcpRouter.delete("/", noPermitido);

// ---- Subida de archivos con ticket (no pasan por la conversación con el modelo) ----

const subirArchivo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 5, parts: 8 },
}).single("archivo");

function recibirArchivo(req: Request, res: Response, next: NextFunction) {
  if (!req.is("multipart/form-data")) return next(new AppError("Enviá el archivo como multipart/form-data, en el campo «archivo».", 400));
  subirArchivo(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") return next(new AppError("El archivo supera el máximo de 40 MB.", 413));
      if (err.code === "LIMIT_UNEXPECTED_FILE") return next(new AppError("Enviá un solo archivo, en el campo «archivo».", 400));
    }
    return next(new AppError("No se pudo leer el archivo enviado.", 400));
  });
}

const MIME_POR_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

// curl manda el tipo según la extensión y, si no la conoce, application/octet-stream: en ese caso se deduce de la
// extensión (igual se verifica la firma del contenido en crearPlano).
function mimeDelArchivo(mimetype: string, nombre: string): string {
  const m = mimetype.split(";")[0].trim().toLowerCase();
  if (m && m !== "application/octet-stream") return m;
  return MIME_POR_EXTENSION[nombre.split(".").pop()?.toLowerCase() ?? ""] ?? m;
}

const link = (ruta: string) => `${env.APP_URL_PUBLICA}${ruta}`;

async function guardarSegunDestino(t: TicketSubida, archivo: { nombre: string; mime: string; contenido: Buffer }) {
  const d = t.destino;
  switch (d.tipo) {
    case "DOCUMENTO": {
      const doc = await crearDocumento(d.pedidoId, { tipo: d.documentoTipo, nombre: d.nombre, nombreArchivo: archivo.nombre, contenido: archivo.contenido });
      return { creado: doc, link: link(`/pedidos/${d.pedidoId}/documentos/${doc.id}`) };
    }
    case "PLANO": {
      const plano = await crearPlano(d.pedidoId, {
        nombre: d.nombre,
        nombreArchivo: archivo.nombre,
        moduloId: d.moduloId ?? undefined,
        mime: archivo.mime,
        contenido: archivo.contenido,
      });
      return { creado: plano, link: link(`/pedidos/${d.pedidoId}/planos/${plano.id}`) };
    }
    case "ESCENA": {
      const escena = await crearEscena(d.pedidoId, { nombre: d.nombre, nombreArchivo: archivo.nombre, contenido: archivo.contenido });
      return { creado: escena, link: link(`/pedidos/${d.pedidoId}/escenas/${escena.id}`) };
    }
    case "HOJA_CORTE": {
      const hoja = await crearHoja(d.ordenId, { nombre: d.nombre, nombreArchivo: archivo.nombre, contenido: archivo.contenido });
      return { creado: hoja, link: link(`/ordenes/${d.ordenId}/hojas-corte/${hoja.id}`) };
    }
  }
}

mcpRouter.post(
  "/subidas/:ticket",
  autenticarTokenApi,
  (req, _res, next) =>
    next(req.usuario!.permisos.includes(PERMISOS.MCP_CARGAR) ? undefined : new AppError("No tenés permiso para realizar esta acción.", 403)),
  recibirArchivo,
  catchAsync(async (req, res) => {
    if (!req.file) throw new AppError("Falta el archivo (campo «archivo»).", 400);
    // El ticket se consume recién con el archivo en mano (un ticket es de un solo uso y solo del token que lo creó).
    const ticket = consumirTicketSubida(String(req.params.ticket), req.tokenApiId!);
    if (!ticket) throw new AppError("El ticket de subida no existe o venció. Pedí uno nuevo con preparar_subida.", 404);

    const inicio = Date.now();
    // multer 2.x ya entrega el nombre original en UTF-8.
    const nombre = req.file.originalname.slice(0, 255) || "archivo";
    const registrar = (ok: boolean, error: string | null) =>
      void registrarLlamada({
        tokenId: req.tokenApiId!,
        usuarioId: req.usuario!.id,
        herramienta: "subida",
        argumentos: { destino: ticket.destino, archivo: nombre, bytes: req.file!.size },
        ok,
        error,
        duracionMs: Date.now() - inicio,
      });
    try {
      const r = await guardarSegunDestino(ticket, { nombre, mime: mimeDelArchivo(req.file.mimetype, nombre), contenido: req.file.buffer });
      registrar(true, null);
      return sendResponse(res, 201, { destino: ticket.destino.tipo, ...r }, "Archivo cargado.");
    } catch (e) {
      registrar(false, e instanceof AppError ? e.message : "Error interno del servidor.");
      throw e;
    }
  }),
);

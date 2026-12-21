import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import { env } from "../../config/env";
import { catchAsync } from "../../utils/catchAsync";
import { autenticarTokenApi } from "./auth-token";
import type { ContextoMcp } from "./herramienta";
import { crearServidorMcp } from "./mcp.server";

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

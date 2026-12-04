import { Router } from "express";
import { sendResponse } from "../../utils/ApiResponse";
import { catchAsync } from "../../utils/catchAsync";
import { parseIdParam } from "../../utils/parseIdParam";
import { requierePermiso } from "../auth/auth.middleware";
import { PERMISOS } from "../auth/permisos";
import { parsearTokenCrear, parsearTokenExtender, parsearTokenRegenerar } from "./tokens-api.schema";
import {
  crearToken,
  eliminarToken,
  extenderToken,
  listarTokens,
  listarUsuariosElegibles,
  regenerarToken,
  revocarToken,
} from "./tokens-api.service";

// Tokens de API del MCP — diseño.md §22. Montado en /api/tokens-api (después de `autenticar`). Todo con tokens.gestionar (admin).
export const tokensApiRouter = Router();
tokensApiRouter.use(requierePermiso(PERMISOS.TOKENS_GESTIONAR));

tokensApiRouter.get("/", catchAsync(async (_req, res) => sendResponse(res, 200, await listarTokens())));

tokensApiRouter.get("/usuarios", catchAsync(async (_req, res) => sendResponse(res, 200, await listarUsuariosElegibles())));

tokensApiRouter.post(
  "/",
  catchAsync(async (req, res) => sendResponse(res, 201, await crearToken(parsearTokenCrear(req.body), req.usuario!.id))),
);

tokensApiRouter.post(
  "/:id/regenerar",
  catchAsync(async (req, res) =>
    sendResponse(res, 201, await regenerarToken(parseIdParam(String(req.params.id)), parsearTokenRegenerar(req.body), req.usuario!.id)),
  ),
);

tokensApiRouter.patch(
  "/:id",
  catchAsync(async (req, res) =>
    sendResponse(res, 200, await extenderToken(parseIdParam(String(req.params.id)), parsearTokenExtender(req.body).vence_en)),
  ),
);

tokensApiRouter.post(
  "/:id/revocar",
  catchAsync(async (req, res) => sendResponse(res, 200, await revocarToken(parseIdParam(String(req.params.id)), req.usuario!.id))),
);

tokensApiRouter.delete(
  "/:id",
  catchAsync(async (req, res) => {
    await eliminarToken(parseIdParam(String(req.params.id)), req.usuario!.id);
    return sendResponse(res, 200, null);
  }),
);

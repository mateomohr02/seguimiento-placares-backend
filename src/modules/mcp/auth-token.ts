import type { RequestHandler } from "express";
import { prisma } from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import { catchAsync } from "../../utils/catchAsync";
import { nombreCompleto } from "../auth/auth.middleware";
import { PERMISOS } from "../auth/permisos";
import { cargarUsuarioDeSesion } from "../auth/sesion-usuario";
import { hashearToken, leerTokenDeEncabezado } from "./token-formato";

export { generarToken, hashearToken, tieneFormatoDeToken } from "./token-formato";

declare module "express-serve-static-core" {
  interface Request {
    /** Id del token de API con el que llegó el pedido (solo en las rutas del MCP). */
    tokenApiId?: string;
  }
}

export const TOKEN_INVALIDO = "Token del MCP inválido, vencido o revocado. Pedile uno nuevo al administrador.";
const ULTIMO_USO_CADA_MS = 60_000;

// Autenticación del MCP por token de API (distinta de `autenticar`, que es la de la sesión de PIN). Verifica el hash
// del token: fila no revocada, no eliminada y no vencida, con el usuario activo y con `mcp.usar`. Arma `req.usuario`
// igual que `autenticar` (los permisos salen de la base en cada llamada). 401 con un mensaje único, sin decir por qué.
export const autenticarTokenApi: RequestHandler = catchAsync(async (req, _res, next) => {
  const secreto = leerTokenDeEncabezado(req.headers.authorization);
  if (!secreto) throw new AppError(TOKEN_INVALIDO, 401);

  const ahora = new Date();
  const token = await prisma.tokenApi.findFirst({
    where: { hash: hashearToken(secreto), eliminado_en: null, revocado_en: null, vence_en: { gt: ahora } },
    select: { id: true, usuario_id: true, ultimo_uso_en: true },
  });
  if (!token) throw new AppError(TOKEN_INVALIDO, 401);

  const u = await cargarUsuarioDeSesion({ id: token.usuario_id });
  if (!u || !u.permisos.includes(PERMISOS.MCP_USAR)) throw new AppError(TOKEN_INVALIDO, 401);

  // `ultimo_uso_en` como mucho una vez por minuto por token (el filtro va en la base: sirve con varias instancias).
  if (!token.ultimo_uso_en || ahora.getTime() - token.ultimo_uso_en.getTime() >= ULTIMO_USO_CADA_MS) {
    await prisma.tokenApi.updateMany({
      where: { id: token.id, OR: [{ ultimo_uso_en: null }, { ultimo_uso_en: { lt: new Date(ahora.getTime() - ULTIMO_USO_CADA_MS) } }] },
      data: { ultimo_uso_en: ahora },
    });
  }

  req.usuario = { ...u, nombre_completo: nombreCompleto(u) };
  req.tokenApiId = token.id;
  next();
});

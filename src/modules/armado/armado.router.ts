import { Router, type RequestHandler } from "express";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/ApiResponse";
import { AppError } from "../../utils/AppError";
import { parseIdParam } from "../../utils/parseIdParam";
import { parsearBody } from "../../utils/parsearBody";
import { requierePermiso } from "../auth/auth.middleware";
import { PERMISOS } from "../auth/permisos";
import { CancelarSchema, CodigoSchema, OtroSchema, ParteSchema, ReclamoSchema, ReprocesoSchema } from "./armado.schema";
import { modulosDePedidoTeowinArmado } from "./pedido-teowin";
import { avancePedido } from "./services/avance.service";
import { indicadores } from "./services/indicadores.service";
import { getParte, guardarParte, listarEstaciones } from "./services/partes.service";
import { cancelarRegistro, crearOtro, crearReclamo, crearReproceso, editarOtro, editarReclamo, escanear, identificarReproceso, misRegistros24h, registros } from "./services/registros.service";

// Armado: parte diario por escaneo (diseño.md §24). Montado en /api/armado.
// Cargar: armado.controlar + ser operario de una estación activa con Armado (lo exigen los servicios; admin en todas).
// Ver (parte, estaciones, registros): armado.controlar, planillas.configurar o calidad.indicadores.
export const armadoRouter = Router();

const controlar = requierePermiso(PERMISOS.ARMADO_CONTROLAR);
const ver: RequestHandler = (req, res, next) => {
  const p = req.usuario?.permisos ?? [];
  return [PERMISOS.ARMADO_CONTROLAR, PERMISOS.CALIDAD_INDICADORES, PERMISOS.PLANILLAS_CONFIGURAR].some((x) => p.includes(x)) ? next() : controlar(req, res, next);
};

const ids = (req: { params: Record<string, string | string[]> }) => [parseIdParam(String(req.params.est)), String(req.params.fecha)] as const;
const q = (req: { query: Record<string, unknown> }, k: string) => (typeof req.query[k] === "string" && req.query[k] !== "" ? (req.query[k] as string) : undefined);

armadoRouter.get("/estaciones", ver, catchAsync(async (req, res) => sendResponse(res, 200, await listarEstaciones(req.usuario!))));

armadoRouter.get("/partes/:est/:fecha", ver, catchAsync(async (req, res) => sendResponse(res, 200, await getParte(req.usuario!, ...ids(req)))));
armadoRouter.put(
  "/partes/:est/:fecha",
  controlar,
  catchAsync(async (req, res) => {
    const b = parsearBody(ParteSchema, req.body);
    sendResponse(res, 200, await guardarParte(req.usuario!, ...ids(req), { observaciones: b.observaciones, operarios: b.operarios, version: b.version }));
  }),
);
armadoRouter.post("/partes/:est/:fecha/escanear", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await escanear(req.usuario!, ...ids(req), parsearBody(CodigoSchema, req.body).codigo))));
armadoRouter.post(
  "/partes/:est/:fecha/reproceso/identificar",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await identificarReproceso(req.usuario!, ids(req)[0], parsearBody(CodigoSchema, req.body).codigo))),
);
armadoRouter.post("/partes/:est/:fecha/reprocesos", controlar, catchAsync(async (req, res) => sendResponse(res, 201, await crearReproceso(req.usuario!, ...ids(req), parsearBody(ReprocesoSchema, req.body)))));
armadoRouter.post("/partes/:est/:fecha/reclamos", controlar, catchAsync(async (req, res) => sendResponse(res, 201, await crearReclamo(req.usuario!, ...ids(req), parsearBody(ReclamoSchema, req.body)))));
armadoRouter.post("/partes/:est/:fecha/otros", controlar, catchAsync(async (req, res) => sendResponse(res, 201, await crearOtro(req.usuario!, ...ids(req), parsearBody(OtroSchema, req.body)))));

armadoRouter.put("/reclamos/:id", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await editarReclamo(req.usuario!, parseIdParam(req.params.id), parsearBody(ReclamoSchema, req.body)))));
armadoRouter.put("/otros/:id", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await editarOtro(req.usuario!, parseIdParam(req.params.id), parsearBody(OtroSchema, req.body)))));
armadoRouter.post("/registros/:id/cancelar", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await cancelarRegistro(req.usuario!, parseIdParam(req.params.id), parsearBody(CancelarSchema, req.body).motivo))));

armadoRouter.get(
  "/reclamos/pedido-teowin/:codigo",
  controlar,
  catchAsync(async (req, res) => {
    const codigo = String(req.params.codigo).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,40}$/.test(codigo)) throw new AppError("El código de pedido no es válido (solo letras, números, guion y guion bajo; máximo 40).", 400);
    sendResponse(res, 200, await modulosDePedidoTeowinArmado(codigo));
  }),
);

armadoRouter.get(
  "/pedidos/:codigo/avance",
  requierePermiso(PERMISOS.PRODUCCION_VER),
  catchAsync(async (req, res) => {
    const a = await avancePedido(String(req.params.codigo));
    if (!a.en_app && a.modulos.total === 0) throw new AppError("No hay un pedido ni armados con ese código.", 404);
    sendResponse(res, 200, a);
  }),
);

armadoRouter.get("/mis-registros", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await misRegistros24h(req.usuario!))));
armadoRouter.get("/registros", ver, catchAsync(async (req, res) => sendResponse(res, 200, await registros(req.usuario!, q(req, "desde"), q(req, "hasta")))));
armadoRouter.get("/indicadores", requierePermiso(PERMISOS.CALIDAD_INDICADORES), catchAsync(async (req, res) => sendResponse(res, 200, await indicadores(q(req, "desde"), q(req, "hasta")))));

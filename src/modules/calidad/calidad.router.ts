import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/ApiResponse";
import { AppError } from "../../utils/AppError";
import { parseIdParam } from "../../utils/parseIdParam";
import { parsearBody } from "../../utils/parsearBody";
import { requierePermiso } from "../auth/auth.middleware";
import { PERMISOS } from "../auth/permisos";
import { modulosDePedidoTeowin } from "./pedido-teowin";
import { MotivoAltaSchema, MotivoEdicionSchema } from "./motivo-reclamo";
import { ReclamoSchema } from "./reclamo";
import { avancePedido, buscarPedidos } from "./services/avance.service";
import { anularPedidoTerminado, crearReclamo, editarReclamo, eliminarReclamo, terminarPedido } from "./services/cierre.service";
import { cambiarAccesorio, cancelarControl, controlarModulo, escanear } from "./services/control.service";
import { crearMotivo, editarMotivo, listarMotivos } from "./services/motivos.service";
import { indicadores } from "./services/indicadores.service";
import { misControles24h, registros } from "./services/registros.service";
import { getParte, guardarParte, listarEstaciones } from "./services/partes.service";

// Calidad: Parte diario de Fin de línea (diseño.md §23). Montado en /api/calidad.
// Cargar: calidad.controlar + ser operario de una estación activa con esa planilla (§23.11 punto 3; lo exigen los servicios).
// Ver (parte, reclamos, estaciones): calidad.controlar o calidad.indicadores.
export const calidadRouter = Router();

const controlar = requierePermiso(PERMISOS.CALIDAD_CONTROLAR);
const ver: RequestHandler = (req, res, next) => {
  const p = req.usuario?.permisos ?? [];
  return p.includes(PERMISOS.CALIDAD_CONTROLAR) || p.includes(PERMISOS.CALIDAD_INDICADORES) ? next() : controlar(req, res, next);
};
const texto = (max: number) => z.string().trim().max(max);

const ParteSchema = z.object({
  observaciones: texto(2000).nullish().transform((v) => (v === "" ? null : v)),
  operarios: z.array(z.object({ usuario_id: z.string().uuid("no es un id válido").nullable(), nombre: texto(80) })).max(40),
  version: z.string().nullish(),
});
const CodigoSchema = z.object({ codigo: z.string({ required_error: "es obligatorio" }).min(1, "es obligatorio").max(1000) });
const ModuloSchema = z.object({ modulo_id: z.string().uuid("no es un id válido") });
const CancelarSchema = z.object({ motivo: z.string({ required_error: "es obligatorio" }).trim().min(3, "debe tener entre 3 y 300 caracteres").max(300, "debe tener entre 3 y 300 caracteres") });
const AccesorioSchema = z.object({ es_accesorio: z.boolean({ required_error: "es obligatorio" }) });
const TerminadoSchema = z.object({ pedido_codigo: texto(60).min(1, "es obligatorio"), cliente: texto(200).nullish() });

const ids = (req: { params: Record<string, string | string[]> }) => [parseIdParam(String(req.params.estacionTrabajoId)), String(req.params.fecha)] as const;

// Motivos de reclamo (§23.29): ve la lista quien ve Calidad o configura; el alta la valida el servicio; la edición es solo de planillas.configurar.
const verMotivos: RequestHandler = (req, res, next) =>
  (req.usuario?.permisos ?? []).includes(PERMISOS.PLANILLAS_CONFIGURAR) ? next() : ver(req, res, next);
calidadRouter.get("/motivos-reclamo", verMotivos, catchAsync(async (_req, res) => sendResponse(res, 200, await listarMotivos())));
calidadRouter.post(
  "/motivos-reclamo",
  catchAsync(async (req, res) => {
    const { motivo, creado } = await crearMotivo(req.usuario!, parsearBody(MotivoAltaSchema, req.body).nombre);
    sendResponse(res, creado ? 201 : 200, motivo);
  }),
);
calidadRouter.patch(
  "/motivos-reclamo/:id",
  requierePermiso(PERMISOS.PLANILLAS_CONFIGURAR),
  catchAsync(async (req, res) => sendResponse(res, 200, await editarMotivo(parseIdParam(req.params.id), parsearBody(MotivoEdicionSchema, req.body)))),
);

const PlanillaQuery = z.enum(["FIN_DE_LINEA", "RECLAMOS"]).default("FIN_DE_LINEA");

calidadRouter.get(
  "/estaciones",
  ver,
  catchAsync(async (req, res) => {
    const planilla = PlanillaQuery.safeParse(req.query.planilla === "" ? undefined : req.query.planilla);
    if (!planilla.success) throw new AppError("planilla: debe ser FIN_DE_LINEA o RECLAMOS", 400);
    sendResponse(res, 200, await listarEstaciones(req.usuario!, planilla.data));
  }),
);

calidadRouter.get("/partes/:estacionTrabajoId/:fecha", ver, catchAsync(async (req, res) => sendResponse(res, 200, await getParte(req.usuario!, ...ids(req)))));
calidadRouter.put(
  "/partes/:estacionTrabajoId/:fecha",
  controlar,
  catchAsync(async (req, res) => {
    const b = parsearBody(ParteSchema, req.body);
    sendResponse(res, 200, await guardarParte(req.usuario!, ...ids(req), { observaciones: b.observaciones, operarios: b.operarios, version: b.version }));
  }),
);
calidadRouter.post(
  "/partes/:estacionTrabajoId/:fecha/escanear",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await escanear(req.usuario!, ...ids(req), parsearBody(CodigoSchema, req.body).codigo))),
);
calidadRouter.post(
  "/partes/:estacionTrabajoId/:fecha/controlar-modulo",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await controlarModulo(req.usuario!, ...ids(req), parsearBody(ModuloSchema, req.body).modulo_id))),
);
calidadRouter.post(
  "/partes/:estacionTrabajoId/:fecha/pedidos-terminados",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 201, await terminarPedido(req.usuario!, ...ids(req), parsearBody(TerminadoSchema, req.body)))),
);
calidadRouter.post(
  "/partes/:estacionTrabajoId/:fecha/reclamos",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 201, await crearReclamo(req.usuario!, ...ids(req), parsearBody(ReclamoSchema, req.body)))),
);

calidadRouter.post(
  "/controles/:id/cancelar",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await cancelarControl(req.usuario!, parseIdParam(req.params.id), parsearBody(CancelarSchema, req.body).motivo))),
);
calidadRouter.patch(
  "/controles/:id",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await cambiarAccesorio(req.usuario!, parseIdParam(req.params.id), parsearBody(AccesorioSchema, req.body).es_accesorio))),
);
calidadRouter.post("/pedidos-terminados/:id/anular", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await anularPedidoTerminado(req.usuario!, parseIdParam(req.params.id)))));
calidadRouter.get(
  "/reclamos/pedido-teowin/:codigo",
  controlar,
  catchAsync(async (req, res) => {
    const codigo = String(req.params.codigo).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{1,40}$/.test(codigo)) throw new AppError("El código de pedido no es válido (solo letras, números, guion y guion bajo; máximo 40).", 400);
    sendResponse(res, 200, await modulosDePedidoTeowin(codigo));
  }),
);
calidadRouter.put(
  "/reclamos/:id",
  controlar,
  catchAsync(async (req, res) => sendResponse(res, 200, await editarReclamo(req.usuario!, parseIdParam(req.params.id), parsearBody(ReclamoSchema, req.body)))),
);
calidadRouter.delete(
  "/reclamos/:id",
  controlar,
  catchAsync(async (req, res) => {
    await eliminarReclamo(req.usuario!, parseIdParam(req.params.id));
    sendResponse(res, 200, null);
  }),
);

// `/pedidos/buscar` va antes de `/pedidos/:codigo/avance` (rutas distintas, pero así no hay ambigüedad).
calidadRouter.get("/pedidos/buscar", controlar, catchAsync(async (req, res) => sendResponse(res, 200, await buscarPedidos(typeof req.query.q === "string" ? req.query.q : "", req.query.sin_terminados === "1"))));
calidadRouter.get(
  "/pedidos/:codigo/avance",
  requierePermiso(PERMISOS.PRODUCCION_VER),
  catchAsync(async (req, res) => {
    const a = await avancePedido(String(req.params.codigo));
    if (!a.en_app && a.controles.length === 0) throw new AppError("No hay un pedido ni controles de calidad con ese código.", 404);
    sendResponse(res, 200, a);
  }),
);

// Historial de Escanear (diseño.md §23.20): lo propio de las últimas 24 h.
calidadRouter.get("/mis-controles", ver, catchAsync(async (req, res) => sendResponse(res, 200, await misControles24h(req.usuario!))));

// Registros por día (diseño.md §23.17): el operario ve los de sus estaciones; quien ve todo, todos.
calidadRouter.get(
  "/registros",
  ver,
  catchAsync(async (req, res) => {
    const q = (k: string) => (typeof req.query[k] === "string" && req.query[k] !== "" ? (req.query[k] as string) : undefined);
    sendResponse(res, 200, await registros(req.usuario!, q("desde"), q("hasta")));
  }),
);

calidadRouter.get(
  "/indicadores",
  requierePermiso(PERMISOS.CALIDAD_INDICADORES),
  catchAsync(async (req, res) => {
    const q = (k: string) => (typeof req.query[k] === "string" && req.query[k] !== "" ? (req.query[k] as string) : undefined);
    sendResponse(res, 200, await indicadores(q("desde"), q("hasta")));
  }),
);

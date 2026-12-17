import { z } from "zod";
import { TIPOS_ARMADO } from "./clasificar-armado";
import { CODIGO_RECLAMO_RE, normalizarCodigoReclamo } from "../calidad/reclamo";

// Cuerpos de la API de Armado (diseño.md §24.8).
const texto = (max: number) => z.string().trim().max(max);
const textoOpcional = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullish());
const entero = (min: number, max: number) => z.number({ required_error: "es obligatorio", invalid_type_error: "debe ser un número" }).int("debe ser entero").min(min).max(max);

export const ParteSchema = z.object({
  observaciones: texto(2000).nullish().transform((v) => (v === "" ? null : v)),
  operarios: z.array(z.object({ usuario_id: z.string().uuid("no es un id válido").nullable(), nombre: texto(80) })).max(40),
  version: z.string().nullish(),
});

export const CodigoSchema = z.object({ codigo: z.string({ required_error: "es obligatorio" }).min(1, "es obligatorio").max(1000) });

export const ReprocesoSchema = z.object({
  codigo: z.string({ required_error: "es obligatorio" }).min(1, "es obligatorio").max(1000),
  piezas: z.array(z.object({ despiece_tipo_id: z.string().uuid("no es un id válido"), cantidad: entero(1, 1000) })).min(1, "elegí al menos una pieza").max(200),
  observaciones: textoOpcional(1000),
});
export type ReprocesoInput = z.infer<typeof ReprocesoSchema>;

export const ReclamoSchema = z.object({
  codigo_reclamo: z
    .string({ required_error: "es obligatorio" })
    .transform(normalizarCodigoReclamo)
    .refine((c) => CODIGO_RECLAMO_RE.test(c), "debe tener el formato HT-<número>, por ejemplo HT-12345"),
  pedido_recorte: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().toUpperCase().max(60).nullish()),
  modulos: z
    .array(
      z.object({
        cantidad: entero(1, 1000),
        tipo_armado: z.enum(TIPOS_ARMADO),
        id_escena: z.number().int().nullish(),
        descripcion: textoOpcional(300),
        cajones: entero(0, 100).nullish(),
      }),
    )
    .min(1, "cargá al menos un módulo")
    .max(500),
  observaciones: textoOpcional(1000),
});
export type ReclamoInput = z.infer<typeof ReclamoSchema>;

const hora = z.string({ required_error: "es obligatorio" }).datetime({ offset: true, message: "debe ser una hora ISO (por ejemplo 2026-12-15T10:30:00.000Z)" });
export const OtroSchema = z
  .object({
    hora_inicio: hora,
    hora_fin: hora,
    observaciones: z.string({ required_error: "es obligatorio" }).trim().min(3, "debe tener entre 3 y 500 caracteres").max(500, "debe tener entre 3 y 500 caracteres"),
  })
  .refine((o) => new Date(o.hora_fin).getTime() > new Date(o.hora_inicio).getTime(), { message: "la hora de fin debe ser posterior a la de inicio", path: ["hora_fin"] });
export type OtroInput = z.infer<typeof OtroSchema>;

export const CancelarSchema = z.object({ motivo: z.string({ required_error: "es obligatorio" }).trim().min(3, "debe tener entre 3 y 300 caracteres").max(300, "debe tener entre 3 y 300 caracteres") });

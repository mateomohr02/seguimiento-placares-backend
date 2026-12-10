import { z } from "zod";

// Reclamo cargado a mano (diseño.md §23.1): código HT-<dígitos> obligatorio.
export const CODIGO_RECLAMO_RE = /^HT-\d+$/;

export const normalizarCodigoReclamo = (s: string) => s.trim().toUpperCase();
export const esCodigoReclamoValido = (s: string) => CODIGO_RECLAMO_RE.test(normalizarCodigoReclamo(s));

const textoOpcional = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullish());

export const ReclamoSchema = z.object({
  codigo: z
    .string({ required_error: "es obligatorio" })
    .transform(normalizarCodigoReclamo)
    .refine((c) => CODIGO_RECLAMO_RE.test(c), "debe tener el formato HT-<número>, por ejemplo HT-12345"),
  pedido_original: textoOpcional(60),
  modulos: z.number({ required_error: "es obligatorio", invalid_type_error: "debe ser un número" }).int("debe ser entero").min(0).max(1000),
  observaciones: textoOpcional(1000),
});
export type ReclamoInput = z.infer<typeof ReclamoSchema>;

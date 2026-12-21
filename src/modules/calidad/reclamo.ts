import { z } from "zod";
import { TERMINACIONES } from "./clasificar-modulo";

// Reclamo cargado a mano (diseño.md §23.1): código HT-<dígitos> obligatorio.
export const CODIGO_RECLAMO_RE = /^HT-\d+$/;

export const normalizarCodigoReclamo = (s: string) => s.trim().toUpperCase();
export const esCodigoReclamoValido = (s: string) => CODIGO_RECLAMO_RE.test(normalizarCodigoReclamo(s));

const textoOpcional = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullish());

export const TIPOS_MODULO_RECLAMO = ["ALACENA", "BAJO", "COLUMNA", "PLACA", "PLACARD", "OTRO"] as const;
// Mismos acabados que los módulos controlados (diseño.md §23.25).
export const ACABADOS_RECLAMO = TERMINACIONES;

const entero = (min: number, max: number) => z.number({ required_error: "es obligatorio", invalid_type_error: "debe ser un número" }).int("debe ser entero").min(min).max(max);

export const ReclamoModuloSchema = z.object({
  cantidad: entero(1, 1000),
  tipo: z.enum(TIPOS_MODULO_RECLAMO),
  acabado: z.enum(ACABADOS_RECLAMO),
  modelo: textoOpcional(60),
  id_escena: z.number().int().nullish(),
  descripcion: textoOpcional(300),
  capitulo: textoOpcional(120),
  // Obligatorio (§23.29); que exista y esté activo lo valida el servicio.
  motivo_id: z.string({ required_error: "es obligatorio: elegí el motivo", invalid_type_error: "es obligatorio: elegí el motivo" }).uuid("no es un id válido"),
});

// «pedido_recorte»: pedido de TeoWin que se crea cuando el reclamo tiene piezas que se cortan de nuevo (se guarda en la columna pedido_original).
export const ReclamoSchema = z.object({
  codigo: z
    .string({ required_error: "es obligatorio" })
    .transform(normalizarCodigoReclamo)
    .refine((c) => CODIGO_RECLAMO_RE.test(c), "debe tener el formato HT-<número>, por ejemplo HT-12345"),
  pedido_recorte: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().toUpperCase().max(60).nullish()),
  modulos: z.array(ReclamoModuloSchema).min(1, "cargá al menos un módulo").max(500),
  observaciones: textoOpcional(1000),
})
  // Número TeoWin y filas a mano son excluyentes (diseño.md §23.26): con número, todas las filas vienen de TeoWin (tienen escena); sin número, ninguna.
  .refine((r) => r.modulos.every((m) => (m.id_escena != null) === !!r.pedido_recorte), {
    message: "con número TeoWin, los módulos tienen que venir de TeoWin; sin número, se cargan a mano",
    path: ["modulos"],
  });
export type ReclamoInput = z.infer<typeof ReclamoSchema>;

export const totalModulos = (m: { cantidad: number }[]) => m.reduce((t, x) => t + x.cantidad, 0);

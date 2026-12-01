import { z } from "zod";
import { parsearBody } from "../../utils/parsearBody";
import { DIAS_TOKEN_MAX } from "../mcp/token-formato";

// Entradas de la gestión de tokens de API del MCP (diseño.md §22).
const dias = z
  .number({ invalid_type_error: "debe ser un número" })
  .int("debe ser un número entero")
  .min(1, "mínimo 1 día")
  .max(DIAS_TOKEN_MAX, `máximo ${DIAS_TOKEN_MAX} días`);

const TokenCrearSchema = z.object({
  usuario_id: z.string({ required_error: "es obligatorio" }).uuid("debe ser un UUID válido"),
  nombre: z.string({ required_error: "es obligatorio" }).trim().min(1, "es obligatorio").max(60, "máximo 60 caracteres"),
  dias: dias.optional(),
});

const TokenRegenerarSchema = z.object({ dias: dias.optional() });

const TokenExtenderSchema = z.object({
  vence_en: z
    .string({ required_error: "es obligatorio" })
    .datetime({ offset: true, message: "debe ser una fecha ISO (por ejemplo 2027-01-31T12:00:00Z)" }),
});

export type TokenCrearInput = z.infer<typeof TokenCrearSchema>;
export const parsearTokenCrear = (body: unknown) => parsearBody(TokenCrearSchema, body);
export const parsearTokenRegenerar = (body: unknown) => parsearBody(TokenRegenerarSchema, body ?? {});
export const parsearTokenExtender = (body: unknown) => parsearBody(TokenExtenderSchema, body);

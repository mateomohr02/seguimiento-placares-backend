import { createHash, randomBytes } from "node:crypto";

// Formato, hash y estado de los tokens de API del MCP (diseño.md §22). Sin acceso a la base: se prueba solo.
// Un token es `nst_` + 32 bytes al azar en base64url (43 caracteres). En la base se guarda solo el sha256 (hex) y los
// primeros 12 caracteres (`prefijo`) para mostrarlo; el secreto se ve una sola vez.

export const PREFIJO_TOKEN = "nst_";
export const LARGO_PREFIJO_VISIBLE = 12;
const TOKEN_REGEX = /^nst_[A-Za-z0-9_-]{43}$/;

export const DIAS_TOKEN_POR_DEFECTO = 60;
export const DIAS_TOKEN_MAX = 365;
/** Un token no puede vencer antes de dentro de 1 hora (extender/acortar). */
export const MINIMO_VIDA_TOKEN_MS = 60 * 60_000;

export type EstadoToken = "ACTIVO" | "VENCIDO" | "REVOCADO";

export interface TokenGenerado {
  secreto: string;
  prefijo: string;
  hash: string;
}

export const hashearToken = (secreto: string): string => createHash("sha256").update(secreto).digest("hex");

export function generarToken(): TokenGenerado {
  const secreto = PREFIJO_TOKEN + randomBytes(32).toString("base64url");
  return { secreto, prefijo: secreto.slice(0, LARGO_PREFIJO_VISIBLE), hash: hashearToken(secreto) };
}

export const tieneFormatoDeToken = (valor: string): boolean => TOKEN_REGEX.test(valor);

/** Saca el token de un encabezado `Authorization: Bearer nst_...`. null si falta o no tiene el formato. */
export function leerTokenDeEncabezado(authorization: string | undefined): string | null {
  const h = authorization ?? "";
  if (!h.startsWith("Bearer ")) return null;
  const t = h.slice(7).trim();
  return tieneFormatoDeToken(t) ? t : null;
}

/** REVOCADO manda sobre VENCIDO. */
export function estadoDeToken(t: { vence_en: Date; revocado_en: Date | null }, ahora: Date = new Date()): EstadoToken {
  if (t.revocado_en) return "REVOCADO";
  return t.vence_en.getTime() <= ahora.getTime() ? "VENCIDO" : "ACTIVO";
}

export const sumarDias = (desde: Date, dias: number): Date => new Date(desde.getTime() + dias * 86_400_000);

/** Mensaje de error si la fecha de vencimiento está fuera de [ahora + 1 hora, ahora + 365 días]; null si es válida. */
export function validarVencimiento(vence: Date, ahora: Date = new Date()): string | null {
  if (Number.isNaN(vence.getTime())) return "La fecha de vencimiento no es válida.";
  if (vence.getTime() < ahora.getTime() + MINIMO_VIDA_TOKEN_MS) return "El vencimiento debe ser al menos dentro de 1 hora.";
  if (vence.getTime() > sumarDias(ahora, DIAS_TOKEN_MAX).getTime()) return `El vencimiento no puede pasar de ${DIAS_TOKEN_MAX} días.`;
  return null;
}

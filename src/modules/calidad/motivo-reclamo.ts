import { z } from "zod";

// Motivos de reclamo por módulo (diseño.md §23.29): lista fija con alta libre.

/** Sin acentos, en minúsculas y con espacios simples: «Pieza dañada» y «pieza  danada» son el mismo motivo. */
export const normalizarNombreMotivo = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Por nombre en español, con «Otro» siempre al final. */
export const ordenarMotivos = <T extends { nombre: string }>(motivos: T[]): T[] => {
  const esOtro = (m: T) => normalizarNombreMotivo(m.nombre) === "otro";
  return [...motivos].sort((a, b) => Number(esOtro(a)) - Number(esOtro(b)) || a.nombre.localeCompare(b.nombre, "es"));
};

const nombre = z
  .string({ required_error: "es obligatorio" })
  .trim()
  .min(3, "debe tener entre 3 y 60 caracteres")
  .max(60, "debe tener entre 3 y 60 caracteres");

export const MotivoAltaSchema = z.object({ nombre });
export const MotivoEdicionSchema = z.object({ nombre: nombre.optional(), activo: z.boolean().optional() }).refine((b) => b.nombre !== undefined || b.activo !== undefined, "indicá el nombre o si está activo");

/** Motivos que puede elegir un reclamo: los activos, más los que ese reclamo ya tenía. Devuelve los ids que no sirven. */
export const motivosInvalidos = (pedidos: string[], existentes: Map<string, { activo: boolean }>, yaTenia: ReadonlySet<string> = new Set()) =>
  [...new Set(pedidos)].filter((id) => {
    const m = existentes.get(id);
    return !m || (!m.activo && !yaTenia.has(id));
  });

import { z } from "zod";

export const CreateOrdenSchema = z.object({
  codigoOrdenFabricacion: z.coerce
    .number()
    .int()
    .positive("El número de orden debe ser un entero positivo."),
});

export type CreateOrdenSchemaType = z.infer<typeof CreateOrdenSchema>;

// Resolución de un módulo cuyo termolaminado difiere entre despiece y partida. DESPIECE y PARTIDA usan el
// valor que calcula el servidor (ignoran `cantidad`); MANUAL exige `cantidad` entera >= 0.
export const ResolucionTermoSchema = z
  .object({
    pedido: z.string().trim().min(1),
    modulo_id: z.coerce.number().int(),
    origen: z.enum(["DESPIECE", "PARTIDA", "MANUAL"]),
    cantidad: z.number().nullish(),
  })
  .refine((r) => r.origen !== "MANUAL" || (typeof r.cantidad === "number" && Number.isInteger(r.cantidad) && r.cantidad >= 0), {
    message: "La cantidad manual debe ser un entero mayor o igual a 0.",
    path: ["cantidad"],
  });

// Cajones (diseño.md §24.4): igual que el termolaminado, pero opcional (sin resolver vale el despiece).
export const ResolucionCajonesSchema = z
  .object({
    pedido: z.string().trim().min(1),
    modulo_id: z.coerce.number().int(),
    origen: z.enum(["DESPIECE", "PARTIDA", "MANUAL"]),
    cantidad: z.number().nullish(),
  })
  .refine((r) => r.origen !== "MANUAL" || (typeof r.cantidad === "number" && Number.isInteger(r.cantidad) && r.cantidad >= 0), {
    message: "La cantidad manual debe ser un entero mayor o igual a 0.",
    path: ["cantidad"],
  });

export const CargarOrdenSchema = CreateOrdenSchema.extend({
  resoluciones: z.array(ResolucionTermoSchema).max(5000).default([]),
  resoluciones_cajones: z.array(ResolucionCajonesSchema).max(5000).default([]),
});

export type CargarOrdenSchemaType = z.infer<typeof CargarOrdenSchema>;

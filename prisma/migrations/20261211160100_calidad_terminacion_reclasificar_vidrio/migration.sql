-- Calidad: reclasifica los controles con el acabado viejo VIDRIO (diseño.md §23.25). Va aparte porque un valor nuevo
-- de enum no se puede usar en la misma transacción que lo agrega. En cocina, todo VIDRIO era «vidrio marco de aluminio»;
-- en placares, puertas de vidrio sobre melamina (NEO EXPRESSION VIEW).
UPDATE "calidad_control" SET "terminacion" = 'ALUMINIO_VIDRIO' WHERE "terminacion" = 'VIDRIO' AND "catalogo" IS DISTINCT FROM 'PLACARES';
UPDATE "calidad_control" SET "terminacion" = 'MELAMINA_VIDRIO' WHERE "terminacion" = 'VIDRIO' AND "catalogo" = 'PLACARES';

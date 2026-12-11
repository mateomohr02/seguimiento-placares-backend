-- Revierte 20261211160000 (correr antes el down.sql de 20261211160100). Postgres no quita valores de un enum:
-- los acabados nuevos vuelven a los viejos y se recrea el tipo. Después, borrar su fila de _prisma_migrations.
UPDATE "calidad_control" SET "terminacion" = 'VIDRIO' WHERE "terminacion" IN ('MELAMINA_VIDRIO', 'PVC_VIDRIO', 'ALUMINIO_VIDRIO');
UPDATE "calidad_control" SET "terminacion" = 'MELAMINA' WHERE "terminacion" = 'ALUMINIO';
ALTER TYPE "CalidadTerminacion" RENAME TO "CalidadTerminacion_old";
CREATE TYPE "CalidadTerminacion" AS ENUM ('MELAMINA', 'VIDRIO', 'PVC');
ALTER TABLE "calidad_control" ALTER COLUMN "terminacion" TYPE "CalidadTerminacion" USING ("terminacion"::text::"CalidadTerminacion");
DROP TYPE "CalidadTerminacion_old";

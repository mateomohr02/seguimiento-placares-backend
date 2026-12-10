-- Revierte 20261209150000_calidad_reclamos. Después, borrar su fila de _prisma_migrations.
ALTER TABLE "estacion_trabajo" DROP COLUMN "reclamos";

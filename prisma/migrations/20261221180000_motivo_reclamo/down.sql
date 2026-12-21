-- Revierte 20261221180000_motivo_reclamo. Después, borrar su fila de _prisma_migrations.
-- Se pierden los motivos cargados en los módulos de los reclamos (el texto de las observaciones no se toca).
ALTER TABLE "calidad_reclamo_modulo" DROP COLUMN "motivo_id"; -- borra también su FK y su índice
DROP TABLE "calidad_motivo_reclamo";

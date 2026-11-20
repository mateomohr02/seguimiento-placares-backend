-- Revierte 20261120150000_planilla_tipo_registro. Después, borrar su fila de _prisma_migrations.
DROP INDEX "planilla_fila_tipo_pedido_codigo_idx";
ALTER TABLE "planilla_fila" DROP COLUMN "tipo";
DROP TYPE "tipo_registro";

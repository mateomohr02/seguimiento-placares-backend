-- Revierte 20261209120000_calidad_fin_de_linea. Después, borrar su fila de _prisma_migrations.
DELETE FROM "rol_permiso" WHERE "permiso_clave" IN ('calidad.controlar', 'calidad.indicadores');
DELETE FROM "permiso" WHERE "clave" IN ('calidad.controlar', 'calidad.indicadores');
DROP TABLE "calidad_reclamo";
DROP TABLE "calidad_pedido_terminado";
DROP TABLE "calidad_control";
DROP TABLE "calidad_parte_operario";
DROP TABLE "calidad_parte";
ALTER TABLE "estacion_trabajo" DROP COLUMN "calidad";
DROP TYPE "CalidadOrigen";
DROP TYPE "CalidadTerminacion";

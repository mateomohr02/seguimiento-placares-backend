-- Revierte 20261215120000_armado. Después, borrar su fila de _prisma_migrations.
DELETE FROM "rol_permiso" WHERE "permiso_clave" = 'armado.controlar';
DELETE FROM "permiso" WHERE "clave" = 'armado.controlar';
DROP TABLE "armado_registro_modulo";
DROP TABLE "armado_registro_pieza";
DROP TABLE "armado_registro";
DROP TABLE "armado_parte_operario";
DROP TABLE "armado_parte";
ALTER TABLE "modulo"
  DROP COLUMN "cajones_despiece",
  DROP COLUMN "cajones_partida",
  DROP COLUMN "cajones_cantidad",
  DROP COLUMN "cajones_origen",
  DROP COLUMN "cajones_resuelto_por",
  DROP COLUMN "cajones_resuelto_en";
ALTER TABLE "estacion_trabajo" DROP COLUMN "armado";
DROP TYPE "TipoArmado";
DROP TYPE "ArmadoTipoRegistro";

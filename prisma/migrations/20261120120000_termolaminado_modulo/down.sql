-- Revierte 20261120120000_termolaminado_modulo. Después, borrar su fila de _prisma_migrations.
ALTER TABLE "modulo"
  DROP COLUMN "termo_resuelto_en",
  DROP COLUMN "termo_resuelto_por",
  DROP COLUMN "termo_origen",
  DROP COLUMN "termo_cantidad",
  DROP COLUMN "termo_partida",
  DROP COLUMN "termo_despiece";
ALTER TABLE "despiece_tipo" DROP COLUMN "se_termolamina";

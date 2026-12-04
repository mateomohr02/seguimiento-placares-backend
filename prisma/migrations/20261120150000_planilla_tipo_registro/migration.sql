-- Tipo de registro de las planillas de Termolaminado. Aditiva: todos los registros existentes quedan como ANTERIOR
-- (DEFAULT) y no se modifica ningún otro dato.
CREATE TYPE "tipo_registro" AS ENUM ('ANTERIOR', 'PEDIDO', 'REPROCESO', 'RECLAMO', 'MUESTRAS', 'CANTOS');

ALTER TABLE "planilla_fila" ADD COLUMN "tipo" "tipo_registro" NOT NULL DEFAULT 'ANTERIOR';

CREATE INDEX "planilla_fila_tipo_pedido_codigo_idx" ON "planilla_fila"("tipo", "pedido_codigo");

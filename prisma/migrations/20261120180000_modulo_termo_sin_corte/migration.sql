-- Módulos con termolaminado en la partida y sin piezas de corte. Aditiva: tabla nueva, no toca datos existentes.
-- No son módulos del seguimiento de corte: solo guardan lo resuelto al cargar la orden (suma al total del pedido).
CREATE TABLE "modulo_termo_sin_corte" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pedido_id" UUID NOT NULL,
    "idEscena" INTEGER NOT NULL,
    "descripcion" TEXT NOT NULL,
    "termo_despiece" INTEGER NOT NULL DEFAULT 0,
    "termo_partida" INTEGER NOT NULL,
    "termo_cantidad" INTEGER NOT NULL,
    "termo_origen" TEXT NOT NULL,
    "termo_resuelto_por" TEXT NOT NULL,
    "termo_resuelto_en" TIMESTAMP(3) NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eliminado_en" TIMESTAMP(3),

    CONSTRAINT "modulo_termo_sin_corte_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "modulo_termo_sin_corte_pedido_id_idx" ON "modulo_termo_sin_corte"("pedido_id");

ALTER TABLE "modulo_termo_sin_corte" ADD CONSTRAINT "modulo_termo_sin_corte_pedido_id_fkey"
  FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

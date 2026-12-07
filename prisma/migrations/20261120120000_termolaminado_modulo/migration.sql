-- Termolaminado por módulo. Aditiva: columnas nuevas (nullable o con default); no modifica datos existentes.
-- Las órdenes ya cargadas quedan con termo_* en NULL (sin dato) y se_termolamina = false.

-- Marca por tipo de pieza: el tablero hijo es MDF (salvo patas curvas). La calcula la carga de la orden.
ALTER TABLE "despiece_tipo" ADD COLUMN "se_termolamina" BOOLEAN NOT NULL DEFAULT false;

-- Piezas termolaminadas del módulo según el despiece y según la partida, y el valor resuelto al cargar la orden.
-- termo_origen: COINCIDE (despiece = partida), DESPIECE, PARTIDA o MANUAL (lo elige quien carga la orden).
ALTER TABLE "modulo"
  ADD COLUMN "termo_despiece" INTEGER,
  ADD COLUMN "termo_partida" INTEGER,
  ADD COLUMN "termo_cantidad" INTEGER,
  ADD COLUMN "termo_origen" TEXT,
  ADD COLUMN "termo_resuelto_por" TEXT,
  ADD COLUMN "termo_resuelto_en" TIMESTAMP(3);

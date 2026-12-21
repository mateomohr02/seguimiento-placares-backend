-- Calidad: motivos de reclamo por módulo (diseño.md §23.29). Aditiva: tabla nueva y una columna opcional; no toca datos existentes.
-- Los nombre_normalizado de la lista inicial tienen que coincidir con normalizarNombreMotivo (motivo-reclamo.ts; lo comprueba un test).
CREATE TABLE "calidad_motivo_reclamo" (
    "id"                 UUID NOT NULL DEFAULT gen_random_uuid(),
    "nombre"             TEXT NOT NULL,
    "nombre_normalizado" TEXT NOT NULL,
    "activo"             BOOLEAN NOT NULL DEFAULT true,
    "creado_en"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creado_por"         UUID,
    CONSTRAINT "calidad_motivo_reclamo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "calidad_motivo_reclamo_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "calidad_motivo_reclamo_nombre_normalizado_key" ON "calidad_motivo_reclamo"("nombre_normalizado");

-- Lista inicial.
INSERT INTO "calidad_motivo_reclamo" ("nombre", "nombre_normalizado") VALUES
  ('Pieza dañada', 'pieza danada'),
  ('Medida incorrecta', 'medida incorrecta'),
  ('Pieza faltante', 'pieza faltante'),
  ('Herraje faltante o cambiado', 'herraje faltante o cambiado'),
  ('Error de armado', 'error de armado'),
  ('Color o acabado equivocado', 'color o acabado equivocado'),
  ('Daño en transporte', 'dano en transporte'),
  ('Otro', 'otro');

-- null = reclamo cargado antes de esta función («Sin motivo»).
ALTER TABLE "calidad_reclamo_modulo" ADD COLUMN "motivo_id" UUID;
ALTER TABLE "calidad_reclamo_modulo" ADD CONSTRAINT "calidad_reclamo_modulo_motivo_id_fkey" FOREIGN KEY ("motivo_id") REFERENCES "calidad_motivo_reclamo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "calidad_reclamo_modulo_motivo_id_idx" ON "calidad_reclamo_modulo"("motivo_id");

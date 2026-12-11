-- Calidad: detalle de módulos de cada reclamo (cantidad, tipo, acabado, modelo). Aditiva.
CREATE TABLE "calidad_reclamo_modulo" (
    "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
    "reclamo_id"  UUID NOT NULL,
    "cantidad"    INTEGER NOT NULL CHECK ("cantidad" > 0),
    "tipo"        TEXT NOT NULL,
    "acabado"     TEXT NOT NULL,
    "modelo"      TEXT,
    "id_escena"   INTEGER,
    "descripcion" TEXT,
    "capitulo"    TEXT,
    "orden"       INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "calidad_reclamo_modulo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "calidad_reclamo_modulo_reclamo_id_fkey" FOREIGN KEY ("reclamo_id") REFERENCES "calidad_reclamo"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "calidad_reclamo_modulo_reclamo_id_idx" ON "calidad_reclamo_modulo"("reclamo_id");

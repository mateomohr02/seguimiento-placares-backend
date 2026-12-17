-- Armado: parte diario por escaneo (diseño.md §24). Aditiva: no toca datos, el enum PlanillaEstacion ni las tablas de Calidad.
CREATE TYPE "ArmadoTipoRegistro" AS ENUM ('NORMAL', 'REPROCESO', 'RECLAMO', 'OTRO');
CREATE TYPE "TipoArmado" AS ENUM ('ALACENA', 'BAJO', 'COLUMNA', 'ESPECIAL', 'CAJONERA', 'CAJONERA_PLACARD', 'OTRO');

ALTER TABLE "estacion_trabajo" ADD COLUMN "armado" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "modulo"
  ADD COLUMN "cajones_despiece" INTEGER,
  ADD COLUMN "cajones_partida" INTEGER,
  ADD COLUMN "cajones_cantidad" INTEGER,
  ADD COLUMN "cajones_origen" TEXT,
  ADD COLUMN "cajones_resuelto_por" TEXT,
  ADD COLUMN "cajones_resuelto_en" TIMESTAMP(3);

CREATE TABLE "armado_parte" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estacion_trabajo_id" UUID NOT NULL,
    "fecha" DATE NOT NULL,
    "observaciones" TEXT,
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "armado_parte_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "armado_parte_estacion_trabajo_id_fecha_key" ON "armado_parte"("estacion_trabajo_id", "fecha");
CREATE INDEX "armado_parte_fecha_idx" ON "armado_parte"("fecha");

CREATE TABLE "armado_parte_operario" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "usuario_id" UUID,
    "nombre" TEXT NOT NULL,
    "bloqueado" BOOLEAN NOT NULL DEFAULT false,
    "orden" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "armado_parte_operario_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "armado_parte_operario_parte_id_usuario_id_key" ON "armado_parte_operario"("parte_id", "usuario_id");
CREATE INDEX "armado_parte_operario_usuario_id_idx" ON "armado_parte_operario"("usuario_id");

CREATE TABLE "armado_registro" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "tipo" "ArmadoTipoRegistro" NOT NULL,
    "pedido_codigo" TEXT,
    "id_escena" INTEGER,
    "pedido_id" UUID,
    "modulo_id" UUID,
    "en_app" BOOLEAN NOT NULL DEFAULT false,
    "origen" "CalidadOrigen",
    "cliente" TEXT,
    "descripcion" TEXT,
    "catalogo" "LineaProducto",
    "modelo" TEXT,
    "terminacion" TEXT,
    "tipo_armado" "TipoArmado",
    "subtipo" TEXT,
    "cajones" INTEGER,
    "codigo_reclamo" TEXT,
    "pedido_recorte" TEXT,
    "hora_inicio" TIMESTAMP(3),
    "hora_fin" TIMESTAMP(3),
    "observaciones" TEXT,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "creado_por" UUID NOT NULL,
    "cancelado_en" TIMESTAMP(3),
    "cancelado_por" UUID,
    "motivo_cancelacion" TEXT,
    CONSTRAINT "armado_registro_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "armado_registro_parte_id_idx" ON "armado_registro"("parte_id");
CREATE INDEX "armado_registro_pedido_codigo_idx" ON "armado_registro"("pedido_codigo");
CREATE INDEX "armado_registro_creado_en_idx" ON "armado_registro"("creado_en");
-- Un módulo (pedido + ID) tiene a lo sumo un armado Normal vigente (los reprocesos, reclamos y otros no cuentan).
CREATE UNIQUE INDEX "armado_registro_normal_vigente_key" ON "armado_registro"("pedido_codigo", "id_escena") WHERE "tipo" = 'NORMAL' AND "cancelado_en" IS NULL;

CREATE TABLE "armado_registro_pieza" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "registro_id" UUID NOT NULL,
    "despiece_tipo_id" UUID,
    "cantidad" INTEGER NOT NULL CHECK ("cantidad" > 0),
    "descripcion" TEXT,
    "articulo" TEXT NOT NULL,
    "medida1" DECIMAL(65,30) NOT NULL,
    "medida2" DECIMAL(65,30) NOT NULL,
    CONSTRAINT "armado_registro_pieza_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "armado_registro_pieza_registro_id_idx" ON "armado_registro_pieza"("registro_id");

CREATE TABLE "armado_registro_modulo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "registro_id" UUID NOT NULL,
    "cantidad" INTEGER NOT NULL CHECK ("cantidad" > 0),
    "tipo_armado" "TipoArmado" NOT NULL,
    "id_escena" INTEGER,
    "descripcion" TEXT,
    "cajones" INTEGER,
    "orden" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "armado_registro_modulo_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "armado_registro_modulo_registro_id_idx" ON "armado_registro_modulo"("registro_id");

ALTER TABLE "armado_parte" ADD CONSTRAINT "armado_parte_estacion_trabajo_id_fkey" FOREIGN KEY ("estacion_trabajo_id") REFERENCES "estacion_trabajo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "armado_parte" ADD CONSTRAINT "armado_parte_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "armado_parte_operario" ADD CONSTRAINT "armado_parte_operario_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "armado_parte"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "armado_parte_operario" ADD CONSTRAINT "armado_parte_operario_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "armado_registro" ADD CONSTRAINT "armado_registro_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "armado_parte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "armado_registro" ADD CONSTRAINT "armado_registro_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "armado_registro" ADD CONSTRAINT "armado_registro_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "modulo"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "armado_registro" ADD CONSTRAINT "armado_registro_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "armado_registro" ADD CONSTRAINT "armado_registro_cancelado_por_fkey" FOREIGN KEY ("cancelado_por") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "armado_registro_pieza" ADD CONSTRAINT "armado_registro_pieza_registro_id_fkey" FOREIGN KEY ("registro_id") REFERENCES "armado_registro"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "armado_registro_pieza" ADD CONSTRAINT "armado_registro_pieza_despiece_tipo_id_fkey" FOREIGN KEY ("despiece_tipo_id") REFERENCES "despiece_tipo"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "armado_registro_modulo" ADD CONSTRAINT "armado_registro_modulo_registro_id_fkey" FOREIGN KEY ("registro_id") REFERENCES "armado_registro"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permiso: cargar el parte de Armado (admin, tecnica, fabrica). Los indicadores usan calidad.indicadores.
INSERT INTO "permiso" ("clave", "descripcion") VALUES ('armado.controlar', 'Completar el parte diario de Armado');
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'armado.controlar' FROM "rol" r WHERE r."nombre" IN ('admin', 'tecnica', 'fabrica');

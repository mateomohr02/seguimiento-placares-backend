-- Calidad: Parte diario de Fin de línea (diseño.md §23). Aditiva: no toca datos ni el enum PlanillaEstacion.
CREATE TYPE "CalidadTerminacion" AS ENUM ('MELAMINA', 'VIDRIO', 'PVC');
CREATE TYPE "CalidadOrigen" AS ENUM ('QR', 'PIEZA', 'MANUAL');

ALTER TABLE "estacion_trabajo" ADD COLUMN "calidad" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "calidad_parte" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "estacion_trabajo_id" UUID NOT NULL,
    "fecha" DATE NOT NULL,
    "observaciones" TEXT,
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "calidad_parte_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "calidad_parte_estacion_trabajo_id_fecha_key" ON "calidad_parte"("estacion_trabajo_id", "fecha");
CREATE INDEX "calidad_parte_fecha_idx" ON "calidad_parte"("fecha");

CREATE TABLE "calidad_parte_operario" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "usuario_id" UUID,
    "nombre" TEXT NOT NULL,
    "bloqueado" BOOLEAN NOT NULL DEFAULT false,
    "orden" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "calidad_parte_operario_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "calidad_parte_operario_parte_id_usuario_id_key" ON "calidad_parte_operario"("parte_id", "usuario_id");
CREATE INDEX "calidad_parte_operario_usuario_id_idx" ON "calidad_parte_operario"("usuario_id");

CREATE TABLE "calidad_control" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "pedido_codigo" TEXT NOT NULL,
    "id_escena" INTEGER NOT NULL,
    "pedido_id" UUID,
    "modulo_id" UUID,
    "en_app" BOOLEAN NOT NULL,
    "es_accesorio" BOOLEAN NOT NULL DEFAULT false,
    "origen" "CalidadOrigen" NOT NULL,
    "cliente" TEXT,
    "descripcion" TEXT NOT NULL,
    "catalogo" "LineaProducto",
    "modelo" TEXT,
    "terminacion" "CalidadTerminacion",
    "tipo" TEXT,
    "controlado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "controlado_por" UUID NOT NULL,
    "cancelado_en" TIMESTAMP(3),
    "cancelado_por" UUID,
    "motivo_cancelacion" TEXT,
    CONSTRAINT "calidad_control_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "calidad_control_parte_id_idx" ON "calidad_control"("parte_id");
CREATE INDEX "calidad_control_controlado_en_idx" ON "calidad_control"("controlado_en");
CREATE INDEX "calidad_control_pedido_codigo_idx" ON "calidad_control"("pedido_codigo");
-- Un módulo (pedido + ID) tiene a lo sumo un control vigente.
CREATE UNIQUE INDEX "calidad_control_vigente_key" ON "calidad_control"("pedido_codigo", "id_escena") WHERE "cancelado_en" IS NULL;

CREATE TABLE "calidad_pedido_terminado" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "pedido_codigo" TEXT NOT NULL,
    "pedido_id" UUID,
    "cliente" TEXT,
    "confirmado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmado_por" UUID NOT NULL,
    "anulado_en" TIMESTAMP(3),
    "anulado_por" UUID,
    CONSTRAINT "calidad_pedido_terminado_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "calidad_pedido_terminado_parte_id_idx" ON "calidad_pedido_terminado"("parte_id");
CREATE INDEX "calidad_pedido_terminado_pedido_codigo_idx" ON "calidad_pedido_terminado"("pedido_codigo");
CREATE UNIQUE INDEX "calidad_pedido_terminado_vigente_key" ON "calidad_pedido_terminado"("pedido_codigo") WHERE "anulado_en" IS NULL;

CREATE TABLE "calidad_reclamo" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parte_id" UUID NOT NULL,
    "codigo" TEXT NOT NULL,
    "pedido_original" TEXT,
    "modulos" INTEGER NOT NULL,
    "observaciones" TEXT,
    "creado_por" UUID NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eliminado_en" TIMESTAMP(3),
    CONSTRAINT "calidad_reclamo_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "calidad_reclamo_parte_id_idx" ON "calidad_reclamo"("parte_id");

ALTER TABLE "calidad_parte" ADD CONSTRAINT "calidad_parte_estacion_trabajo_id_fkey" FOREIGN KEY ("estacion_trabajo_id") REFERENCES "estacion_trabajo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_parte" ADD CONSTRAINT "calidad_parte_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_parte_operario" ADD CONSTRAINT "calidad_parte_operario_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "calidad_parte"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "calidad_parte_operario" ADD CONSTRAINT "calidad_parte_operario_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_control" ADD CONSTRAINT "calidad_control_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "calidad_parte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_control" ADD CONSTRAINT "calidad_control_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_control" ADD CONSTRAINT "calidad_control_modulo_id_fkey" FOREIGN KEY ("modulo_id") REFERENCES "modulo"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_control" ADD CONSTRAINT "calidad_control_controlado_por_fkey" FOREIGN KEY ("controlado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_control" ADD CONSTRAINT "calidad_control_cancelado_por_fkey" FOREIGN KEY ("cancelado_por") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_pedido_terminado" ADD CONSTRAINT "calidad_pedido_terminado_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "calidad_parte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_pedido_terminado" ADD CONSTRAINT "calidad_pedido_terminado_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_pedido_terminado" ADD CONSTRAINT "calidad_pedido_terminado_confirmado_por_fkey" FOREIGN KEY ("confirmado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_pedido_terminado" ADD CONSTRAINT "calidad_pedido_terminado_anulado_por_fkey" FOREIGN KEY ("anulado_por") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "calidad_reclamo" ADD CONSTRAINT "calidad_reclamo_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "calidad_parte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calidad_reclamo" ADD CONSTRAINT "calidad_reclamo_creado_por_fkey" FOREIGN KEY ("creado_por") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Permisos: controlar (admin, tecnica, fabrica) e indicadores (admin, tecnica, gerencia).
INSERT INTO "permiso" ("clave", "descripcion") VALUES
  ('calidad.controlar', 'Completar el parte diario de Fin de línea de Calidad'),
  ('calidad.indicadores', 'Ver los indicadores de Calidad');
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'calidad.controlar' FROM "rol" r WHERE r."nombre" IN ('admin', 'tecnica', 'fabrica');
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'calidad.indicadores' FROM "rol" r WHERE r."nombre" IN ('admin', 'tecnica', 'gerencia');

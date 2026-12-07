-- MCP de Seguimiento Productivo (diseño.md §22). Aditiva: tokens de API, registro de llamadas y permisos nuevos.

CREATE TABLE "token_api" (
  "id"            UUID         NOT NULL DEFAULT gen_random_uuid(),
  "usuario_id"    UUID         NOT NULL,
  "nombre"        TEXT         NOT NULL,
  "prefijo"       TEXT         NOT NULL,
  "hash"          TEXT         NOT NULL,
  "creado_por"    UUID         NOT NULL,
  "creado_en"     TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  "vence_en"      TIMESTAMPTZ(3) NOT NULL,
  "ultimo_uso_en" TIMESTAMPTZ(3),
  "revocado_en"   TIMESTAMPTZ(3),
  "revocado_por"  UUID,
  "eliminado_en"  TIMESTAMPTZ(3),
  CONSTRAINT "token_api_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "token_api_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "token_api_hash_key" ON "token_api"("hash");
CREATE INDEX "token_api_usuario_id_idx" ON "token_api"("usuario_id");

CREATE TABLE "mcp_registro" (
  "id"          UUID         NOT NULL DEFAULT gen_random_uuid(),
  "token_id"    UUID         NOT NULL,
  "usuario_id"  UUID         NOT NULL,
  "herramienta" TEXT         NOT NULL,
  "argumentos"  JSONB,
  "ok"          BOOLEAN      NOT NULL,
  "error"       TEXT,
  "duracion_ms" INTEGER      NOT NULL,
  "creado_en"   TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT "mcp_registro_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "mcp_registro_creado_en_idx" ON "mcp_registro"("creado_en");

INSERT INTO "permiso" ("clave", "descripcion") VALUES
  ('mcp.usar', 'Usar el MCP (consultas por token de API desde Claude)'),
  ('mcp.cargar', 'Cargar datos por el MCP (órdenes, documentos, planos, escenas 3D y hojas de corte)'),
  ('tokens.gestionar', 'Gestionar los tokens de API del MCP');

INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'mcp.usar' FROM "rol" r WHERE r."nombre" IN ('admin', 'tecnica', 'gerencia');
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'mcp.cargar' FROM "rol" r WHERE r."nombre" = 'admin';
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'tokens.gestionar' FROM "rol" r WHERE r."nombre" = 'admin';

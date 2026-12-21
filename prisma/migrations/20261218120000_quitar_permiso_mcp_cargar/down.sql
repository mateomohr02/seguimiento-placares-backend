-- Revierte 20261218120000_quitar_permiso_mcp_cargar. Después, borrar su fila de _prisma_migrations.
INSERT INTO "permiso" ("clave", "descripcion") VALUES
  ('mcp.cargar', 'Cargar datos por el MCP (órdenes, documentos, planos, escenas 3D y hojas de corte)');
INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", 'mcp.cargar' FROM "rol" r WHERE r."nombre" = 'admin';

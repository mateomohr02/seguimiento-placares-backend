-- Revierte 20261127120000_mcp_tokens. Después, borrar su fila de _prisma_migrations.
DELETE FROM "rol_permiso" WHERE "permiso_clave" IN ('mcp.usar', 'mcp.cargar', 'tokens.gestionar');
DELETE FROM "permiso" WHERE "clave" IN ('mcp.usar', 'mcp.cargar', 'tokens.gestionar');
DROP TABLE "mcp_registro";
DROP TABLE "token_api";

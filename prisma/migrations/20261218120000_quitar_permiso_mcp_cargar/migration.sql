-- El MCP pasa a ser solo de lectura: se elimina el permiso `mcp.cargar` y su asignación.
DELETE FROM "rol_permiso" WHERE "permiso_clave" = 'mcp.cargar';
DELETE FROM "permiso" WHERE "clave" = 'mcp.cargar';

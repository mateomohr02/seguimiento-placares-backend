-- Revierte 20261221120000_rol_encargado. Después, borrar su fila de _prisma_migrations.
-- Si hay usuarios con el rol «encargado», el DELETE falla (FK usuario.rol_id, ON DELETE RESTRICT) y no se borra nada: a
-- propósito, no se reasigna ni se borra ningún usuario en silencio. Primero pasarlos a otro rol.
DELETE FROM "rol" WHERE "nombre" = 'encargado'; -- sus filas de rol_permiso se borran en cascada

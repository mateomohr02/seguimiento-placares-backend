-- Rol «encargado»: persona a cargo de una estación de trabajo o sector. Carga partes y planillas de SUS estaciones (como
-- fábrica) y ve los indicadores de toda la fábrica. Mismos permisos que fábrica más los dos de indicadores; no crea permisos.
INSERT INTO "rol" ("nombre", "descripcion") VALUES
  ('encargado', 'Encargado de estación o sector: carga partes y planillas de sus estaciones y ve los indicadores');

INSERT INTO "rol_permiso" ("rol_id", "permiso_clave")
SELECT r."id", p."clave" FROM "rol" r JOIN "permiso" p ON p."clave" IN (
  'produccion.ver','piezas.marcar','documentacion.ver','documentacion.anotar',
  'planillas.ver','planillas.completar','calidad.controlar','armado.controlar',
  'planillas.indicadores','calidad.indicadores')
WHERE r."nombre" = 'encargado';

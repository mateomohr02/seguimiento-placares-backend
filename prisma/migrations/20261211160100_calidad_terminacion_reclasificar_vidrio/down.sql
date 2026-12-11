-- Revierte 20261211160100: vuelve a VIDRIO lo reclasificado (también los controles nuevos con vidrio, que antes eran VIDRIO).
UPDATE "calidad_control" SET "terminacion" = 'VIDRIO' WHERE "terminacion" IN ('MELAMINA_VIDRIO', 'PVC_VIDRIO', 'ALUMINIO_VIDRIO');

-- Calidad: acabados con vidrio y marco de aluminio (diseño.md §23.25). Aditiva: solo agrega valores al enum.
ALTER TYPE "CalidadTerminacion" ADD VALUE IF NOT EXISTS 'MELAMINA_VIDRIO';
ALTER TYPE "CalidadTerminacion" ADD VALUE IF NOT EXISTS 'PVC_VIDRIO';
ALTER TYPE "CalidadTerminacion" ADD VALUE IF NOT EXISTS 'ALUMINIO';
ALTER TYPE "CalidadTerminacion" ADD VALUE IF NOT EXISTS 'ALUMINIO_VIDRIO';

-- Calidad: planilla «Reclamos» asignable a una estación de trabajo (diseño.md §23.11). Aditiva.
ALTER TABLE "estacion_trabajo" ADD COLUMN "reclamos" BOOLEAN NOT NULL DEFAULT false;

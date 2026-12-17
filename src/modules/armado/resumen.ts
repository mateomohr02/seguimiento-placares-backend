// Totales del parte de Armado (diseño.md §24.8). Puro: solo cuentan los registros vigentes (no cancelados).

interface RegistroResumible {
  tipo: "NORMAL" | "REPROCESO" | "RECLAMO" | "OTRO";
  tipo_armado: string | null;
  cajones: number | null;
  hora_inicio: Date | string | null;
  hora_fin: Date | string | null;
  cancelado_en: Date | string | null;
  piezas: { cantidad: number }[];
  modulos: { cantidad: number }[];
}

const ms = (d: Date | string) => new Date(d).getTime();

export function resumenDeRegistros(registros: RegistroResumible[], personas: number) {
  const v = registros.filter((r) => !r.cancelado_en);
  const normales = v.filter((r) => r.tipo === "NORMAL");
  const armados = normales.filter((r) => r.tipo_armado !== "OTRO");
  const suma = (l: { cantidad: number }[]) => l.reduce((t, x) => t + x.cantidad, 0);
  const reclamos = v.filter((r) => r.tipo === "RECLAMO");
  return {
    modulos: armados.length,
    cajones: armados.reduce((t, r) => t + (r.cajones ?? 0), 0),
    otros_modulos: normales.length - armados.length,
    reprocesos: v.filter((r) => r.tipo === "REPROCESO").length,
    piezas_reproceso: suma(v.filter((r) => r.tipo === "REPROCESO").flatMap((r) => r.piezas)),
    reclamos: reclamos.length,
    modulos_reclamo: suma(reclamos.flatMap((r) => r.modulos)),
    minutos_otros: v.filter((r) => r.tipo === "OTRO" && r.hora_inicio && r.hora_fin).reduce((t, r) => t + Math.max(0, Math.round((ms(r.hora_fin!) - ms(r.hora_inicio!)) / 60000)), 0),
    personas,
  };
}

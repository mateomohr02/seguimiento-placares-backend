// Avance de un pedido en Fin de línea (diseño.md §23.7). Lógica pura: los servicios arman los ítems.

export interface ItemAvance {
  es_accesorio: boolean;
  controlado: boolean;
  tipo: string | null;
  controlado_en: Date | null;
}

export function calcularAvance(items: ItemAvance[], enApp: boolean, terminado: boolean) {
  const modulos = items.filter((i) => !i.es_accesorio);
  const accesorios = items.filter((i) => i.es_accesorio);
  const cuenta = (l: ItemAvance[]) => ({ total: l.length, controlados: l.filter((i) => i.controlado).length });

  const porTipo = new Map<string | null, { tipo: string | null; total: number; controlados: number; ultimo: Date | null }>();
  for (const m of modulos) {
    const t = porTipo.get(m.tipo) ?? { tipo: m.tipo, total: 0, controlados: 0, ultimo: null };
    t.total++;
    if (m.controlado) {
      t.controlados++;
      if (m.controlado_en && (!t.ultimo || m.controlado_en > t.ultimo)) t.ultimo = m.controlado_en;
    }
    porTipo.set(m.tipo, t);
  }

  const mod = cuenta(modulos);
  return {
    modulos: mod,
    accesorios: cuenta(accesorios),
    por_tipo: [...porTipo.values()]
      .sort((a, b) => (a.tipo === null ? 1 : b.tipo === null ? -1 : a.tipo.localeCompare(b.tipo, "es")))
      .map((t) => ({ tipo: t.tipo, total: t.total, controlados: t.controlados, ultimo_control: t.ultimo ? t.ultimo.toISOString() : null })),
    // Se propone terminar cuando solo quedan accesorios pendientes (y hay al menos un módulo).
    proponer_terminar: enApp && !terminado && mod.total > 0 && mod.controlados === mod.total,
  };
}

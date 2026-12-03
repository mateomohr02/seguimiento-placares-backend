import { AppError } from "../../utils/AppError";
import type { Estacion, FilaInput } from "./schemas/planilla.schema";
import { codigoSegunTipo, errorDeCodigo, resolverTipo, type InfoPedido, type TipoRegistro } from "./tipo-registro";

// Validación pura de las filas de una planilla según su tipo de registro (sin acceso a la base).

export type FilaConTipo = FilaInput & { tipo: TipoRegistro };

// PVC: una fila es una tanda (mesas + pedidos). Lijado y Encolado: un pedido.
export const filaVacia = (estacion: Estacion, f: FilaInput) =>
  !f.hora_inicio && !f.hora_fin && !f.observaciones &&
  (estacion === "PVC"
    ? !f.colocacion_pvc && !f.perfilado && !f.colores && !f.mesa_tamano && f.mesa_cantidad === null && f.pedidos.length === 0
    : !f.pedido_codigo && f.cantidad_piezas === null && !f.colocacion_pvc && !f.perfilado && !f.colores);

/** Descarta en silencio los pedidos de tanda totalmente vacíos (sin código y sin piezas); en Lijado/Encolado no hay pedidos. */
export function limpiarFilas(estacion: Estacion, filas: FilaInput[]): FilaInput[] {
  return filas.map((f) => ({
    ...f,
    pedidos: estacion === "PVC" ? f.pedidos.filter((p) => p.pedido_codigo || (p.cantidad_piezas ?? 0) > 0) : [],
  }));
}

/**
 * Tipo efectivo de cada fila. `persistidos`: tipo de las filas ya guardadas de la planilla, por id. Una fila nueva tiene
 * que traer tipo; una existente sin tipo conserva el suyo (frontend viejo); ANTERIOR solo se conserva en las que ya lo eran.
 */
export function resolverTipos(filas: FilaInput[], persistidos: Map<string, TipoRegistro>): TipoRegistro[] {
  return filas.map((f, i) => {
    try {
      return resolverTipo(f.tipo, f.id ? persistidos.get(f.id) : undefined);
    } catch (e) {
      throw new AppError(`Fila ${i + 1}: ${(e as Error).message}.`, 400);
    }
  });
}

// Reglas al cerrar la planilla (BORRADOR acepta filas incompletas). `tipos[i]` es el tipo de la fila i.
export function validarGuardada(estacion: Estacion, filas: FilaInput[], tipos: TipoRegistro[]) {
  const pvc = estacion === "PVC";
  if (filas.length === 0) throw new AppError(pvc ? "La planilla no tiene registros: cargá al menos uno." : "La planilla no tiene filas: cargá al menos un pedido.", 400);
  filas.forEach((f, i) => {
    const n = `Fila ${i + 1}: `;
    const tipo = tipos[i];
    const muestras = tipo === "MUESTRAS";
    const cantos = tipo === "CANTOS";
    if (filaVacia(estacion, f)) throw new AppError(`${n}está vacía; completala o quitala.`, 400);
    if (!pvc && !f.pedido_codigo && !muestras) throw new AppError(`${n}falta el N° de pedido.`, 400);
    if (!f.hora_inicio) throw new AppError(`${n}falta la hora de inicio.`, 400);
    if (tipo !== "ANTERIOR" && !f.hora_fin) throw new AppError(`${n}falta la hora de fin.`, 400);
    if (!pvc) {
      if (!cantos && f.cantidad_piezas === null) throw new AppError(`${n}falta la cantidad de piezas.`, 400);
      return;
    }
    if (!cantos) {
      if (!f.mesa_tamano) throw new AppError(`${n}falta el tamaño de las mesas (chica o grande).`, 400);
      if (f.mesa_cantidad === null || f.mesa_cantidad < 1) throw new AppError(`${n}la cantidad de mesas tiene que ser al menos 1.`, 400);
    }
    if (f.pedidos.length === 0) throw new AppError(`${n}${muestras ? "cargá la cantidad de piezas de las muestras" : "cargá al menos un pedido con sus piezas"}.`, 400);
    const vistos = new Set<string>();
    f.pedidos.forEach((p, j) => {
      if (!muestras && !p.pedido_codigo) throw new AppError(`${n}al pedido ${j + 1} le falta el N° de pedido.`, 400);
      if (!cantos && (p.cantidad_piezas === null || p.cantidad_piezas < 1)) {
        throw new AppError(`${n}${muestras ? "las muestras tienen" : `el pedido ${p.pedido_codigo} tiene`} que llevar al menos 1 pieza.`, 400);
      }
      if (muestras) return;
      if (vistos.has(p.pedido_codigo)) {
        throw new AppError(`${n}el pedido ${p.pedido_codigo} está repetido en el registro; cargalo una sola vez con el total de piezas.`, 400);
      }
      vistos.add(p.pedido_codigo);
    });
  });
}

/** Códigos que hay que consultar a la base (pedidos vigentes y total) para validar estas filas. */
export function codigosAConsultar(estacion: Estacion, filas: FilaInput[]): string[] {
  return filas.flatMap((f) => {
    if (f.tipo && f.tipo !== "PEDIDO" && f.tipo !== "REPROCESO") return [];
    return estacion === "PVC" ? f.pedidos.map((p) => p.pedido_codigo) : [f.pedido_codigo];
  });
}

/**
 * Aplica las reglas de cada tipo a la fila: MUESTRAS fija el código «MUESTRA» (en PVC junta las líneas en una con la suma
 * de piezas); CANTOS no lleva cantidad de piezas (ni mesas en PVC); y verifica el código de PEDIDO, REPROCESO y RECLAMO.
 * `estricto` false (borrador): no se rechazan códigos a medio tipear. ANTERIOR queda como está, sin verificar.
 */
export function aplicarTipos(estacion: Estacion, filas: FilaInput[], tipos: TipoRegistro[], info: Map<string, InfoPedido>, estricto: boolean): FilaConTipo[] {
  const pvc = estacion === "PVC";
  return filas.map((f, i) => {
    const tipo = tipos[i];
    const verificar = (codigo: string, donde: string) => {
      const msg = errorDeCodigo(tipo, codigo, info.get(codigo), estricto);
      if (msg) throw new AppError(`Fila ${i + 1}${donde}${codigo ? ` (${codigo})` : ""}: ${msg}`, 400);
    };
    if (tipo === "MUESTRAS") {
      if (!pvc) return { ...f, tipo, pedido_codigo: codigoSegunTipo(tipo, f.pedido_codigo) };
      const total = f.pedidos.reduce((s, p) => s + (p.cantidad_piezas ?? 0), 0);
      const primera = f.pedidos[0];
      return { ...f, tipo, pedidos: primera ? [{ id: primera.id, pedido_codigo: codigoSegunTipo(tipo, ""), cantidad_piezas: total }] : [] };
    }
    if (tipo === "CANTOS") {
      return {
        ...f,
        tipo,
        cantidad_piezas: null,
        mesa_tamano: pvc ? null : f.mesa_tamano,
        mesa_cantidad: pvc ? null : f.mesa_cantidad,
        pedidos: f.pedidos.map((p) => ({ ...p, cantidad_piezas: null })),
      };
    }
    if (pvc) f.pedidos.forEach((p, j) => verificar(p.pedido_codigo, `, pedido ${j + 1}`));
    else verificar(f.pedido_codigo, "");
    return { ...f, tipo };
  });
}

/** Control de versión optimista del PUT: `undefined` = cliente viejo, sin control; `null` = el cliente cree que no existe. */
export function versionVigente(actual: Date | null, enviada: string | null | undefined): boolean {
  if (enviada === undefined) return true;
  if (enviada === null || actual === null) return enviada === null && actual === null;
  return new Date(enviada).getTime() === actual.getTime();
}

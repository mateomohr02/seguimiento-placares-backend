import { AppError } from "../../utils/AppError";

// Límites del MCP (diseño.md §22): 120 llamadas por minuto por token (en memoria), 30 s por herramienta y 200 KB de respuesta.

export const LLAMADAS_POR_MINUTO = 120;
export const VENTANA_MS = 60_000;
export const TIMEOUT_HERRAMIENTA_MS = 30_000;
export const MAX_RESPUESTA_BYTES = 200 * 1024;

export const MSG_RATE_LIMIT = "Demasiadas consultas, esperá un minuto.";
export const MSG_RESPUESTA_GRANDE = "La respuesta es muy grande: acotá el filtro o pedí otra página.";
export const MSG_TIMEOUT = "La consulta tardó más de 30 segundos y se canceló: acotá el filtro.";

/** Ventana deslizante por clave. `ahora` se inyecta para poder probarla. */
export class LimitadorVentana {
  private readonly marcas = new Map<string, number[]>();
  private ultimaLimpieza = 0;

  constructor(
    private readonly maximo = LLAMADAS_POR_MINUTO,
    private readonly ventanaMs = VENTANA_MS,
  ) {}

  /** true si la llamada entra (y la cuenta); false si la clave ya llegó al máximo en la ventana. */
  intentar(clave: string, ahora = Date.now()): boolean {
    this.limpiar(ahora);
    const desde = ahora - this.ventanaMs;
    const marcas = (this.marcas.get(clave) ?? []).filter((m) => m > desde);
    if (marcas.length >= this.maximo) {
      this.marcas.set(clave, marcas);
      return false;
    }
    marcas.push(ahora);
    this.marcas.set(clave, marcas);
    return true;
  }

  // Descarta las claves sin actividad reciente para que el mapa no crezca (como mucho una vez por ventana).
  private limpiar(ahora: number) {
    if (ahora - this.ultimaLimpieza < this.ventanaMs) return;
    this.ultimaLimpieza = ahora;
    const desde = ahora - this.ventanaMs;
    for (const [clave, marcas] of this.marcas) if (!marcas.some((m) => m > desde)) this.marcas.delete(clave);
  }
}

export const limitadorLlamadas = new LimitadorVentana();

/** Corta con AppError 504 si la promesa no termina a tiempo (la herramienta sigue por detrás: no hay cancelación). */
export function conTimeout<T>(promesa: Promise<T>, ms = TIMEOUT_HERRAMIENTA_MS, mensaje = MSG_TIMEOUT): Promise<T> {
  let timer: NodeJS.Timeout;
  const limite = new Promise<never>((_, rechazar) => {
    timer = setTimeout(() => rechazar(new AppError(mensaje, 504)), ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(timer));
}

/** Tira AppError 413 si el texto de la respuesta pasa de 200 KB. */
export function verificarTamanoRespuesta(texto: string, maximo = MAX_RESPUESTA_BYTES): string {
  if (Buffer.byteLength(texto, "utf8") > maximo) throw new AppError(MSG_RESPUESTA_GRANDE, 413);
  return texto;
}

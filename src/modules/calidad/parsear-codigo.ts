// Código que llega del lector USB (diseño.md §23.2): la etiqueta de despacho (QR) o la de una pieza (7 dígitos).
// QR: `NEO1` + pedido, id, cliente, población, descripción, L, H, P, bulto, totalBultos, separados por TAB
// (se acepta también `|`). Solo pedido e id son obligatorios; el resto, si falta, queda en null.

export type CodigoEscaneado =
  | { tipo: "QR"; pedido_codigo: string; id_escena: number; cliente: string | null; descripcion: string | null }
  | { tipo: "PIEZA"; idUnico: number }
  // Escrito a mano: `<pedido> <id>` o `<pedido>/<id>` (diseño.md §23.11 punto 2).
  | { tipo: "MANUAL"; pedido_codigo: string; id_escena: number };

const MANUAL_RE = /^([A-Za-z0-9][A-Za-z0-9_-]*)\s*[\s/]\s*(\d{1,9})$/;

const limpiar = (s: string | undefined) => {
  const t = (s ?? "").replace(/[\r\n]+/g, " ").trim();
  return t === "" ? null : t;
};

/** null si el código no se puede leer. */
export function parsearCodigo(crudo: string): CodigoEscaneado | null {
  const texto = (crudo ?? "").replace(/[\r\n]+/g, "").trim();
  if (/^\d{7}$/.test(texto)) return { tipo: "PIEZA", idUnico: Number(texto) };

  const sep = texto.includes("\t") ? "\t" : texto.includes("|") ? "|" : null;
  if (!sep) {
    const m = MANUAL_RE.exec(texto);
    return m ? { tipo: "MANUAL", pedido_codigo: m[1].toUpperCase(), id_escena: Number(m[2]) } : null;
  }
  const campos = texto.split(sep);
  if (campos[0].trim().toUpperCase() !== "NEO1") return null;
  const pedido = limpiar(campos[1]);
  const id = limpiar(campos[2]);
  if (!pedido || !id || !/^\d{1,9}$/.test(id)) return null;
  return { tipo: "QR", pedido_codigo: pedido.toUpperCase(), id_escena: Number(id), cliente: limpiar(campos[3]), descripcion: limpiar(campos[5]) };
}

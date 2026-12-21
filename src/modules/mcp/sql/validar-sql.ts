import { AppError } from "../../../utils/AppError";

// Defensa extra para consultar_sql. La protección real es el rol de Postgres `neostone_mcp` (solo SELECT por columna)
// y la transacción READ ONLY; esto solo corta temprano lo evidente y da mensajes claros al modelo.

const PROHIBIDAS =
  /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|RESET|LOCK|VACUUM|ANALYZE|REFRESH|NOTIFY|LISTEN|pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink)\b/i;

/**
 * Recorre el SQL quitando comentarios (`--`, `/* *\/`) y devuelve el texto limpio y una copia con los literales
 * ('...' y "...") vaciados, para buscar palabras y `;` sin falsos positivos dentro de textos.
 * shortcut: no entiende $$...$$ (se revisa como texto común), alcanza porque el rol es de solo lectura; mejorar si hace falta.
 */
function limpiar(sql: string): { limpio: string; sinLiterales: string } {
  let limpio = "";
  let sinLit = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const dos = sql.slice(i, i + 2);
    if (dos === "--") {
      while (i < sql.length && sql[i] !== "\n") i++;
      limpio += " ";
      sinLit += " ";
    } else if (dos === "/*") {
      const fin = sql.indexOf("*/", i + 2);
      i = fin === -1 ? sql.length : fin + 2;
      limpio += " ";
      sinLit += " ";
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) j += 2; // comilla duplicada = escapada
          else break;
        } else j++;
      }
      limpio += sql.slice(i, j + 1);
      sinLit += c + c;
      i = j + 1;
    } else {
      limpio += c;
      sinLit += c;
      i++;
    }
  }
  return { limpio, sinLiterales: sinLit };
}

/** Devuelve el SQL limpio (sin comentarios ni `;` final) o lanza AppError diciendo qué corregir. */
export function validarSql(sql: string): string {
  let { limpio, sinLiterales } = limpiar(sql);
  limpio = limpio.trim();
  sinLiterales = sinLiterales.trim();
  if (sinLiterales.endsWith(";")) {
    limpio = limpio.slice(0, -1).trim();
    sinLiterales = sinLiterales.slice(0, -1).trim();
  }
  if (!sinLiterales) throw new AppError("La consulta está vacía: escribí un SELECT.", 400);
  if (sinLiterales.includes(";")) throw new AppError("Mandá una sola consulta: quitá el ';' del medio.", 400);
  if (!/^(SELECT|WITH)\b/i.test(sinLiterales)) throw new AppError("Solo se permiten consultas que empiecen con SELECT o WITH.", 400);
  const m = PROHIBIDAS.exec(sinLiterales);
  if (m) throw new AppError(`La palabra «${m[1]}» no está permitida: esta base es de solo lectura. Reescribí la consulta sin ella.`, 400);
  return limpio;
}

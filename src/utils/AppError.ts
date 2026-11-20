export class AppError extends Error {
  statusCode: number;
  status: string;
  isOperational = true;
  /** Datos extra que el errorController devuelve en `data` (por ejemplo, la lista de módulos pendientes de resolver). */
  data?: unknown;

  constructor(message: string, statusCode: number, data?: unknown) {
    super(message);
    this.data = data;
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith("4") ? "fail" : "error";
  }
}

import type { z, ZodRawShape } from "zod";
import type { UsuarioAutenticado } from "../auth/auth.middleware";
import type { Permiso } from "../auth/permisos";

// Contrato de una herramienta del MCP (diseño.md §22). Cada herramienta declara sus permisos y el servidor MCP
// (mcp.server.ts) la registra solo si el usuario del token los tiene todos. Las herramientas reutilizan los servicios
// de los módulos de la app: nunca consultan TeoWin ni devuelven archivos (solo links a la app).

export interface ContextoMcp {
  /** Usuario dueño del token, con rol y permisos leídos de la base en esta misma llamada. */
  usuario: UsuarioAutenticado;
  /** Token con el que llegó la llamada (para el registro y los tickets de subida). */
  tokenId: string;
  /** URL pública de la app, sin barra final (APP_URL_PUBLICA). Para armar links a pantallas. */
  appUrl: string;
}

export interface ResultadoHerramienta {
  /** Resumen corto en español para el modelo (opcional). */
  texto?: string;
  /** Datos estructurados (se envían como JSON). */
  datos: unknown;
}

export interface HerramientaMcp<S extends ZodRawShape = ZodRawShape> {
  /** snake_case, en español. */
  nombre: string;
  titulo: string;
  /** Para el modelo: qué responde, qué filtros acepta y sus límites. En español. */
  descripcion: string;
  /** Permisos de la app requeridos (todos), además de `mcp.usar`. */
  permisos: Permiso[];
  /** true si modifica datos: requiere además `mcp.cargar`. */
  escribe: boolean;
  /** Forma de la entrada (z.object(entrada) la valida el SDK). */
  entrada: S;
  ejecutar(args: z.infer<z.ZodObject<S>>, ctx: ContextoMcp): Promise<ResultadoHerramienta>;
}

/** Ayuda para declarar una herramienta con inferencia de tipos de la entrada. */
export const definirHerramienta = <S extends ZodRawShape>(h: HerramientaMcp<S>): HerramientaMcp<S> => h;

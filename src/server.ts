import { env } from "./config/env";
import { prisma } from "./config/prisma";
import { app } from "./app";
import { sincronizarPermisosLectura } from "./modules/mcp/sql/permisos-lectura";

const alEscuchar = () => {
  console.log(`Backend escuchando en ${env.HOST ?? "todas las interfaces"}, puerto ${env.PORT}`);
};

if (env.HOST) app.listen(env.PORT, env.HOST, alEscuchar);
else app.listen(env.PORT, alEscuchar);

// Deja legibles para el rol del MCP las tablas/columnas nuevas de cada deploy. Nunca tira ni frena el arranque.
void sincronizarPermisosLectura(prisma);

# Backend — Seguimiento de placares

API que sincroniza información de piezas de placares desde **TeoWin** (el ERP de la fábrica, base SQL Server) hacia una base propia (PostgreSQL), y expone los endpoints que usa el [frontend](../frontend/README.md) para mostrar órdenes/pedidos/módulos/piezas y registrar el escaneo de piezas cortadas. Además guarda la **documentación digital** de órdenes y pedidos (hojas de corte, nota de pedido, remisión, listados, planos) con las **anotaciones** que se le hacen encima. El acceso es por **PIN de usuario** y cada **rol** tiene permisos distintos ([regla 9](#9-usuarios-roles-y-permisos)).

> Si nunca tocaste este proyecto, empezá por **"Cómo levantarlo"** más abajo. El resto del documento es referencia.

---

## Índice

1. [Qué hace esta app, en una imagen](#qué-hace-esta-app-en-una-imagen)
2. [Stack tecnológico](#stack-tecnológico)
3. [Estructura de carpetas](#estructura-de-carpetas)
4. [Variables de entorno](#variables-de-entorno)
5. [Cómo levantarlo](#cómo-levantarlo)
   - [MCP](#mcp)
   - [Flujo de ramas (git)](#flujo-de-ramas-git)
   - [Servidor de producción (SRVTEOWIN)](#servidor-de-producción-srvteowin)
6. [Modelo de datos](#modelo-de-datos)
7. [Reglas de negocio importantes](#reglas-de-negocio-importantes)
8. [Documentación de la API](#documentación-de-la-api)
9. [TeoWin: restricción de solo lectura](#teowin-restricción-de-solo-lectura)
10. [Problemas comunes](#problemas-comunes)

---

## Qué hace esta app, en una imagen

```
┌─────────────┐   solo lectura    ┌──────────────┐   escribe    ┌────────────┐
│   TeoWin     │ ───────────────► │  Este backend │ ───────────► │  PostgreSQL │
│ (SQL Server, │   (nunca se le   │  (Node/Express│   (única     │  ("Neostone"│
│  ERP fábrica)│   escribe nada)  │   /TypeScript)│   base propia│   en dev)   │
└─────────────┘                  └──────┬───────┘   que este    └────────────┘
                                         │           backend puede
                                         │ HTTP/JSON  modificar)
                                         ▼
                                  ┌──────────────┐
                                  │   Frontend    │
                                  │  (Next.js)    │
                                  └──────────────┘
```

- **TeoWin** ya tiene, para cada pedido, el listado de piezas de placar que hay que cortar (el "despiece"). Este backend **lee** esa información cuando alguien aprieta "Agregar orden" en el frontend, y la copia a la base propia.
- A partir de ahí, la app ya no vuelve a consultar TeoWin para esa orden — todo el seguimiento (qué se cortó, qué falta) vive en la base propia.
- El operario de la máquina Rover escanea un código de barras por pieza (Vista 5 del frontend); este backend recibe ese código, busca la pieza en la base propia y la marca como cortada.

Ver [`diseño.md`](../../diseño.md) en la raíz del proyecto para el diseño completo y el razonamiento detrás de cada decisión — este README es el resumen operativo.

---

## Stack tecnológico

| Pieza | Qué es | Por qué se eligió |
|---|---|---|
| **Node.js + Express** | Servidor HTTP / framework web | Simple, liviano, todo el equipo lo conoce |
| **TypeScript** | JavaScript con tipos | Evita errores tontos (nombres de campo mal escritos, etc.) |
| **Prisma** | ORM + herramienta de migraciones | Un solo lugar (`schema.prisma`) define la base, genera migraciones SQL versionadas y un cliente con autocompletado |
| **PostgreSQL** | Base de datos propia | Donde vive todo el estado que esta app controla |
| **mssql / tedious** | Driver para conectarse a SQL Server | Es como este backend lee TeoWin (solo lectura) |
| **Zod** | Validación de datos | Valida el `body` de cada request antes de procesarlo |
| **exceljs** · **multer** · **jszip** | Importador de planificación desde Excel | `exceljs` lee los valores del `.xlsx` (nunca evalúa fórmulas); `multer` (en memoria) recibe el archivo multipart; `jszip` quita las notas de las hojas antes de leerlas (ver la regla 14) |

---

## Estructura de carpetas

```
app/backend/
├── prisma/
│   ├── schema.prisma          # Definición de la base propia (única fuente de verdad del modelo de datos)
│   ├── migrations/            # Historial de cambios a la base, versionado
│   └── teowin-readonly-login.sql  # Script para crear el login de solo-lectura en TeoWin (ver más abajo)
├── src/
│   ├── server.ts               # Punto de entrada: arranca el servidor HTTP
│   ├── app.ts                  # Arma la app de Express: middlewares + rutas
│   ├── config/
│   │   ├── env.ts              # Lee y valida las variables de entorno (.env)
│   │   ├── prisma.ts           # Cliente de Prisma (conexión a la base propia)
│   │   └── teowin.ts           # Conexión a TeoWin + el guard de "solo SELECT"
│   ├── middlewares/
│   │   ├── validateBody.ts     # Valida el body de un request contra un schema de Zod
│   │   └── errorController.ts  # Traduce cualquier error a una respuesta HTTP consistente
│   ├── utils/                  # AppError, catchAsync, sendResponse, parseIdParam
│   └── modules/                # Un módulo por concepto de negocio
│       ├── ordenes/            # Listar, previsualizar y sincronizar (cargar) órdenes de fabricación; `preparar-orden.service.ts` lee TeoWin y calcula el termolaminado sin escribir (lo usan la previsualización y la carga)
│       ├── pedidos/            # Consultar pedidos (solo lectura: su estado se deriva de los módulos)
│       ├── modulos/            # Consultar módulos (muebles) (solo lectura: su estado se deriva de las piezas)
│       ├── piezas/             # Escanear, confirmar manualmente, listar piezas
│       ├── hojas-corte/        # PDF de hojas de corte por orden + sus anotaciones (schemas/anotacion.schema.ts es el contrato compartido)
│       ├── documentos-pedido/  # PDF de documentación por pedido (nota de pedido, remisión, escandallo, herrajes, accesorios) + anotaciones
│       ├── planos-pedido/      # Planos por pedido (imagen JPG/PNG/WEBP o PDF), módulo opcional + anotaciones
│       ├── escenas-pedido/     # Escenas 3D por pedido (.3d de TeoWin): solo lectura, sin anotaciones. parser/ interpreta el .3d a una geometría liviana (regla 10)
│       ├── texturas-3d/        # Texturas de los materiales de las escenas 3D, por catálogo (copiadas de la carpeta de TeoWin a la base)
│       ├── planillas/          # Planillas de producción de Termolaminado (Lijado, Encolado, PVC): borrador/guardada, versiones, fotos, operarios, tabla, indicadores y trazabilidad (regla 11)
│       ├── planificacion/      # Planificaciones semanales (catálogo TERMOLAMINADO por semana y CALIDAD por día, **independientes de las estaciones**): filas con cliente libre y N° TW que se asocia solo al pedido, reordenable, con buscador, importador de Excel y el marcado de estados de producción por fila (reglas 13 y 14)
│       │   └── importar/       # Importador desde Excel (regla 14): parser del .xlsx, esquema de la confirmación y servicio (previsualizar / confirmar)
│       ├── usuarios/           # Alta y edición de usuarios (personas) desde la app (regla 12)
│       ├── estaciones-trabajo/ # Estaciones de trabajo: planillas, estado productivo, planificación asignada y usuarios (regla 12)
│       ├── auth/                # Login por PIN, sesión (token firmado), middlewares autenticar / requierePermiso y claves de permiso
│       └── sync/                # Las queries de solo-lectura contra TeoWin + agrupar-despiece.ts (cuántas piezas físicas es cada fila) + termolaminado.ts (regla del tablero, conteo por partida y resolución por módulo: funciones puras, con pruebas)
├── scripts/
│   └── usuario-sql.ts          # Genera el INSERT para dar de alta un usuario (npm run usuario:sql)
└── .env / .env.example
```

Cada módulo de negocio (`ordenes`, `pedidos`, `modulos`, `piezas`) sigue siempre la misma forma interna:

```
<modulo>/
├── <modulo>.router.ts     # Define las URLs (rutas) de ese módulo
├── controllers/           # Reciben el request HTTP, llaman al service, arman la respuesta
├── services/               # La lógica de negocio real (acceso a la base, reglas)
├── schemas/                 # Validación de datos de entrada (Zod)
├── dtos/                     # La forma exacta de los datos que salen hacia el cliente
└── mappers/                  # Convierten un registro de la base a un DTO
```

Los módulos de documentación digital (`hojas-corte`, `documentos-pedido`, `planos-pedido`) siguen la misma idea pero más simples: `controllers/`, `services/` y a veces `schemas/`; arman el DTO dentro del service (`toDTO`) en vez de tener `mappers/` y `dtos/` separados, y **nunca** seleccionan el campo `contenido` salvo al servir el archivo.

Esto significa: un controller **nunca** habla directo con la base de datos, y el modelo de la base **nunca** sale tal cual hacia el cliente — siempre pasa por un DTO. Sirve para poder cambiar la base sin romper el contrato con el frontend.

---

## Variables de entorno

Copiá `.env.example` a `.env` y completá los valores. Nunca se sube `.env` al repositorio (contiene contraseñas).

| Variable | Para qué sirve | Ejemplo |
|---|---|---|
| `DATABASE_URL` | Conexión a la base propia (PostgreSQL) | `postgresql://postgres:2002@localhost:5432/Neostone?schema=public` |
| `PORT` | Puerto donde escucha este backend | `4000` |
| `HOST` | *(opcional)* Dirección donde escucha. En el servidor va `127.0.0.1`: solo lo llama el frontend de la misma máquina y así no queda expuesto a la red (el firewall de SRVTEOWIN está apagado). Sin valor escucha en todas las interfaces | `127.0.0.1` |
| `TEOWIN_DB_SERVER` | Servidor de SQL Server donde vive TeoWin | `SRVTEOWIN` |
| `TEOWIN_DB_INSTANCE` | *(opcional)* Nombre de instancia, si es una instancia con nombre (ej. `SRVTEOWIN\TEOWIN`) | `TEOWIN` |
| `TEOWIN_DB_PORT` | Puerto TCP, solo se usa si **no** hay `TEOWIN_DB_INSTANCE` | `1433` |
| `TEOWIN_DB_NAME` | Nombre de la base dentro de esa instancia | `TeoWin` |
| `TEOWIN_DB_USER` | Usuario de SQL Server | — |
| `TEOWIN_DB_PASSWORD` | Contraseña de ese usuario | — |
| `TEOWIN_3D_DIR` | *(opcional)* Carpeta de datos 3D de TeoWin (solo lectura) de donde se copian las texturas de las escenas 3D y se leen los objetos de la biblioteca (`<catálogo>\Catalogo\<familia>\<nombre>.3d`). Por defecto `T:/datos/3d/E_50`. Si el disco no está, las escenas se ven con colores lisos o con las texturas que ya se copiaron | `T:/datos/3d/E_50` |
| `TEOWIN_DB_ENCRYPT` | Si la conexión requiere cifrado (mirar la config de conexión en SSMS) | `true` |
| `TEOWIN_DB_TRUST_SERVER_CERTIFICATE` | Aceptar el certificado del servidor sin validarlo contra una CA pública | `true` |
| `SESSION_SECRET` | **Obligatoria.** Clave que firma las sesiones. Mínimo 16 caracteres, aleatoria. Si se cambia, solo se cierran las sesiones abiertas | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SESSION_HORAS` | Duración de la sesión en horas (por defecto `12`) | `12` |
| `APP_URL_PUBLICA` | *(opcional)* URL pública de la app, sin barra final. El MCP la usa para armar los links a las pantallas. Por defecto `https://192.168.3.143` | `https://192.168.3.143` |
| `MCP_DATABASE_URL` | *(opcional)* Conexión a la misma base con el usuario de solo lectura `neostone_mcp`. Habilita `consultar_sql` y `esquema_base` en el MCP; sin ella esas dos herramientas avisan que no están configuradas y el resto anda igual. Nunca poner acá el usuario de la app | `postgresql://neostone_mcp:<clave>@127.0.0.1:5432/Neostone?connection_limit=5` |

**Importante sobre el usuario de TeoWin**: tiene que tener permisos acotados a `SELECT` únicamente (nunca `db_datawriter`, nunca `sa`). Ver [TeoWin: restricción de solo lectura](#teowin-restricción-de-solo-lectura) más abajo — hay un script listo para crear ese usuario.

Si `TEOWIN_DB_SERVER`/`USER`/`PASSWORD`/`NAME` faltan, el servidor **igual arranca** (para poder trabajar en las vistas de la app sin depender de TeoWin), pero cualquier intento de sincronizar una orden devuelve un error explícito en vez de romper el servidor entero.

---

## Cómo levantarlo

Necesitás: Node.js instalado, PostgreSQL corriendo (en desarrollo, el que ya tenés en esta PC), y acceso de red a TeoWin.

```powershell
cd app\backend
npm install                 # solo la primera vez, o cuando cambien las dependencias
npx prisma migrate deploy   # aplica el esquema de base a tu Postgres (solo la primera vez, o si hay migraciones nuevas)
npm run dev                 # levanta el servidor en modo desarrollo (reinicia solo al guardar un archivo)
```

Vas a ver `Backend escuchando en puerto 4000`. Dejá esa terminal abierta mientras uses la app.

> **Antes de usar la app tenés que cargar al menos un usuario**: la migración de usuarios crea los roles y permisos pero **ningún usuario**, y sin sesión todo responde `401`. Ver [Alta de usuarios](#alta-de-usuarios).

> Las migraciones de la documentación digital (`hoja_corte`, `documento_pedido`, `plano_pedido` y sus anotaciones) y las de las escenas 3D (`escena_pedido`, `textura_3d`) solo **agregan** tablas. Para revertir una, ejecutá su `down.sql` (en `prisma/migrations/<nombre>/`) y borrá su fila de `_prisma_migrations`.

Otros comandos útiles:

| Comando | Qué hace |
|---|---|
| `npm test` | Corre las pruebas automáticas (`node --test` sobre `src/**/*.test.ts`). Son pruebas de lógica pura: **no necesitan base ni TeoWin**. Cubren la regla del tablero y el conteo de piezas por fila, el conteo por partida, la resolución por módulo, la previsualización, los tipos de registro de las planillas y el tope por pedido |
| `npm run build` | Compila TypeScript a JavaScript (para producción) |
| `npm start` | Corre la versión ya compilada (`npm run build` primero) |
| `npx prisma studio` | Abre una interfaz web para mirar/editar los datos de la base propia a mano |
| `npx prisma migrate dev --name algo` | Crea y aplica una migración nueva después de cambiar `schema.prisma` |
| `npm run escenas3d:reinterpretar` | Rehace las escenas 3D guardadas con la versión actual del intérprete, desde el `.3d` original de la base (`-- --todas`, `-- --nombre=26-02568`) |
| `npm run escenas3d:probar -- <carpeta>` | Corre el intérprete sobre una carpeta de `.3d` (copias, nunca la de TeoWin) e informa tiempo, piezas, tamaño del JSON y problemas; no usa la base |
| `npm run texturas3d:sincronizar` | Copia a la base todas las texturas de las carpetas de colores de TeoWin (catálogos 4, 3, 658 y decoración 641; ~60 MB; idempotente). Ver `diseño.md` §13.5 |
| `npm run termolaminado:sembrar` | Siembra la base de **prueba** con planillas de ejemplo de Termolaminado para ver indicadores y trazabilidad: últimos 10 días hábiles, estación propia «Demo Termolaminado» (reemplaza solo sus planillas), todos los tipos de registro y pedidos completos, en proceso y sin total (`diseño.md` §14.16). `-- --planificacion` siembra además la planificación de ejemplo. Se niega a correr si `DATABASE_URL` no apunta a `Neostone_test`; correrlo con `node ../../infra/dev/lanzador.mjs npm run termolaminado:sembrar` |
| `npm run termolaminado:completar` | Completa el total de termolaminado de los pedidos **ya cargados** que no lo tienen (cargados antes de la carga en dos pasos), sin recargar la orden: recalcula de TeoWin (solo `SELECT`) con la misma regla que la carga. Por defecto es vista previa; `-- --aplicar` escribe, `-- --orden=N` limita a una orden y los módulos con diferencia se resuelven con `-- --criterio=DESPIECE` (decisión del 2026-12-07) o con `-- --resoluciones=archivo.csv` (los que faltan quedan en `termolaminado-pendientes.csv`). Idempotente. Ver `diseño.md` §21.12 |
| `npm run usuario:sql -- "<nombre>" <rol> <pin>` | Imprime el `INSERT` para dar de alta un usuario (ver [Alta de usuarios](#alta-de-usuarios)) |

---

## Placares y Cocinas (rama `feature/extension-cocinas`)

El sync de TeoWin trae las piezas de corte de **placares (catálogo 4)** y **cocinas (catálogo 3)**: `siEscandallo = 1`, `idCatalogo IN (3, 4)` y que la fila tenga un **tablero hijo** (la «regla del tablero»: ver la [regla 1](#1-sincronizar-una-orden-es-una-copia-completa-una-sola-vez); ya no se usa el listado `A02`). Una orden puede ser mixta y se sincroniza una sola vez. `modulo.linea` (`LineaProducto`: `PLACARES`/`COCINAS`) se asigna con el catálogo de la fila raíz del módulo (`src/modules/sync/linea-producto.ts`); pedido y orden devuelven `lineas` derivado. `GET /ordenes?linea=PLACARES|COCINAS` filtra (una orden mixta sale en ambos). No se soportan los catálogos viejos 100242/100265. Cocinas no tiene escandallo: sus documentos son Nota de Pedido, Detalle de Remisión, `HERRAJES_COCINAS` y `ACCESORIOS_COCINAS` (el backend no valida el tipo contra la línea, solo la UI). Migración `20261022120000_linea_producto_modulo` (con `down.sql`): aplicada solo en `Neostone_test`. El intérprete 3D (`PARSER_VERSION`) pasó de 29 a **41** con la extensión a cocinas (v38: veta de cada tablero según `orient`/`texV` y mesada reconstruida que cubre otros módulos; v39: hojas de placar guardadas abiertas y losas de contorno ocultables con la casilla «Mesada»; v40: se retira la regla de veta por proporción; v41: tapas de «repisa tipo cajón» (orden de giro de los marcos y apertura hacia arriba) y frentes vidriados con ventana; ver `diseño.md` §16.4i): encimera reconstruida (v30, y descartada si queda flotando, v34), bisagras dibujadas y lado de apertura de las hojas por sus bisagras (v31), laterales de cajón en su lugar (v31), marcos de aluminio con inglete de las puertas de vidrio (v33), frentes extraíbles con cestos que abren como un cajón (v35), frentes abatibles hacia arriba (v36) y orden de rotación de los herrajes Rx·Ry·Rz (v37). Al desplegar: `npm run escenas3d:reinterpretar` y `npm run texturas3d:sincronizar` (con la `DATABASE_URL` correcta: el `.env` apunta a producción). Pendientes del intérprete: pistón a gas y brazo de bisagra no se dibujan; zócalos `ZC` de primer nivel no se dibujan. Detalle en `diseño.md` §16.

## Partida del módulo (TeoWin)

Cada módulo guarda su «Partida» del presupuesto de TeoWin en `modulo_partida` (1:1 con `modulo`, mismo ciclo de vida): unidades, referencia (`familia/articulo/color` de la fila raíz), título, descripción multilínea (`\n`), L/H/P, capítulo y los importes `variantes`, `precio_unitario` y `total`. Sale de `tpresupuestoLineas` unida a la fila raíz del despiece (`presupuesto` + `lineaPresupuesto`, `codigoPadre = -1`) con **una consulta SELECT por orden** (`fetchPartidasDeOrden`, `src/modules/sync/`), en la misma transacción que crea los módulos; si no hay partida o TeoWin falla, el módulo queda con `partida = null` y el sync sigue. Migración `20261023120000_modulo_partida` (aditiva, con `down.sql`; crea también el permiso): aplicada solo en `Neostone_test`. **`npm run partidas:completar [-- --forzar] [-- --orden=N]`** completa las partidas faltantes de las órdenes ya cargadas (idempotente, resumen al final). API: `GET /api/pedidos/:id/modulos` y `GET /api/modulos/:id` devuelven `partida`; `variantes`, `precio` y `total` solo para quien tiene el permiso **`modulos.precios`** (admin, tecnica, gerencia; la regla 9 lista los permisos): para `fabrica` las claves no se envían (`puede-ver-precios.ts`). Detalle en `diseño.md` §16.6.

## Termolaminado: piezas por pedido (rama `feature/despiece-tablero-termolaminado`)

Cada orden se carga ahora con la cantidad de piezas **a termolaminar por módulo y por pedido**, y las planillas de Termolaminado usan ese total como tope. Las reglas completas están en la [regla 15](#15-termolaminado-piezas-por-pedido-y-tope-de-las-planillas) y en `diseño.md` §21 y §14.14. Lo que hay que saber para trabajar:

- **Cargar una orden son dos pasos**: `POST /ordenes/previsualizar` (no escribe nada) y `POST /ordenes` (con las `resoluciones` de los módulos donde el despiece y la partida no coinciden). Ver la [regla 1](#1-sincronizar-una-orden-es-una-copia-completa-una-sola-vez) y la [API de órdenes](#órdenes).
- **Qué es una pieza de corte** cambió: ahora es la «regla del tablero» (la fila tiene un hijo del catálogo 2 que es un tablero), no el listado `A02`.
- **Un cambio de TeoWin o un total mal resuelto no se corrige a mano**: la única vía es **eliminar la orden y volver a cargarla** (regla 6). No hay re-sincronización ni edición del total.
- **Migraciones** (todas aditivas, con `down.sql`; se prueban primero en `Neostone_test` y a producción solo cuando el usuario lo pide, con respaldo previo, ver [Flujo de ramas](#flujo-de-ramas-git)):
  - `20261120120000_termolaminado_modulo`: `despiece_tipo.se_termolamina` (boolean, por defecto `false`) y las columnas `termo_despiece`, `termo_partida`, `termo_cantidad`, `termo_origen`, `termo_resuelto_por` y `termo_resuelto_en` en `modulo` (todas vacías en las órdenes cargadas antes).
  - `20261120150000_planilla_tipo_registro`: tipo `tipo_registro` (`ANTERIOR`, `PEDIDO`, `REPROCESO`, `RECLAMO`, `MUESTRAS`, `CANTOS`) y `planilla_fila.tipo` (por defecto `ANTERIOR`: los registros que ya existían quedan así y no cambian), con un índice `(tipo, pedido_codigo)`.
  - `20261120180000_modulo_termo_sin_corte`: tabla `modulo_termo_sin_corte` (módulos con termolaminado en la partida y sin piezas de corte).
  - Para revertir una, ejecutá su `down.sql` y borrá su fila de `_prisma_migrations`; se revierten en orden inverso (la tercera primero).
- **Órdenes ya cargadas**: no se modifican. Sus módulos quedan con `termo_*` vacíos, sus tipos de pieza con `se_termolamina = false` y el pedido sin total: en las planillas no se puede elegir ese pedido en un registro «Pedido» hasta que se elimine y se vuelva a cargar la orden.
- **Pruebas**: `npm test` (sin base ni TeoWin). Lo que lee TeoWin o la base (la consulta del despiece, el tope en SQL) se verifica a mano contra `Neostone_test` y TeoWin en solo lectura.

## MCP

Un servidor **MCP** dentro del backend para que Claude Code y Claude Desktop consulten la app desde las PC de la red de la fábrica. **Es solo de lectura para todos los roles.** Detalle completo y decisiones en `diseño.md` §22. Código: `src/modules/mcp/` (endpoint, herramientas, límites, registro, parser de placas; `sql/` tiene las consultas libres) y `src/modules/tokens-api/` (gestión de tokens). Lo que hay que saber para trabajar:

- **Autenticación propia**: un **token de API** (`nst_` + 32 bytes en base64url), distinto del PIN y de la sesión. Se guarda solo su hash sha256 y los primeros 12 caracteres; el secreto se ve una sola vez. **Siempre vence** (60 días por defecto, de 1 a 365). El token actúa con el rol y los permisos de su usuario, y **solo sirve en `/api/mcp`**: `autenticar` (el de la sesión de PIN) no lo acepta. Ver la [regla 16](#16-mcp-tokens-de-api-y-solo-lectura).
- **Rutas**: `POST /api/mcp` (transporte Streamable HTTP sin estado) y `/api/tokens-api` (gestión de tokens, solo admin). Ver la [documentación de la API](#mcp-apimcp).
- **Permisos**: `mcp.usar` (admin, tecnica, gerencia) y `tokens.gestionar` (admin). Cada request arma el servidor con solo las herramientas que el usuario puede usar (14 en total). La lista se pide en cada conexión: una herramienta nueva aparece sola, sin reinstalar nada en las PC.
- **Consultas libres (`esquema_base` y `consultar_sql`)**: el modelo escribe un `SELECT` y cruza datos que la app no relaciona. La protección está en Postgres, no en el código: se conectan con el usuario `neostone_mcp` (`MCP_DATABASE_URL`), que solo tiene `SELECT` columna por columna, y cada consulta corre en una transacción `READ ONLY` de 15 segundos como máximo. `validar-sql.ts` es una defensa extra para dar mensajes claros.
- **Datos nuevos, automático**: al arrancar, el backend (`sincronizarPermisosLectura`) le da a `neostone_mcp` lectura sobre todas las tablas y columnas que existan, salvo las cerradas en `sql/permisos-lectura.ts` (PIN, tokens, registro del MCP, migraciones y archivos binarios). Al agregar una columna sensible hay que sumarla a `COLUMNAS_CERRADAS`: `npm test` falla si un nombre parece sensible (pin, clave, token…) y no está clasificado. Los comentarios de `schema.prisma` son la descripción que ve el modelo.
- **Crear el usuario de la base**: una vez por servidor, con `infra/deploy/crear-rol-mcp.sql` (fuera de git; lo corre un superusuario). Después, `MCP_DATABASE_URL` y reiniciar el backend.
- **Variables de entorno**: `MCP_DATABASE_URL` y `APP_URL_PUBLICA`, las dos opcionales.
- **Migraciones**: `20261127120000_mcp_tokens` (tablas `token_api` y `mcp_registro`, y permisos; en producción desde el 2026-12-07) y `20261218120000_quitar_permiso_mcp_cargar` (borra el permiso `mcp.cargar` y sus asignaciones; `down.sql` lo repone). Las dos tienen `down.sql`.
- **Límites**: 120 llamadas por minuto por token (en memoria), 30 segundos por herramienta y 200 KB de respuesta. Cada llamada se guarda en `mcp_registro` (argumentos recortados a 4 KB; se purga lo de más de 90 días).
- **Dependencias**: `@modelcontextprotocol/sdk` (el servidor) y `pdfjs-dist` (leer las hojas de corte para `consumo_placas`).
- **Producción**: Caddy tiene que mandar `/api/mcp*` a `127.0.0.1:4000` (ver `infra/deploy/LEEME.txt`). Sin eso, el MCP no se alcanza desde la red.
- **Pruebas**: `npm test` (sin base ni TeoWin) cubre token, límites, registro, permisos, herramientas, validación de SQL, columnas cerradas y el conteo de placas. Lo que toca la base se verifica a mano contra `Neostone_test`. El MCP nunca consulta TeoWin.

## Flujo de ramas (git)

Detalle en `diseño.md` §15 (vale para este repo y el otro).

- **`main`** es producción. Solo recibe merges de `dev` (`--no-ff`) cuando el usuario lo pide y lo autoriza; el push de `main` también es solo con autorización.
- **`dev`** es la rama de integración: se levanta contra la base de prueba `Neostone_test` y no se desarrolla directo sobre ella.
- **Ramas de trabajo** (una por cambio y por repo; los commits van en español): `fix/<tema>`, `feature/<tema>` y `docs/<tema>` salen de `dev`, se prueban contra `Neostone_test` y vuelven a `dev` con merge `--no-ff`. No se borran ramas sin pedido.
- **Base de datos**: toda migración nueva (aditiva, con `down.sql`) se prueba primero en `Neostone_test`; en `Neostone` (producción) solo se aplica cuando el usuario lo pide expresamente, con respaldo previo (`pg_dump`) y verificación de solo lectura después. Nunca se siembran datos de prueba en producción.
- **Limpieza de ramas**: una rama de trabajo ya mergeada a `dev` se puede borrar en local (`git branch -d`); su contenido queda en `dev` y `main`. El 19/11/2026 se borraron todas las locales (quedan solo `dev` y `main`); en GitHub siguen `feature/extension-cocinas`, `feature/seguimiento-termolaminado` y `feature/visor-escenas-3d` como historial. El resto del flujo no cambia: ramas nuevas siempre desde `dev`.

## Servidor de producción (SRVTEOWIN)

Detalle en `diseño.md` §20 e instructivo en `infra/deploy/LEEME.txt` (los scripts viven en `infra/deploy/`, fuera de git).

- La app corre en **SRVTEOWIN** bajo `C:\Neostone`, como servicios de Windows que arrancan solos al prender (`neostone-backend`, `neostone-frontend`, `neostone-caddy`, más `postgresql-x64-18`), con la cuenta `LocalService`.
- **El deploy es a mano** (`deploy.bat`): trae `main` de GitHub, arma la versión nueva en una carpeta aparte (`npm ci`, `prisma generate`, `npm run build`), respalda la base si hay migraciones, aplica `prisma migrate deploy`, publica y verifica `/api/health`; si no responde, vuelve sola a la versión anterior. **Lo que no está en `main` (y pusheado) no llega al servidor.**
- `npm run build` tiene que terminar con código 0: por eso `tsconfig.json` usa `"ignoreDeprecations": "5.0"` (con `"6.0"` TypeScript 5.9 daba TS5103 y salía con error aunque generara `dist/`).
- La configuración vive en `C:\Neostone\config\backend.env`, que el servicio pasa por `DOTENV_PATH` (no hay `.env` dentro de la carpeta de la versión). Ahí van `HOST=127.0.0.1`, `TEOWIN_DB_SERVER=localhost`, `TEOWIN_DB_INSTANCE=TEOWIN` y `TEOWIN_3D_DIR=C:/TeoWin/datos/3d/E_50`.

---

## Modelo de datos

La jerarquía de producción son cinco tablas (más las seis de [documentación digital](#documentación-digital-tablas-aparte), que cuelgan de orden / pedido / módulo, y las cuatro de [usuarios, roles y permisos](#usuarios-roles-y-permisos-tablas-aparte)). Todas en la base propia. Reflejan la jerarquía real: una **orden de fabricación** agrupa varios **pedidos**, cada pedido tiene varios **módulos** (muebles), cada módulo tiene varios **tipos de pieza**, y cada tipo de pieza puede representar varias **piezas físicas** (cuando hay que cortar más de una unidad igual).

```
Orden ──┬── Pedido ──┬── Modulo ──┬── DespieceTipo ──┬── PiezaFisica
        │            │            │                  │
   (orden de     (pedido/     (mueble/      (un tipo de      (una unidad física
    fabricación   presupuesto  escena del     pieza a cortar,   de esa pieza —
    de TeoWin)     de TeoWin)   pedido)        ej. "3 estantes   la que se escanea
                                               iguales")          y tiene idUnico)
```

### Por qué existe `DespieceTipo` separado de `PiezaFisica`

Si el despiece dice "3 estantes iguales", eso es **un** `DespieceTipo` (familia/artículo/medidas en común) pero **tres** `PiezaFisica` (tres unidades físicas independientes, cada una con su propio código de barras y su propio estado de corte). Cortar una no corta las otras dos.

### Las tablas

| Tabla | Campos propios (además de `id`, `estado`, `creado_en`, `eliminado_en`) | Se llena cuando... |
|---|---|---|
| `orden` | `codigoOrdenFabricacion`, `numeroOrdenCustom`, `descripcion`, `archivada_en` (nullable) | Se aprieta "Agregar orden" |
| `pedido` | `orden_id`, `codigo_pedido`, `referencia`, `nombreComercial` | Junto con la orden |
| `modulo` | `pedido_id`, `idEscena`, `descripcion`, `linea`, y el termolaminado (regla 15): `termo_despiece`, `termo_partida`, `termo_cantidad`, `termo_origen`, `termo_resuelto_por`, `termo_resuelto_en` | Junto con la orden |
| `despiece_tipo` | `modulo_id`, `familia`, `articulo`, `color`, `descripcion`, `medida1`, `medida2`, `medida3`, `idCatalogo`, `unidades`, `se_termolamina` (el tablero es MDF y no es pata curva) | Junto con la orden |
| `pieza_fisica` | `despiece_tipo_id`, `idUnico` (nulo si la pieza no tiene etiqueta), `escaneado_en` | Junto con la orden |
| `modulo_termo_sin_corte` | `pedido_id`, `idEscena`, `descripcion`, `termo_despiece` (siempre 0), `termo_partida`, `termo_cantidad`, `termo_origen`, `termo_resuelto_por`, `termo_resuelto_en`, `creado_en`, `eliminado_en` | Junto con la orden, solo si un módulo tiene termolaminado en la partida y ninguna pieza de corte. **No es un módulo del seguimiento de corte** (no tiene piezas ni estado): solo guarda lo resuelto y suma al total del pedido |

Todos los campos que vienen directo de TeoWin (`idEscena`, `idCatalogo`, `familia`, `articulo`, `color`, `medida1/2/3`, `codigoOrdenFabricacion`, `idUnico`, etc.) mantienen el mismo nombre que tienen allá, para que sea fácil rastrear de dónde sale cada dato. Los campos que son solo nuestros usan `snake_case` (`creado_en`, `codigo_pedido`, etc.).

La tabla `planilla_fila` (planillas de Termolaminado) suma la columna `tipo` (regla 15).

### Documentación digital (tablas aparte)

Ocho tablas más, agregadas por migraciones **solo aditivas** (no modifican ninguna de las anteriores; cada migración trae un `down.sql` para revertirla a mano). Guardan los archivos **dentro de Postgres** (`bytea`), así el `pg_dump` es el único backup.

| Tabla | De qué cuelga | Qué guarda |
|---|---|---|
| `hoja_corte` | `orden` | PDF de hoja de corte. Una orden puede tener varias (ej. MDP y MDF), cada una con su `nombre` |
| `documento_pedido` | `pedido` | PDF con `tipo` (enum `DocumentoPedidoTipo`): `NOTA_PEDIDO` y `DETALLE_REMISION` (obligatorios en todo pedido) y los adicionales `ESCANDALLO_PLACARES`, `HERRAJES_PLACARES`, `ACCESORIOS_PLACARES`, `HERRAJES_COCINAS`, `ACCESORIOS_COCINAS` (herrajes y accesorios salen de reportes distintos según la línea). Puede haber varios del mismo tipo |
| `plano_pedido` | `pedido` (+ `modulo`, opcional) | Plano en imagen (`image/jpeg`, `image/png`, `image/webp`) o PDF; guarda su `mime` |
| `escena_pedido` | `pedido` | Escena 3D (`.3d` de TeoWin): el original en `contenido` (`bytea`), la geometría interpretada en `escena` (`jsonb`) y `parser_version`. Sin anotaciones (regla 10) |
| `textura_3d` | — (global) | Textura de un material de las escenas 3D: `clave` = `catálogo/código` en minúsculas (ej. `4/fsn`), `mime`, `contenido` (`bytea`) y `origen` (`teowin` o `manual`). Regla 10 |
| `hoja_corte_anotacion`, `documento_pedido_anotacion`, `plano_pedido_anotacion` | cada archivo | Anotaciones: `tipo` (`TEXTO` o `DIBUJO`, enum `AnotacionTipo`), `pagina` (nulo = nota de todo el documento) y `datos` (JSON, ver regla 8) |

Campos comunes: `id` (UUID), `nombre`, `nombre_archivo`, `tamano`, `contenido` (`bytea`), `creado_en`, `eliminado_en` (borrado lógico: nada se borra físicamente).

### Usuarios, roles y permisos (tablas aparte)

Cuatro tablas más, también por migración **solo aditiva** (`20261008120000_usuarios_roles_permisos`, con `down.sql`). Los roles y permisos se administran **directo en la base**; los usuarios, **desde la app** (técnica, regla 12).

| Tabla | Campos | Para qué |
|---|---|---|
| `rol` | `id`, `nombre` (único), `descripcion` | Los roles: `admin`, `tecnica`, `fabrica`, `encargado`, `gerencia` |
| `permiso` | `clave` (PK), `descripcion` | Las funcionalidades (ej. `piezas.marcar`) |
| `rol_permiso` | `rol_id`, `permiso_clave` (PK compuesta) | **Qué funcionalidades tiene cada rol** |
| `usuario` | `id`, `nombre`, `apellido` (default `''`), `pin` (único, texto plano), `rol_id`, `activo`, `creado_en`, `ultimo_acceso` | Un usuario = **una persona** (desde `20261028120000_estaciones_trabajo`). Único por `(lower(nombre), lower(apellido))` (índice de expresión `usuario_nombre_apellido_ci_key`, a mano en la migración) |
| `estacion_trabajo` | `id`, `nombre` (único sin distinguir mayúsculas: `estacion_trabajo_nombre_ci_key`), `activa`, `creado_en`, `estado_id` (nullable → `estado_produccion`), `plantilla_planificacion` (nullable, enum `PlantillaPlanificacion`: la **planificación asignada** a la estación) | Estación de trabajo (termolaminado1, mecanizado1…), sin login. Varias estaciones pueden tener la misma planificación |
| `estacion_trabajo_planilla` | `estacion_trabajo_id`, `planilla` (`LIJADO`/`ENCOLADO`/`PVC`) (PK compuesta) | Planillas que completan los operarios de la estación |
| `usuario_estacion_trabajo` | `usuario_id`, `estacion_trabajo_id` (PK compuesta) | Usuario ↔ estación, muchos a muchos |
| `planilla_operario` | `id`, `planilla_id` (→ `planilla_produccion`, cascade), `usuario_id` (nullable → `usuario`, set null), `nombre`, `bloqueado`, `orden`; único `(planilla_id, usuario_id)` | Operarios (personas) que figuran en cada planilla (fase 2); `usuario_id` null = nombre histórico de antes de las estaciones |

Un usuario no se borra: se le pone `activo = false`; una estación tampoco (`activa = false`). Detalle de qué permite cada rol en la [regla 9](#9-usuarios-roles-y-permisos) y de usuarios/estaciones en la regla 12. Las tablas viejas `usuario_planilla`, `usuario_estado_produccion` y `usuario_operario` **se conservan sin uso** (desde la fase 2 el código ya no las lee ni escribe; `usuario_estado_produccion` se vació).

### Estados (el campo `estado` de cada tabla)

| Tabla | Valores posibles |
|---|---|
| `orden` | `PENDIENTE` → `EN_PROCESO` → `LISTA`, o `ELIMINADO` |
| `pedido` / `modulo` / `despiece_tipo` | `PENDIENTE` → `EN_PRODUCCION` → `FINALIZADO`, o `ELIMINADO` |
| `pieza_fisica` | `PENDIENTE` → `CORTADA`, o `ELIMINADA` |

`ELIMINADO`/`ELIMINADA` no es un borrado físico — es un estado más, que se usa cuando una orden se elimina (para no perder el historial de lo que ya se había cortado). Los módulos, pedidos y tipos de pieza usan `EN_PRODUCCION` (se muestra "En producción") como estado intermedio; solo la orden lo llama `EN_PROCESO`. Solo el estado de las piezas se decide a mano o por escaneo: el de los demás niveles se **deriva** de las piezas (regla 2).

**Archivar no es un estado**: `orden.archivada_en` (timestamp nullable) solo oculta la orden del listado inicial. La orden sigue vigente — conserva su `estado`, sigue ocupando su número en el índice único y sus piezas se pueden seguir escaneando.

### Por qué cada fila tiene su propio `id` en vez de usar el código de TeoWin

Los números de TeoWin (`codigoOrdenFabricacion`, `idEscena`, `idUnico`) son **datos de negocio, no identidad**: TeoWin los puede reciclar (una orden vieja descartada y un número nuevo que coincide). Por eso cada tabla tiene su propio `id`, y las relaciones entre tablas siempre usan ese `id`, nunca el código de TeoWin directamente.

**El `id` es un UUID** (ej. `d6f1a8ff-b734-42b3-a86f-5c4879af4508`), generado por Postgres (`gen_random_uuid()`), no un número autoincremental. Esto significa que las URLs de la app (`/ordenes/:id`, `/pedidos/:id`, etc.) y los parámetros de la API son UUID, no enteros — `parseIdParam` (`src/utils/parseIdParam.ts`) valida ese formato y devuelve `400` si no lo es.

### Los dos índices "no puede haber dos activos con el mismo número"

```sql
-- Nunca dos órdenes ACTIVAS con el mismo codigoOrdenFabricacion
CREATE UNIQUE INDEX ux_orden_codigoordenfabricacion_vigente
    ON orden (codigoOrdenFabricacion) WHERE estado <> 'ELIMINADO';

-- Nunca dos piezas ACTIVAS con el mismo idUnico (código de barras)
CREATE UNIQUE INDEX ux_piezafisica_idunico_vigente
    ON pieza_fisica (idUnico) WHERE idUnico IS NOT NULL AND estado <> 'ELIMINADA';
```

Esto es lo que hace que **"Agregar orden" con un número ya cargado y activo falle con un error claro**, en vez de crear un duplicado silencioso. No están escritos en `schema.prisma` (Prisma no soporta este tipo de índice "parcial") — están agregados a mano en la migración SQL, ver `prisma/migrations/20260928152911_init/migration.sql`.

---

## Reglas de negocio importantes

### 1. Sincronizar una orden es una copia completa, una sola vez

Al apretar "Agregar orden" con un número de orden de fabricación:
1. Se busca esa orden en TeoWin (cabecera + todos sus pedidos con piezas de corte de placares o cocinas: catálogos 4 y 3 de `tdespieceLineaPresupuesto`; ver la «regla del tablero» más abajo). Antes de escribir nada, la app muestra la **previsualización** (`POST /ordenes/previsualizar`), que no guarda nada.
2. Si no existe en TeoWin → error 404.
3. Si no tiene ninguna pieza de corte → error 422.
4. Si ya hay una orden **activa** con ese mismo número en la base propia → error 409 (hay que eliminarla primero con el botón "Eliminar" del listado, ver regla 6).
5. Se leen las **partidas** de la orden (si TeoWin falla acá → 502 y no se carga: sin partidas no se puede comparar) y se calcula el termolaminado de cada módulo según el despiece y según la partida ([regla 15](#15-termolaminado-piezas-por-pedido-y-tope-de-las-planillas)). Los módulos donde no coinciden necesitan una **resolución** (`DESPIECE`, `PARTIDA` o `MANUAL`) enviada en `POST /ordenes`; si falta alguna → 422 con la lista de pendientes y **no se escribe nada**. El servidor recalcula todo en cada llamada: no depende de lo que el cliente vio en la previsualización.
6. Si todo está resuelto, se crea todo (orden → pedidos → módulos → tipos de pieza → piezas físicas, más los módulos sin piezas de corte) en una sola operación de base de datos (si algo falla a mitad de camino, no queda nada a medias).

**Qué filas del despiece son piezas de corte (la «regla del tablero»)**: reemplaza al viejo filtro por el listado de corte `A02` de `tFamiliasListadosFabricacion`, que **ya no se usa**. Una fila de `tdespieceLineaPresupuesto` es una pieza de corte si es de catálogo 3 o 4, tiene `siEscandallo = 1` y tiene un **hijo directo** (su `codigoPadre` es el código de la fila) del **catálogo 2 (materiales)** cuya familia es un tablero: `AGL`, `MDF`, `FBP`, `CHAP` o `COMPA`. `FPVC` (film) y `VID` (vidrio) no son tableros. Así entran las puertas, paneles y demás piezas que se cortan, aunque su familia no estuviera en `A02`, y quedan afuera tarugos (`TAR3D`), herrajes (`HER3D`), guías (`GC3D`) y tiradores (`TIR`), que no tienen tablero. Las **medidas** de la pieza (`medida1` y `medida2`) son las del tablero hijo, que son las de corte. Si un padre tuviera más de un tablero hijo se usa uno solo (el MDF y, a igualdad, el de menor código) para no repetir filas ni etiquetas. Caso real que lo motivó: la puerta del módulo 145 del pedido `SN-00021_002` no aparecía porque su familia (`LO`) no estaba en `A02`. Código: `fetchOrdenDespiece` en `src/modules/sync/teowin-orden.queries.ts` y las constantes de `src/modules/sync/termolaminado.ts`.

**Cuántas piezas físicas es cada fila** (`src/modules/sync/agrupar-despiece.ts`): **una fila de despiece es una pieza entera**, aunque `unidades` sea fraccionario (0,5 / 0,25: describe cómo se parte el tablero al cortarlo, no media pieza). Las filas con código único (`tdespieceLineaPresupuestoUnico`) generan una `PiezaFisica` por `idUnico` (N etiquetas = N piezas). Las filas **sin** etiquetas se cuentan por `unidades`: un entero mayor a 1 es esa cantidad de piezas; un fraccionario (1 o menos) es 1 pieza. **Filas distintas nunca se agrupan entre sí**, aunque tengan las mismas medidas (antes se agrupaban y se sumaban las unidades). Las piezas sin etiqueta quedan con `idUnico = null`: no se escanean y se dan por cortadas con el botón manual.

**Descripciones**: `tArticuloDescripciones` carga el español como `'ESP'` (completo) y como `'ES'` (parcial). El join usa `OUTER APPLY (SELECT TOP 1 ...)` prefiriendo `'ESP'` y filtrando por `idCatalogo`, para no duplicar filas ni dejar piezas sin descripción.

Después de sincronizada, la orden vive **solo** en la base propia — no se vuelve a consultar TeoWin para verla ni actualizarla automáticamente. **Si algo cambia en TeoWin, o hay que cambiar el termolaminado resuelto, la única vía es eliminar la orden y volver a cargarla** (regla 6): no hay re-sincronización ni edición del total.

### 2. Lo único que se marca a mano son las piezas; el resto se deriva

Una `PiezaFisica` pasa a `CORTADA` por escaneo (`POST /piezas/escanear`) o por el botón manual "Finalizado" (`PATCH /piezas/:id/confirmar`), y vuelve a `PENDIENTE` con `PATCH /piezas/:id/pendiente`. **Todos los niveles de arriba son derivados** de sus hijos vigentes (no eliminados), tanto hacia "en producción" como hacia "finalizado" y de vuelta a "pendiente". No existen acciones manuales para módulo, pedido ni orden (se eliminaron los endpoints `finalizar` / `pendiente` que había):

| Nivel | `PENDIENTE` si... | `FINALIZADO` (`LISTA` en la orden) si... | Si no |
|---|---|---|---|
| Pieza | — (se marca a mano o por escaneo) | `CORTADA` | — |
| Módulo | ninguna pieza `CORTADA` | todas `CORTADA` | `EN_PRODUCCION` |
| Pedido | todos sus módulos `PENDIENTE` | todos `FINALIZADO` | `EN_PRODUCCION` |
| Orden | todos sus pedidos `PENDIENTE` | todos `FINALIZADO` → `LISTA` | `EN_PROCESO` |
| `DespieceTipo` (interno, no se muestra) | ninguna pieza `CORTADA` | todas `CORTADA` | `EN_PRODUCCION` |

Se recalcula hacia arriba (Módulo → Pedido → Orden) dentro de la misma transacción **después de cada cambio de una pieza**:

- El primer avance (una pieza cortada) pasa a los ancestros a "en producción".
- Un nivel es `FINALIZADO` solo cuando **todos** sus hijos lo están: un módulo con todas sus piezas cortadas, un pedido con todos sus módulos finalizados y una orden `LISTA` con todos sus pedidos finalizados. Sin pasos salteados: nada se finaliza sin que las piezas lo respalden.
- Al deshacer una pieza, un `FINALIZADO`/`LISTA` deja de serlo apenas un hijo deja de cumplir, y cuando no queda **nada** avanzado debajo el nivel vuelve solo a `PENDIENTE` (ej. al deshacer la última pieza cortada de un módulo, el módulo pasa a `PENDIENTE`, y el pedido y la orden también si no tienen nada más avanzado).
- Un nivel sin hijos vigentes no se toca.

Toda la lógica vive en `src/modules/estados/estados.service.ts` (`recalcularDespieceTipo`, `propagarDesdeModulo`, `recalcularPedido`, `recalcularOrden`) y la usan los servicios de pieza (escanear/confirmar y deshacer). Eliminar una orden (regla 6) no pasa por acá: marca todo como eliminado.

Aclaración sobre piezas sin escaneo: las piezas que nunca pasan por Rover (fondos, paneles fraccionarios sin etiqueta) se dan por cortadas con el botón manual; así un módulo puede llegar a `FINALIZADO` aunque no todas sus piezas se hayan escaneado.

### 3. (eliminada) Finalizar / volver a pendiente a nivel módulo, pedido u orden

Antes había botones y endpoints manuales para finalizar módulos y pedidos y para volverlos a pendiente, con precondiciones sobre los hijos. Se eliminaron: como los estados se derivan de las piezas, esas acciones eran redundantes (los estados intermedios quedaban desalineados, ej. un módulo "en producción" sin ninguna pieza cortada) o siempre fallaban.

### 4. Deshacer una pieza

`PATCH /piezas/:id/pendiente` (`CORTADA` → `PENDIENTE`, limpia `escaneado_en`) es la única forma de "volver atrás"; los niveles de arriba se recalculan solos según la regla 2. `410` si la pieza pertenece a una orden eliminada.

### 5. Re-escaneo

`POST /piezas/escanear` de una pieza que ya estaba `CORTADA` no falla ni cambia nada: responde igual, con `yaEscaneada: true`, para que la pantalla avise (popup amarillo en vez de verde).

### 6. Eliminar una orden (soft delete)

`DELETE /ordenes/:id` (diseño.md §5.2, "Descartar" en el diseño): en una transacción, marca la orden, sus pedidos, módulos y tipos de pieza como `ELIMINADO` y sus piezas físicas como `ELIMINADA`, con `eliminado_en` (también marca como eliminados los módulos sin piezas de corte de sus pedidos, `modulo_termo_sin_corte`, así dejan de sumar al total del pedido). **Nada se borra físicamente** y **TeoWin no se toca**. Se puede eliminar una orden en cualquier estado (incluso con piezas cortadas: el historial se conserva). Consecuencias: desaparece del listado, escanear una de sus etiquetas responde `410`, y como sale del índice único parcial, el mismo número de orden se puede volver a agregar desde TeoWin.

### 7. Archivar una orden

`PATCH /ordenes/:id/archivar` y `/desarchivar` solo setean/limpian `archivada_en`. No cambia el estado ni bloquea el escaneo. `GET /ordenes` devuelve solo las no archivadas; con `?archivadas=true`, solo las archivadas.

### 8. Documentación digital y anotaciones

- **El archivo original nunca se modifica.** Las correcciones (dibujos, textos, aclaraciones) son filas de anotación que el visor dibuja encima.
- **Coordenadas normalizadas**: en `datos`, `x` e `y` van de `0` a `1` sobre el ancho y el alto de la página, y `grosor` / `tamano` son fracción del ancho. Así se ven igual con cualquier zoom o dispositivo. Un `DIBUJO` lleva `{ puntos: [[x,y],...] (máx. 3000), grosor, color (#rrggbb), resaltador }`; un `TEXTO` de página, `{ x, y, texto (máx. 500), tamano, color }`; una **nota del documento** (`pagina: null`), solo `{ texto }`. La validación está en `hojas-corte/schemas/anotacion.schema.ts` y la comparten los tres tipos de documento.
- **Validación de archivos**: máximo 40 MB. Los PDF se aceptan si contienen la firma `%PDF-`; los planos se validan por la **firma real** del archivo (JPEG, PNG, WEBP o PDF), no por lo que declara el cliente. Un módulo asociado a un plano tiene que ser del mismo pedido.
- **Borrado lógico**: eliminar un documento o una anotación pone `eliminado_en`; la fila y el archivo siguen en la tabla (se puede purgar a mano con SQL pasado un tiempo).
- **Orden o pedido eliminado**: sus documentos no se tocan en cascada, pero **dejan de ser accesibles** (todas las rutas responden `404`), porque cada consulta verifica que el pedido y la orden sigan vigentes.
- **Los listados nunca traen `contenido`** (son MB por fila); el archivo se pide aparte por `/archivo`.
- **Permisos**: subir y eliminar documentos exige `documentacion.gestionar`; crear anotaciones, `documentacion.anotar`; borrarlas, `documentacion.anotaciones.eliminar` (regla 9). **No se registra quién** subió, anotó o borró.

### 10. Escenas 3D (solo lectura)

- **Qué son**: el archivo `.3d` que TeoWin guarda por pedido. Se sube a mano al pedido (`POST /pedidos/:pedidoId/escenas`, body crudo con `Content-Type: application/x-teowin-3d`, `?nombre=…&archivo=…`) y el backend lo **interpreta al subirlo** (`parser/escena-3d.parser.ts`): paneles (`taulerv/h/f`), extrusiones rectangulares (tapas, tiradores), caras de pared interiores y contorno del suelo, en mm (X ancho, Y alto, Z profundidad). Las medidas son expresiones que se evalúan con un evaluador propio (`parser/expresion.ts`, sin `eval`), que también resuelve las condiciones `invisibilidad(...)`; las piezas con `nuncavis3d`, con `transp(0)` o invisibles según las medidas del mueble no se incluyen. Los espesores (`mymat`, `GRxx = "matxx"`) se toman del `matTablero` de cada pieza. Detalle del formato y límites: `diseño.md` §13.
- **Validación**: máximo 40 MB; el contenido tiene que empezar con `//version` (no se confía en la extensión ni en el tipo declarado) y la escena debe tener al menos un mueble o una pared (`400` / `422` si no).
- **Se guardan los dos**: el `.3d` original (`contenido`) para poder re-interpretarlo cuando mejore el parser, y el JSON interpretado (`escena`) que consume el visor. Los listados nunca traen ninguno de los dos.
- **Enlace con módulos**: cada mueble de la escena lleva el `idEscena` de `modulo.idEscena`.
- **Solo lectura**: no hay anotaciones. Permisos: `documentacion.ver` para listar y ver; `documentacion.gestionar` para subir y eliminar (borrado lógico). No se agregó ningún permiso.
- **Orden o pedido eliminado**: la escena deja de ser accesible (`404`), igual que el resto de la documentación.
- **Animaciones**: el intérprete detecta los cajones (`seabre`), las hojas corredizas (`corredera`, `opened`) y las puertas con bisagra (`anguloAper`) de los muebles de fábrica y emite `animaciones[]` (tipo, eje, recorrido en mm o grados) y, en cada caja o malla, el índice `a` de su grupo; los catálogos de decoración y equipamiento no se animan (`diseño.md` §13.4 y §13.6).
- **Texturas** (`texturas-3d`): al subir una escena, el backend copia a la tabla `textura_3d` la textura de cada material (`escena.materiales`, como `catálogo/código`) desde `TEOWIN_3D_DIR`; si el disco no responde, la carga de la escena **no falla**. Los colores de un mueble se buscan en el catálogo del mueble (4 Placares, 3 Cocinas); paredes y piso, en el 641 (decoración). El visor pide cada textura por `GET /api/texturas-3d/:catalogo/:material` (se copia sola la primera vez). Detalle y límites: `diseño.md` §13.5.
- Subir `PARSER_VERSION` cuando cambie el formato de salida del intérprete y rehacer las escenas guardadas con `npm run escenas3d:reinterpretar`. La salida incluye `cajas`, `mallas` (cortinas, tubos, bachas…), `paredes` (con huecos) y `animaciones`. Los objetos `esBiblioteca` se leen de `TEOWIN_3D_DIR` (solo lectura). `npm run escenas3d:probar -- <carpeta>` prueba el intérprete contra copias de `.3d` sin tocar la base.

### 11. Seguimiento de Termolaminado (planillas)

Detalle completo en `diseño.md` §14. Lo que hay que tener presente al tocar el módulo `planillas`:

- **Una planilla por estación de trabajo, tipo y día** (tipo = `LIJADO`, `ENCOLADO`, `PVC`; única por `estacion_trabajo_id + estacion + fecha`; `planilla_produccion.area` se conserva). El formulario manda siempre el estado completo con `PUT /planillas/dia/:estacionTrabajoId/:planilla/:fecha` (upsert): sirve para el guardado automático del borrador (`estado: BORRADOR`) y para cerrarla o corregirla (`estado: GUARDADA`). Las filas llevan su `id` una vez creadas; las que no se mandan se quitan con **borrado lógico** (`planilla_fila.eliminado_en`: se conservan con sus fotos y todas las consultas las ignoran; la versión previa guarda `fotos_lista` con los datos de sus fotos).
- **Corregir una `GUARDADA`** guarda antes la versión previa en `planilla_version` (con quién la guardó/reemplazó y cuándo). Una `GUARDADA` no vuelve a `BORRADOR` (`409`). Un `BORRADOR` acepta filas incompletas; al guardar (`GUARDADA`) tiene que figurar **al menos un operario** (`400`, también para técnica/admin; el borrador puede estar vacío) y cada fila necesita lo que pide su **tipo de registro** (regla 15): por ejemplo pedido, hora de inicio, **hora de fin** (obligatoria en todos los tipos salvo `ANTERIOR`; el borrador no la exige) y cantidad (en PVC, cada tanda necesita hora de inicio, tamaño, mesas ≥ 1 y al menos un pedido con piezas ≥ 1; Muestras y Cantos piden menos).
- **PVC por mesa** (`diseño.md` §14.12, migración `20261031120000_planilla_pvc_por_mesa`): cada fila de PVC es una **tanda de mesas**: `mesa_tamano` (`CHICA`/`GRANDE`), `mesa_cantidad` (≥ 1), `colores` (mayúsculas, sin puntos), colocación, perfilado, observaciones, fotos y `pedidos: [{ id?, pedido_codigo, cantidad_piezas }]` (tabla `planilla_fila_pedido`; 1 a 30 por tanda, piezas ≥ 1, sin repetir código en la tanda; **el código no puede llevar espacios**: `400` «el N° de pedido no puede llevar espacios (cargá cada pedido por separado)», los de los bordes se recortan). `pedido_codigo` de la fila queda `''` y `cantidad_piezas` = suma de las piezas de los pedidos (la calcula el backend); `pedido_id` se completa por pedido de tanda si el código coincide exacto con un pedido sincronizado. `pedidos` se reemplaza completo en cada guardado, dentro de la transacción; los pedidos totalmente vacíos se descartan. La API ya no expone `mesa_chica`/`mesa_grande` (las columnas se conservan sin uso). Lijado y Encolado no cambian. Solo las filas de PVC aceptan fotos (hasta 12 por tanda, JPG/PNG/WEBP por firma, máx. 8 MB, `bytea`, borrado lógico; `POST /planillas/filas/:filaId/fotos` con el id de la tanda). Registros: una fila por (tanda, pedido). Trazabilidad: el tiempo de la tanda completo en cada pedido. Indicadores: tiempo de PVC una vez por tanda, con `mesas_chicas`, `mesas_grandes`, `mesas_por_hora` y `mesasPorDia`.
- **N° de pedido**: texto en mayúsculas; si coincide exactamente con un pedido sincronizado se guarda también `pedido_id`. Desde la regla 15, en un registro de tipo `PEDIDO` solo vale un pedido **cargado en la app con piezas a termolaminar** y con tope; los otros tipos tienen sus propias reglas.
- **Acceso por estación de trabajo** (regla 12; la configura técnica con `planillas.configurar` en `/api/estaciones-trabajo`; `services/acceso-planillas.ts`): **completar** (`PUT /dia/...`, subir/borrar fotos) exige `planillas.completar` y además ser **miembro activo** de esa estación (activa y con ese tipo de planilla) o tener `planillas.configurar` (técnica/admin abren y corrigen planillas de cualquier estación, sin sumarse si no son miembros); si no, `403`. `GET /dia/...` pide `planillas.ver` y la misma pertenencia; estación inexistente `404`; estación sin ese tipo, `400` (para quien tiene `configurar`) o `403`; no se crean planillas nuevas en una estación inactiva (`409`; las existentes se pueden abrir con `configurar`). La sesión (`GET /auth/me`) devuelve `planillas` (tipos distintos) y `estaciones`. La vieja configuración por usuario (`/planillas/accesos`, `usuario_planilla`, `usuario_estado_produccion`) **se quitó**.
- **Operarios por estación** (`planilla_operario`; `planilla_produccion.operarios` String[] sigue llenándose con la copia «Nombre Apellido» para registros e indicadores). `GET`/`PUT` devuelven `estacion_trabajo {id, nombre}`, `operarios [{usuario_id, nombre, bloqueado}]`, `operarios_disponibles [{usuario_id, nombre}]` (personas activas de la estación más las ya incluidas) y `puede_cambiar_bloqueados` (`planillas.configurar`). El `PUT` recibe `operarios: string[]` de `usuario_id` (máx. 40). **Bloqueo**: el usuario de la sesión, si es miembro, se suma solo y queda bloqueado (también quien entra a una planilla ya empezada); los ya bloqueados no se pueden quitar (el backend los conserva aunque falten en el pedido, para que un autoguardado desactualizado no falle) salvo con `puede_cambiar_bloqueados`; los elegidos por otro que no entraron (no bloqueados) sí se pueden quitar. Corrigiendo una `GUARDADA`, técnica/admin que también son miembros no se suman solos (cambian todo). Los nombres históricos (sin usuario) se conservan siempre. Un operario nuevo debe ser miembro activo de la estación (`400` si no existe, está dado de baja o no es de la estación). **Preselección** (planilla que todavía no existe: `GET` devuelve la planilla «virtual» con `id: null`, `estado: "BORRADOR"`, `filas: []`, `versiones: []`): los operarios de la última planilla **del mismo tipo** (guardada o borrador, la de fecha más reciente) de esa estación en la que figuró el usuario de la sesión; se descartan los dados de baja y los que ya no están en la estación; los preseleccionados distintos de la sesión no están bloqueados. Se eliminó `GET /planillas/operarios`.
- **Zona horaria**: el backend usa UTC para «hoy» (rango por defecto de registros/indicadores y semana por defecto de la planificación); el frontend manda sus fechas locales. Ver `diseño.md` §14.6.
- **Planificación semanal por sistema**: ahora son **planificaciones independientes de las estaciones** (catálogo Termolaminado y Calidad; a cada estación se le asigna una); ver la regla 13 (cliente en texto libre, N° TW que asocia el pedido, sin reclamos). Las observaciones de los usuarios y las marcas de estado siguen igual.
- **Visibilidad de registros**: el rol `fabrica` solo ve las planillas (y sus registros, fotos, versiones, trazabilidad, sugerencias y colores) de **sus estaciones de trabajo activas y de los tipos que cada una tiene** (`whereVisible` en `services/acceso-planillas.ts`); técnica, gerencia, encargado y admin ven todas (el encargado completa solo las de sus estaciones; `exigirAcceso`). Una planilla/estación no visible responde `403`; sin estaciones, el listado queda vacío y la trazabilidad responde `403`. Los registros y la trazabilidad incluyen `estacion_trabajo {id, nombre}` (`estacion` sigue siendo el tipo) y `GET /planillas/registros` filtra por `estacion_trabajo_id`.
- **Tipo de registro y tope por pedido**: cada fila (o tanda de PVC) tiene un `tipo` y los registros `PEDIDO` no pueden pasar del total de termolaminado del pedido en cada planilla. Está explicado en la [regla 15](#15-termolaminado-piezas-por-pedido-y-tope-de-las-planillas).
- Esta feature **no lee ni escribe en TeoWin**. Permisos: `planillas.completar`, `planillas.ver`, `planillas.indicadores`, `planillas.configurar` (tabla de la regla 9).

### 9. Usuarios, roles y permisos

Todo `/api/*` exige sesión salvo `GET /api/health` y `POST /api/auth/login`. Cada ruta, además, declara el permiso que necesita (`requierePermiso(PERMISOS.…)` en su router).

- **Login**: `POST /api/auth/login` con `{ "pin": "123456" }`. El PIN identifica al usuario. Devuelve `{ token, expiraEnSegundos, usuario }` (`usuario` con la misma forma que `GET /auth/me`); el frontend guarda el token en una cookie httpOnly y lo reenvía como `Authorization: Bearer <token>`.
- **PIN**: numérico de 4 a 10 dígitos (se recomiendan 6) y único. **Se guarda en texto plano** en `usuario.pin` (decisión del usuario; cualquiera con lectura a la base ve los PIN, incluidos los backups).
- **Sesión**: token firmado con `SESSION_SECRET`, dura `SESSION_HORAS`. Lleva solo el id de usuario y el vencimiento: **el rol y los permisos se leen de la base en cada pedido**, así que una baja (`activo = false`) o un cambio en `rol_permiso` rige de inmediato.
- **Límite de intentos**: 8 PIN incorrectos en 10 minutos bloquean el login con `429`, por IP y en memoria (se reinicia con el servidor). Como el backend ve la IP del frontend, en la práctica es global.
- **Errores**: `401` sin sesión válida (falta el token, venció, está alterado o el usuario está inactivo); `403` si el usuario no tiene el permiso.
- `GET /api/auth/me` devuelve `{ id, nombre, apellido, rol, permisos[], planillas[], estaciones: [{ id, nombre, planillas[], estado_id }] }` (lo usa el frontend para decidir qué mostrar; el backend igual valida cada acción). `estaciones` son sus estaciones de trabajo activas y `planillas` los tipos distintos de esas estaciones (regla 12).

**Permisos por rol** (la fuente es la tabla `rol_permiso`; esta tabla es la carga inicial de la migración):

| Permiso | Qué habilita | admin | tecnica | fabrica | encargado | gerencia |
|---|---|:-:|:-:|:-:|:-:|:-:|
| `produccion.ver` | Ver órdenes, pedidos, módulos y piezas | ✔ | ✔ | ✔ | ✔ | ✔ |
| `piezas.marcar` | Escanear y marcar / deshacer piezas | ✔ | ✔ | ✔ | ✔ | — |
| `documentacion.ver` | Ver hojas de corte, documentos, planos y anotaciones | ✔ | ✔ | ✔ | ✔ | ✔ |
| `documentacion.anotar` | Crear anotaciones | ✔ | ✔ | ✔ | ✔ | — |
| `documentacion.anotaciones.eliminar` | Borrar anotaciones | ✔ | ✔ | — | — | — |
| `documentacion.gestionar` | Subir y eliminar hojas de corte, documentos y planos | ✔ | ✔ | — | — | — |
| `ordenes.gestionar` | Agregar, archivar y eliminar órdenes | ✔ | ✔ | — | — | — |
| `usuarios.gestionar` | Alta, edición y baja de usuarios desde la app (`/api/usuarios`, regla 12) | ✔ | ✔ | — | — | — |
| `planillas.completar` | Completar, guardar y corregir las planillas de producción de Termolaminado y sus fotos | ✔ | ✔ | ✔ | ✔ | — |
| `planillas.ver` | Ver registros, indicadores y trazabilidad de las planillas | ✔ | ✔ | ✔ | ✔ | ✔ |
| `planillas.indicadores` | Ver los indicadores de producción de Termolaminado | ✔ | ✔ | — | ✔ | ✔ |
| `planillas.configurar` | Configurar el catálogo de estados de producción y las estaciones de trabajo (`/api/estaciones-trabajo`: planillas, estado y usuarios) | ✔ | ✔ | — | — | — |

La planificación semanal no tiene permiso propio: usa `documentacion.ver` (ver; fábrica solo las planificaciones asignadas a sus estaciones activas) y `documentacion.gestionar` (cargar, editar, quitar, reordenar e importar filas; regla 13). Reordenar la cartera de órdenes usa `ordenes.gestionar`. Ojo: hoy **todo usuario `fabrica` o `encargado`** recibe `planillas.completar` (no hay un rol solo de Termolaminado).

Cada usuario es **una persona** (los `fabrica` son operarios y los `encargado`, quienes están a cargo de una estación o sector: cargan solo en sus estaciones, como fábrica, y además ven los indicadores y los registros de toda la fábrica, sin permisos nuevos); las estaciones de trabajo (`cortadora1`, `termolaminado1`, …) son una entidad aparte sin login (regla 12). `gerencia` es de solo lectura; su barra propia (Indicadores primero, «Estaciones de trabajo» con los registros) es solo del frontend, sin permisos nuevos (`diseño.md` §25). Ver `diseño.md` §12 y §17 para los motivos.

#### Alta de usuarios

**Desde la app**: técnica (o admin) crea, edita y da de baja usuarios con `/api/usuarios` (pantalla «Usuarios» del frontend). Reglas en la regla 12.

Para emergencias (ej. el primer admin de una base nueva) se puede seguir dando de alta desde la base. El script genera el `INSERT`:

```powershell
cd app\backend
npm run usuario:sql -- "rover1" fabrica 123456
```

Imprime algo como `INSERT INTO usuario (nombre, pin, rol_id) VALUES ('rover1', '123456', (SELECT id FROM rol WHERE nombre = 'fabrica'));`, que se ejecuta en psql / pgAdmin / Prisma Studio. Roles válidos: `admin`, `tecnica`, `fabrica`, `encargado`, `gerencia`. Otras operaciones, directo en SQL:

```sql
UPDATE usuario SET activo = false WHERE nombre = 'rover1';              -- dar de baja (cierra su sesión de inmediato)
UPDATE usuario SET rol_id = (SELECT id FROM rol WHERE nombre = 'tecnica') WHERE nombre = 'rover1';  -- cambiar de rol
```

Para cambiar el PIN de alguien: `UPDATE usuario SET pin = '654321' WHERE nombre = 'rover1';` (tiene que ser numérico y único). Para **agregar un permiso nuevo**: insertarlo en `permiso` y asignarlo en `rol_permiso` (también a `admin`: no tiene acceso implícito a todo); el código lo referencia con `requierePermiso`.

> No guardes PIN en archivos del proyecto ni en el historial de git. Evitá pasar PIN reales en la línea de comandos de una máquina compartida (queda en el historial de la terminal).

### 12. Usuarios (personas) y estaciones de trabajo

Feature `operarios por estación de trabajo` (rama `feature/operarios-por-estacion`, fase 1; detalle en `diseño.md` §17). Migración `20261028120000_estaciones_trabajo` (aditiva, con `down.sql`).

- **Usuario = persona**: `nombre`, `apellido`, PIN y rol. Lo crea y administra **técnica desde la app** (`usuarios.gestionar`). El login sigue siendo solo por PIN.
- **Estación de trabajo** (`estacion_trabajo`): sin login; la crea técnica (`planillas.configurar`). Tiene un estado productivo opcional (del catálogo `estado_produccion`) y las planillas (`LIJADO`, `ENCOLADO`, `PVC`) que pueden completar sus operarios. Nombre único sin distinguir mayúsculas. No se borra: `activa = false`.
- **Usuario ↔ estación: muchos a muchos** (`usuario_estacion_trabajo`), no obligatorio. Se asigna desde el usuario (`estaciones_ids`) o desde la estación (`usuarios_ids`); en ambos casos la lista **reemplaza** la anterior.
- **Roles**: técnica puede asignar cualquier rol menos `admin` y no puede editar a un admin (`403`); tampoco ve a los usuarios admin (ni en `GET /usuarios` ni en los `usuarios` de cada estación) ni puede asignarlos a una estación (`403`); los admin que ya estaban asignados a una estación se conservan cuando técnica reemplaza los usuarios. Nadie crea usuarios admin desde la app (ni un admin: `403`); el alta de un admin se hace por base. Solo un admin edita admins.
- **PIN**: numérico de 4 a 10 dígitos y único entre todos los usuarios (activos o no): `409` si está en uso. **Límite de conflictos**: 5 conflictos de PIN en 10 minutos por usuario que llama (alta o edición) → `429` («Demasiados PIN en uso probados…»), en memoria y reiniciado con el servidor (como el login); el `409` es siempre el mismo mensaje genérico, también cuando el PIN es de un admin, para no revelar PIN probando. Técnica ve los PIN (`GET /usuarios`). **(nombre, apellido)** único sin distinguir mayúsculas (`409`). Nombre obligatorio; **apellido obligatorio al crear** (en `PATCH` solo puede quedar vacío si ya lo estaba, usuarios viejos). Nombre/apellido se guardan sin espacios de más.
- **Baja**: `activo = false` (cierra su sesión de inmediato). **Nadie puede desactivarse a sí mismo** (`400`) ni **cambiar su propio rol** (`400`; no hay protección de «último admin»).
- **Sesión**: `planillas` = tipos distintos de las estaciones **activas** del usuario; `estaciones` = esas estaciones. Una estación inactiva no aporta nada.
- **Planificación**: el usuario puede marcar cualquiera de los estados de sus estaciones activas (`mis_estados`); con más de uno, `PUT /planificacion/items/:id/marca` exige `estado_id` (`400` si falta, `403` si no es de sus estaciones). Las planificaciones que ve salen de la **planificación asignada** a sus estaciones activas (regla 13).
- **Autor registrado**: `creado_por` / `modificado_por` de las planillas, `marcado_por` de la planificación y las fotos guardan ahora `"Nombre Apellido"` (antes solo el nombre).
- **Limpieza posterior** (`20261030120000_eliminar_usuarios_estacion`, con `down.sql` que no restaura): elimina las filas de `usuario` inactivas, rol `fabrica` y con nombre igual (sin distinguir mayúsculas) al de una estación de trabajo; sus filas en `usuario_planilla`/`usuario_operario`/`usuario_estado_produccion`/`usuario_estacion_trabajo` se borran en cascada y `planilla_operario.usuario_id` pasa a `NULL` (queda el nombre).
- **Lectura de una planilla guardada** (`GET /planillas/:id`) es solo lectura: no suma al usuario de la sesión a `operarios`; el auto-sumado ocurre en `GET /planillas/dia/...` y `PUT`. `PUT` bloquea la planilla (`FOR UPDATE`): dos `PUT` simultáneos se serializan; `409` distingue «se estaba creando» de «se estaba editando» al mismo tiempo. **Control de versión optimista**: el `PUT` puede mandar `version` (el `actualizado_en` que cargó la pestaña) y, ya con la planilla bloqueada, se compara por milisegundos; si cambió (otra pestaña, sesión o equipo guardó) responde `409 PLANILLA_DESACTUALIZADA` sin tocar nada, para que una pestaña vieja no dé de baja registros que no conocía. Subir una foto actualiza `modificado_por` pero **no** `actualizado_en` (borrarla no toca la planilla), así la misma pestaña no se rechaza a sí misma.
- **Migración de datos**: cada usuario `fabrica` que tenía configuración vieja (`usuario_planilla`, `usuario_estado_produccion` o `usuario_operario`) pasó a ser una estación con el mismo nombre, sus planillas y su estado; su usuario quedó `activo = false` (no se borra; deja de tener login). Las filas de `usuario_operario` **no** se migraron (no son personas con PIN): se conservan.
- **Fase 2** (migración `20261029120000_planillas_por_estacion`, aditiva, con `down.sql`): `planilla_produccion.estacion_trabajo_id` (backfill: la estación que tiene ese tipo de planilla; si hay varias, la más antigua, con aviso; si ninguna, la migración se cancela), única `(estacion_trabajo_id, estacion, fecha)` en lugar de `(area, estacion, fecha)`, tabla `planilla_operario` (los nombres viejos pasan con `usuario_id` null y `bloqueado = true`) y limpieza de `usuario_estado_produccion` (el estado lo tiene la estación). Detalle en la regla 11.

### 13. Planificaciones independientes de las estaciones de trabajo

Ramas `feature/planificacion-por-estacion` y `feature/planificacion-calidad-cliente-libre`. Migración `20261102130000_planificacion_por_estacion` (con `down.sql`; se editó **en sitio** porque nunca se aplicó en producción). Decisión del usuario: *las planificaciones son independientes de las estaciones, así como los estados; varias estaciones pueden tener asignada la misma planificación*.

- **Catálogo de planificaciones** (fijo, en código: `src/modules/planificacion/planificacion.catalogo.ts` + enum `PlantillaPlanificacion`): `TERMOLAMINADO` («Termolaminado») y `CALIDAD` («Calidad»). Cada una define el formato de sus filas. **Termolaminado**: una lista de filas por semana (lunes a viernes). **Calidad**: una lista por **día, de lunes a sábado**. **Para agregar otra** (p. ej. «Corte»): agregar el valor al enum (migración `ALTER TYPE ... ADD VALUE`), agregarla en `PLANIFICACIONES` (clave y nombre; el nombre es el que reconoce el importador en las hojas), definir su formato en `datosDe` / `proximoOrden` / `reordenarItems` (`planificacion.service.ts`) y su lectura en `importar.parser.ts` (`leer`). El frontend lista lo que devuelve `GET /planificacion/planificaciones`. **Los Reclamos ya no existen** (ni filas, ni `tipo`, ni `distribuidor`, `ticket`, `tipo_reclamo`, `finalizado_en`, ni el enum `PlanificacionTipo`): si el body trae esas claves, se ignoran.
- **Las filas pertenecen a la planificación, no a una estación**: `planificacion_item.plantilla` (enum `PlantillaPlanificacion`, NOT NULL; ya no hay `estacion_id`). A una estación se le **asigna** una planificación con `estacion_trabajo.plantilla_planificacion` (`null`, `"TERMOLAMINADO"` o `"CALIDAD"`; se configura en `POST`/`PATCH /estaciones-trabajo`, `400` si no es `TERMOLAMINADO`, `CALIDAD` ni `null`, y vuelve en el listado). **Varias estaciones pueden tener la misma** (hoy Termolaminado1, mañana Termolaminado2: ven las mismas filas, marcas y observaciones). Una estación sin planificación asignada no ve ninguna. **El nombre de la estación no interviene en nada** de la planificación.
- **Cliente libre y N° TW**: `planificacion_item.cliente` es **texto libre** (solo en la planificación; recortado, hasta 200, puede quedar vacío). `n_tw` es el N° de pedido tal cual (**obligatorio, hasta 40 caracteres y sin espacios**: `400` si lleva espacios o falta; con `pedido_id` no hace falta). Si `n_tw` coincide **exacto** (distingue mayúsculas) con un `pedido.codigo_pedido` vigente (pedido y orden no eliminados; si hay varios, el más reciente), la fila queda **asociada** (`pedido_id`, `orden_id`, `n_orden` = `orden.numeroOrdenCustom` de su orden). Si no, se guarda **sin pedido** (`sin_pedido: true`, `pedido_id`/`orden_id` null, `n_orden` null): el frontend avisa «pedido no encontrado», sin links. Editar una fila sin pedido con un N° TW que coincide exacto la **asocia sola**; editarla a un N° que no existe le **quita** el pedido. Si la edición no cambia el N° TW, la fila conserva el pedido que ya tenía. Con `pedido_id` en el body se valida (`400` si no existe o está eliminado; al editar, el pedido que la fila ya tenía y que después se eliminó no se rechaza) y `n_tw` queda igual al `codigo_pedido` de ese pedido. `n_orden` (texto de la fila) solo vive en filas sin pedido que vienen de la migración: la API no lo acepta ni lo modifica (se borra al asociarse a un pedido).
- **Campos por planificación**: *Termolaminado*: modelo, color, compromiso, observaciones (se ignoran `dia` y `modulos`). *Calidad*: `dia` **obligatorio** (de lunes a sábado de la semana de `semana`; `400` si falta, es domingo o cae en otra semana), modelo, `modulos` (entero ≥ 0, opcional; `400` si es negativo, decimal o no numérico) y observaciones (se ignoran `color` y `compromiso`). En las dos: marcas de estado y observaciones de usuarios (sin cambios).
- **Quién ve qué**: `GET /planificacion/planificaciones` devuelve las planificaciones del catálogo que el usuario puede elegir, en el orden del catálogo. `admin`, `tecnica`, `gerencia` y `encargado` ven **todas siempre** (aunque ninguna estación la tenga asignada: técnica tiene que poder cargarla antes). `fabrica` (y cualquier otro rol) ve las asignadas a las estaciones **activas** de las que es miembro, **sin repetir** (una estación inactiva no cuenta; sin estaciones, o con estaciones sin planificación, no ve ninguna). En `GET /planificacion` y `GET /planificacion/buscar`: `plantilla` fuera del catálogo → `400`; existe pero no la ve → `403`; sin `plantilla` se toma la primera visible y, si no ve ninguna, `404`. Cargar, editar, quitar, reordenar e importar: `documentacion.gestionar` (técnica), en cualquier planificación. La ruta vieja `GET /planificacion/estaciones` **se quitó** (da `404`).
- **Marcas de estado** (regla 12 / diseño §17): sin cambios de regla. `mis_estados` son los estados de **todas** las estaciones activas del usuario, sea cual sea la planificación que mira. Las marcas y las observaciones son de la **fila**, así que las ven todas las estaciones que ven esa planificación. (Marcar y observar no comprueban que el usuario vea la planificación de la fila, igual que antes.)
- **Orden de las filas**: `orden` dentro de (planificación, semana) en Termolaminado y de (planificación, semana, **día**) en Calidad; una fila nueva va al final de su lista, y cambiar de planificación, semana o día también la manda al final de la nueva lista. `GET /planificacion` devuelve `items` por `orden` (Calidad: por día y luego `orden`). `PUT /planificacion/reordenar` reasigna `0..n-1` en una transacción con las filas bloqueadas (`FOR UPDATE`); `ids` tiene que ser **exactamente** el conjunto de filas vigentes de esa lista (se normaliza la semana a su lunes), sin repetir (`400` si no; el frontend debería recargar). En Calidad `dia` es obligatorio.
- **Buscador**: `GET /planificacion/buscar` busca por `n_tw` de la fila (contiene, sin distinguir mayúsculas), esté o no asociada a un pedido, y devuelve semana y día.
- **Cartera de órdenes**: `orden.posicion` (Int, global). `GET /ordenes` ordena por `posicion` y luego `creado_en` ascendente; las órdenes nuevas (`POST /ordenes`) van al **final** (posición máxima + 1, contando también archivadas y eliminadas). `PUT /ordenes/reordenar` recibe un subconjunto (lo visible con el filtro por línea, o las archivadas) en el orden nuevo y lo reubica **entre sí** conservando los lugares que ocupaba; el resto no se mueve. Transacción con lock de aplicación (`pg_advisory_xact_lock`); si hay lugares repetidos por una carrera, renumera la cartera antes. Permiso `ordenes.gestionar` (lo tienen técnica y admin).
- **Migración de la planificación vieja**: **no crea ni toca ninguna estación** (las que existan, p. ej. `Mecanizado1`, `Planificación` o `Temolaminado1` en producción, quedan sin planificación asignada hasta que técnica se la asigne desde la configuración de estaciones). **Todas** las filas PEDIDOS pasan a la planificación `TERMOLAMINADO` (Calidad no existía) y conservan `cliente`, `n_tw` y `n_orden`; las vigentes cuyo `n_tw` es igual a un `pedido.codigo_pedido` (coincidencia exacta; pedido y orden no eliminados; el más reciente si hay varios) quedan asociadas (`pedido_id`) y las demás quedan **sin pedido** (ya no se borran lógicamente); las ya borradas lógicamente se mantienen. Las filas **RECLAMOS se borran físicamente** (con sus marcas y observaciones, en cascada). En PEDIDOS, `compromiso` toma `fecha_limite` si estaba vacío; «fábrica» se pierde. Se eliminan `area`, `tipo`, `fabrica`, `fecha_limite`, `distribuidor`, `ticket`, `tipo_reclamo`, `finalizado_en` y el enum `PlanificacionTipo`; se agregan `plantilla`, `dia` y `modulos`, el enum `PlantillaPlanificacion` (`TERMOLAMINADO`, `CALIDAD`), `estacion_trabajo.plantilla_planificacion` y el índice `(plantilla, semana_inicio, dia, orden)`. `orden.posicion` se rellena conservando el orden visible anterior (más nuevas primero: la más nueva queda en 0). `down.sql` recrea las columnas y el enum viejos (todas las filas que quedan vuelven como `PEDIDOS` / área `TERMOLAMINADO`, con `fecha_limite = compromiso`, y `n_tw`/`n_orden` desde el pedido si lo tenían); no puede restaurar «fábrica» ni los reclamos, **borra las filas de Calidad** (el modelo viejo no tiene días ni módulos) y quita la columna `plantilla_planificacion` de las estaciones (no toca las estaciones).

### 14. Importador de planificación desde Excel

Rama `feature/planificacion-calidad-cliente-libre`. **Sin cambios en la base ni en la migración.** Carga planificación desde `Planificación DD-MM-AA.xlsx` (plantillas en `plantillas/`), solo para `documentacion.gestionar` (técnica/admin). Son **dos llamadas sin estado**: `previsualizar` interpreta el archivo y **no escribe nada**; `confirmar` recibe las filas ya interpretadas (con las correcciones del usuario), las **revalida de nuevo en el servidor** y las carga **en una sola transacción**. Código en `src/modules/planificacion/importar/`. **Las estaciones de trabajo no intervienen**: ni existencia, ni nombre, ni si están activas.

- **Semana**: sale del **nombre del archivo**: patrón `DD-MM-AA` (también `DD-MM-AAAA`; separadores `-`, `.` o `_`) en cualquier parte del nombre. Cualquier día de la semana vale: se toma su **lunes**. `AA` = `20AA`. Sin fecha válida (por ejemplo `31-02-26`) → `400` («el nombre del archivo debe llevar la fecha DD-MM-AA»).
- **Cada hoja = una planificación**: se asocia por el **nombre de la planificación** (sin distinguir mayúsculas, tildes ni espacios de más): la hoja «Termolaminado» va a `TERMOLAMINADO` y la hoja «Calidad» a `CALIDAD`. La planificación define el formato de la hoja (Termolaminado o Calidad). Una hoja con otro nombre (p. ej. «Corte»), repetida (otra hoja del archivo ya tomó esa planificación: se omite la segunda) o con formato ilegible, se **omite con aviso** (`omitida: true` + `motivo`; «No hay una planificación con ese nombre.» cuando el nombre no coincide) sin frenar las demás.
- **Solo guía el N° TW**: las columnas `NUM ORD` / `NUM ORDEN` se ignoran (la orden sale del pedido). El cliente es texto libre y se importa. Se busca el pedido por N° TW **exacto** (mismas reglas que el alta de una fila: pedido y orden no eliminados, el más reciente si hay varios).
- **Lectura**: los encabezados se ubican **por nombre** (normalizado: mayúsculas, sin tildes, sin espacios dobles), no por posición; se toleran filas en blanco, columnas extra y bloques extra a la derecha (se usa la primera columna que coincide). **Termolaminado**: `CLIENTE`, `NUMERO TEOWIN` (o `NUM TEOWIN`, `N TW`, `N° TW`), `MODELO`, `COLOR`, `COMPROMISO`, `OBSERVACIONES`; el encabezado se busca en las primeras 15 filas. **Calidad**: bloques por día con el título (Lunes ... Sábado, con o sin tilde) en la columna A y los encabezados en la fila siguiente: `CLIENTE`, `NUM TEOWIN`, `MODELO`, `MODULOS`, `OBSERVACIONES`. `COMPROMISO`: fecha de Excel, número de serie de Excel o texto `dd/mm/aaaa` (también `-` y `.`, y `aaaa-mm-dd`); inválido → aviso y queda vacío. `MODULOS`: entero ≥ 0 (también como texto); no numérico, negativo o decimal → aviso y queda vacío. N° TW: siempre texto recortado; un número de Excel se pasa sin decimales (si trae decimales se toma la parte entera y se avisa). Las filas totalmente vacías se ignoran.
- **Estado de cada fila** (`estado`): `INVALIDA` (N° TW vacío —con otros datos en la fila—, con espacios o de más de 40 caracteres; cliente de más de 200; modelo/color de más de 80; observaciones de más de 500: se excluye salvo que se corrija), `DUPLICADA` (mismo N° TW dos veces en la hoja de Termolaminado, o el mismo día en Calidad: se carga **la primera**), `SIN_PEDIDO` (válida, pero ningún pedido tiene ese N° TW) y `OK`. `ya_existe` marca la fila que ya está vigente en esa planificación y semana (Termolaminado: mismo N° TW; Calidad: mismo N° TW **y día**).
- **Semana ya existente**: si la planificación ya tiene filas vigentes en esa semana, `existente` informa cuántas filas, **marcas de estado** y **observaciones de usuarios** vigentes tiene, para que el usuario decida: **`pisar`** (borrado lógico —`eliminado_en`— de las filas vigentes de **esa planificación y esa semana**; se pierden de la vista esas filas, sus marcas y sus observaciones; no toca otras semanas ni otras planificaciones), **`agregar`** (solo las filas que no estén ya: las nuevas van **al final** de su lista, en Calidad al final de su día) o cancelar (no se llama a `confirmar`). La decisión es **por planificación** en la API.
- **Sin pedido**: una sola decisión para todo el lote (`sin_pedido`): `cargar` (las filas quedan **sin pedido asociado** y se pueden asociar después editándolas) o `excluir`.
- **Orden**: el de las filas del archivo (Calidad: por día y, dentro del día, por fila). Con `pisar` la lista nueva empieza en `orden` 0.
- **Revalidación en `confirmar`**: cada fila pasa por las mismas reglas que `POST /planificacion/items` (N° TW sin espacios y de hasta 40, día de lunes a sábado dentro de la semana en Calidad, módulos entero ≥ 0, cliente hasta 200, etc.). Una fila inválida **corta toda la confirmación con `400`** (mensaje con la planificación, el número de fila de la lista y el N° TW; no se escribe nada): el frontend no debe mandar las filas `INVALIDA` ni `DUPLICADA`. Un N° TW repetido dentro de lo que llega se carga una sola vez (la primera) y las demás cuentan como `excluidas`. El pedido se vuelve a buscar por N° TW exacto (no se confía en `pedido_id` del navegador: se ignora).
- **Atomicidad**: toda la confirmación (todas las planificaciones) va en **una transacción** con un bloqueo por planificación (`pg_advisory_xact_lock` en orden fijo: dos importaciones de la misma planificación se serializan); si algo falla, no queda nada a medias (`409`, «no se guardó nada»).
- **Límites y seguridad**: solo `.xlsx` (extensión y firma `PK`; `.xls` y `.xlsm` se rechazan, los macros se ignoran), máximo **5 MB** (`413`), máximo **2000 filas** con datos por archivo (y por confirmación), hasta 30 hojas, un archivo por vez. Se revisa el directorio del zip antes de abrirlo (máximo 100 MB descomprimidos, 2000 componentes). **No se ejecutan fórmulas**: se usa el resultado guardado (sin resultado, la celda cuenta como vacía). El archivo se procesa **en memoria**: su nombre nunca se usa como ruta en disco. Las notas (comentarios) de los encabezados de la plantilla oficial se descartan antes de leer. Un archivo ilegible da `400`.
- Para `POST /planificacion/importar/confirmar` el límite del JSON es de 3 MB (el resto de la API mantiene el de Express, 100 kb); un cuerpo mayor da `413`.

### 15. Termolaminado: piezas por pedido y tope de las planillas

Detalle y decisiones en `diseño.md` §21 (piezas por pedido) y §14.14 (tipos de registro y tope). Código: `src/modules/sync/termolaminado.ts` (funciones puras), `src/modules/ordenes/services/preparar-orden.service.ts` (previsualizar) y `sync-orden.service.ts` (cargar), `src/modules/planillas/tipo-registro.ts`, `validar-planilla.ts` y `services/tope-termolaminado.service.ts`.

**Qué piezas se termolaminan.** Se termolaminan las piezas **cortadas en MDF** (cualquier espesor; no se excluye por el color melamina), **una por fila de despiece**. Excepción: las **patas curvas** (padre directo con familia `PTCPM` o `PTCPT` **y** artículo `P_CURV` o `P_CUR_B`) se cortan en MDF pero **no** se termolaminan; una `PTCPT` con otro artículo (una placa lateral con pata curva) sí. El **ajuste** (un frente en MDF) sí cuenta; un «falso ajuste» (que no es MDF) no. Esto queda guardado en `despiece_tipo.se_termolamina`.

**Conteo por partida.** El texto de la partida del módulo (la «Partida» de TeoWin) nombra las piezas termolaminadas. Se cuenta línea por línea: cada línea que empieza con un número y menciona `TERMOLAMINADO` suma ese número (con o sin el prefijo «COMPOSICIÓN DEL ARTÍCULO:»), salvo (1) las líneas cuyo **color final** (lo que sigue al último « EN ») es **melamina** y (2) las líneas que **empiezan con AJUSTE** (ese ajuste ya está contado como la puerta del mismo módulo). El resultado de una unidad se **multiplica por las unidades de la partida**.

**Aviso de diferencias al cargar la orden.** Por cada módulo se compara lo que dice el despiece con lo que dice la partida. Si **coinciden**, el módulo queda `COINCIDE`. Si **no**, hay que resolverlo, **módulo por módulo, por quien carga la orden**: `DESPIECE` (vale el valor del despiece), `PARTIDA` (vale el de la partida) o `MANUAL` (un entero de 0 o más que escribe esa persona). **Si queda alguno sin resolver, la orden no se carga** (422 con la lista de pendientes y no se escribe nada). Cuando hubo que decidir, se guarda también **quién y cuándo** lo resolvió (`termo_resuelto_por`, `termo_resuelto_en`). `modulo.termo_despiece` y `termo_partida` conservan los dos valores calculados, `termo_cantidad` el resuelto y `termo_origen` cómo se resolvió (`COINCIDE`, `DESPIECE`, `PARTIDA` o `MANUAL`).

**Módulos sin piezas de corte.** Si la partida de un módulo nombra termolaminado pero TeoWin no manda a cortar ninguna pieza de ese módulo (despiece 0 contra partida mayor a 0), el módulo **también se resuelve** como los demás (siempre hay diferencia) y se guarda en `modulo_termo_sin_corte`. **No es un módulo del seguimiento de corte**: no tiene piezas ni estado, no cuenta en `modulosCount` ni afecta los estados. Solo suma al total del pedido.

**Total del pedido.** Es la suma de `termo_cantidad` de sus módulos vigentes más la de sus módulos sin piezas de corte vigentes (`null` si ninguno tiene dato: órdenes cargadas antes de esta función). Es **fijo para las tres planillas** (Lijado, Encolado y PVC) y **solo se cambia eliminando la orden y volviéndola a cargar**.

**Tipos de registro de las planillas** (`planilla_fila.tipo`; en PVC, cada tanda). Al agregar un registro nuevo hay que elegir el tipo; un registro nuevo sin tipo se rechaza (`400`) y uno ya guardado que llega sin tipo conserva el suyo.

| Tipo | Código | Cantidad y otras reglas |
|---|---|---|
| `PEDIDO` | Un pedido **cargado en la app y con piezas a termolaminar** (`400` si no) | Tiene **tope** (ver abajo) |
| `REPROCESO` | Un pedido **cargado en la app** (aunque no tenga termolaminado) | Cantidad libre |
| `RECLAMO` | `HT-` seguido de números (`400` si no) | Cantidad libre |
| `MUESTRAS` | Fijo: `MUESTRA` (no se escribe pedido) | Solo la cantidad de piezas (en PVC además tamaño y mesas; las líneas de la tanda se juntan en una con la suma) |
| `CANTOS` | Código de pedido **libre** | Hora de inicio **y de fin** obligatorias al guardar; **sin** cantidad de piezas ni mesas (se guardan vacías) |
| `ANTERIOR` | Sin verificar | Los registros que ya existían antes de esta función. **No se puede elegir en registros nuevos** (`400`); solo se conserva en filas que ya eran `ANTERIOR`. No descuentan del tope |

Un borrador acepta códigos a medio tipear (no los verifica); al guardar (`GUARDADA`) se verifican todos. El tope, en cambio, también se aplica a los borradores para los pedidos que ya resuelven.

**Contador y tope.** Hay **un contador por planilla** (Lijado, Encolado y PVC se cuentan por separado) y por pedido, y su tope es el total del pedido. Descuentan **todos los registros `PEDIDO`** de esa planilla, sin importar la estación de trabajo, el día ni el color, **también los borradores**. Los `ANTERIOR` (y los demás tipos) no descuentan. El contador **empieza desde cero**: no se importa nada de lo cargado antes. Ejemplo: pedido de 42; el martes se cargan 22 en Lijado, el miércoles quedan 20 en Lijado (Encolado y PVC siguen con 42). Si un guardado se pasa (con lo que ya hay en otras planillas del mismo tipo más lo de esta planilla), responde `409` con un mensaje como «26-02555: quedan 20 de 42, intentaste cargar 25» y los datos de cada exceso (`data`: `codigo`, `total`, `cargado`, `restante`, `intento`). Los guardados que tocan el mismo pedido se serializan con un bloqueo por código de pedido, así dos equipos no pueden pasarse a la vez. Los pedidos sin total (`null` o 0) no tienen tope.

**Casos de validación** (para comprobar a mano contra TeoWin): `SN-00021_002` = 32 piezas (incluye la puerta del módulo 145); `26-02555`: despiece 44 / partida 42 (hay que resolver la diferencia); `G-00283_003`: el cajonero da 2 piezas por módulo; `CR-04344`: 36 / 39.

### 16. MCP: tokens de API y solo lectura

Detalle en `diseño.md` §22.

- **Quién**: admin, tecnica y gerencia (`mcp.usar`). Todo es **solo lectura**, también para el admin: no hay herramientas de carga desde el 2026-12-18. El MCP nunca devuelve PIN, hashes ni archivos (devuelve links a las pantallas) y **nunca consulta TeoWin**.
- **Tokens**: los gestiona solo el admin (`tokens.gestionar`). Siempre vencen (60 días por defecto). Se crean, regeneran (revoca el anterior y crea uno nuevo), extienden, revocan y eliminan (borrado lógico). El secreto se muestra una sola vez.
- **Datos**: las herramientas con filtros usan una ventana de 90 días por defecto (máx. 400), avisan que la app solo conoce lo cargado en ella y respetan los permisos de la pantalla. **`consultar_sql` no**: quien tiene `mcp.usar` lee toda la base salvo lo cerrado, incluidos los importes de las partidas (decisión del usuario, 2026-12-18).
- **`consumo_placas`** replica `cuentaplacas.py` (una placa por página de hoja de corte con orden, material, color y grosor) sobre las hojas de corte cargadas.

---

### 17. Calidad: parte diario de Fin de línea (en producción desde 2026-12-11)

- Una estación marcada «Fin de línea (Calidad)» (`estacion_trabajo.calidad`) completa un parte por día (`calidad_parte`). Sus miembros escanean la etiqueta de despacho del módulo (QR `NEO1` con campos separados por TAB o `|`) o la de una pieza (7 dígitos): el módulo queda **controlado** con fecha, hora y quién (`calidad_control`). **No cambia el estado de corte** de piezas, módulos ni pedidos.
- Un solo control vigente por `pedido_codigo` + `id_escena` (índice único parcial); repetir el escaneo responde `YA_CONTROLADO`. La marca se cancela con motivo (queda registrada).
- Clasificación guardada en el control: catálogo, modelo y terminación (sale de la línea `MODELO` de la partida: `VIDRIO` → Vidrio, `TERMOLAMINADO` → PVC, si no Melamina; placares: modelo del capítulo) y tipo (capítulo). Todo módulo de la app cuenta como módulo, aunque su capítulo sea `ACCESORIOS` (solo entra lo que tiene tablero, o sea lo que se fabrica acá; `diseño.md` §23.19); «accesorio» es solo una marca manual en pedidos fuera de la app. Solo tiene etiqueta lo que está en la modulación: un ID que no es módulo de un pedido cargado → `404 MODULO_NO_EN_PEDIDO`. Código manual: `<pedido> <id>` o `<pedido>/<id>`. Pedido que no está en la app → se registra con los datos del QR y `en_app = false`. Reglas completas: `diseño.md` §23.4 (`src/modules/calidad/clasificar-modulo.ts`, con test).
- Pedido terminado: la app lo propone cuando solo faltan accesorios; el operario confirma (`calidad_pedido_terminado`). Reclamos a mano con `HT-<dígitos>` (`calidad_reclamo`).
- Planillas por estación, como Termolaminado: «Fin de línea» (`estacion_trabajo.calidad`) y «Reclamos» (`estacion_trabajo.reclamos`). **Solo cargan los operarios y encargados de una estación activa con esa planilla, y admin en todas** (sin excepción para `planillas.configurar`); quien tiene `calidad.indicadores` o `planillas.configurar` ve todas en lectura (`puede_cargar` / `puede_cargar_reclamos` en el parte). Permisos `calidad.controlar` (admin, técnica, fábrica, encargado) y `calidad.indicadores` (admin, técnica, gerencia, encargado). Migraciones `20261209120000_calidad_fin_de_linea` y `20261209150000_calidad_reclamos` (con `down.sql`).
- El avance del pedido trae `modulos_lista` (toda la modulación con su control) y `accesorios_grupos` (misma descripción y L/H/P → un grupo con `controlados` de `total`). Reglas: `diseño.md` §23.11.

### 18. Armado: parte diario por escaneo (rama `feature/armado`, 2026-12-17)

- Una estación marcada «Armado» (`estacion_trabajo.armado`) completa un parte por día (`armado_parte`). Sus operarios escanean la etiqueta del módulo (mismo QR y código manual que Calidad): el módulo queda armado (`armado_registro`, tipo `NORMAL`, «Pedido» en pantalla). **No bloquea** ni cambia el estado de corte ni el de Calidad.
- Otros tipos: `REPROCESO` (piezas del despiece del módulo, `armado_registro_pieza`), `RECLAMO` (`HT-<dígitos>`, módulos aparte en `armado_registro_modulo`, opcionalmente traídos de un pedido de recorte de TeoWin) y `OTRO` (horas y observación). Reprocesos y reclamos no suman a los armados del día.
- Clasificación por columna del parte (`tipo_armado`) y cajones del módulo: `diseño.md` §24.3–24.4 (lógica pura con test en `src/modules/armado/`).
- Permiso `armado.controlar` (admin, técnica, fábrica, encargado); carga solo el operario de una estación activa con `armado`, y admin en todas. Indicadores con `calidad.indicadores`. Historial 24 h: `GET /api/armado/mis-registros`.
- Al previsualizar una orden se avisa de los módulos cuya partida dice otra cantidad de cajones que el despiece; no bloquea y, sin elegir, vale el despiece (`diseño.md` §24.4).
- Migración `20261215120000_armado` (aditiva, con `down.sql`). Contrato completo de `/api/armado`: `diseño.md` §24.8.

## Documentación de la API

Todas las respuestas tienen esta forma:

```json
{ "status": "success" | "fail" | "error", "message": "opcional", "data": /* lo que sea, o null */ }
```

- `success`: todo bien.
- `fail`: error del que pidió (datos inválidos, no encontrado, duplicado). Código HTTP 4xx.
- `error`: error nuestro/del servidor. Código HTTP 5xx.

Base URL en desarrollo: `http://localhost:4000/api`

**Autenticación**: todas las rutas salvo `GET /health` y `POST /auth/login` requieren `Authorization: Bearer <token>`. Sin sesión válida responden `401`; sin el permiso de la ruta, `403` (`"No tenés permiso para realizar esta acción."`). El permiso que exige cada ruta es el de la regla 9: lectura de producción (`produccion.ver`) en los `GET` de órdenes, pedidos y módulos; `ordenes.gestionar` en `POST`/`DELETE`/`archivar`/`desarchivar` de órdenes; `piezas.marcar` en las tres rutas de piezas; `documentacion.ver` en los `GET` de documentación y anotaciones; `documentacion.gestionar` en subir y eliminar archivos; `documentacion.anotar` en `POST` de anotaciones y `documentacion.anotaciones.eliminar` en su `DELETE`.

### Autenticación

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `POST /auth/login` | Inicia sesión con el PIN (ruta pública) | body: `{ "pin": "123456" }` → `data`: `{ token, expiraEnSegundos, usuario }` (`usuario` igual que `/auth/me`). Errores: `400` (PIN no numérico), `401` (PIN incorrecto o usuario inactivo), `429` (demasiados intentos) |
| `GET /auth/me` | Quién es el usuario de la sesión y qué puede hacer | `data`: `{ id, nombre, apellido, rol, permisos: string[], planillas: ("LIJADO"\|"ENCOLADO"\|"PVC")[], estaciones: [{ id, nombre, planillas, estado_id }] }` (solo estaciones activas) |

### Usuarios

Permiso `usuarios.gestionar` (regla 12).

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /usuarios` | Lista los usuarios (activos primero). Técnica no ve los admin | `data`: array de `{ id, nombre, apellido, rol, activo, pin, ultimo_acceso (ISO \| null), estaciones: [{ id, nombre, activa }] }` |
| `POST /usuarios` | Alta | body: `{ nombre, apellido, pin, rol: "fabrica"\|"encargado"\|"tecnica"\|"gerencia"\|"admin", estaciones_ids?: string[] }` → `201`, `data`: el usuario. `400` (validación o estación inexistente), `403` (rol `admin`: nadie crea admins desde la app), `409` (PIN en uso o nombre+apellido repetido) |
| `PATCH /usuarios/:id` | Edición parcial | body: `{ nombre?, apellido?, pin?, rol?, activo?, estaciones_ids? }` (`estaciones_ids` reemplaza) → `data`: el usuario. `400` (validación, desactivarse a sí mismo), `403` (técnica edita a un admin o deja a alguien admin), `404`, `409` |

### Estaciones de trabajo

Permiso `planillas.configurar` (regla 12).

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /estaciones-trabajo` | Lista las estaciones (activas primero) | `data`: array de `{ id, nombre, activa, planillas: ("LIJADO"\|"ENCOLADO"\|"PVC")[], estado_id \| null, plantilla_planificacion (la planificación asignada): "TERMOLAMINADO" \| "CALIDAD" \| null, usuarios: [{ id, nombre, apellido, rol, activo }] }` (técnica no ve usuarios admin) |
| `POST /estaciones-trabajo` | Alta | body: `{ nombre, planillas?: [], estado_id?: string \| null, plantilla_planificacion?: "TERMOLAMINADO" \| "CALIDAD" \| null }` → `201`, `data`: la estación. `400` (validación, estado inexistente), `409` (nombre repetido sin distinguir mayúsculas) |
| `PATCH /estaciones-trabajo/:id` | Edición parcial | body: `{ nombre?, planillas?, estado_id?, plantilla_planificacion?, activa?, usuarios_ids? }` (`planillas` y `usuarios_ids` reemplazan; `plantilla_planificacion` = planificación asignada, varias estaciones pueden compartirla: `400` si no es `TERMOLAMINADO`, `CALIDAD` ni `null`) → `data`: la estación. `400`, `403` (técnica asigna un admin), `404`, `409` |

### Salud del servidor

`GET /health` → `{ "ok": true }`. Para chequear que el backend está vivo.

### Órdenes

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /ordenes` | Lista las órdenes vigentes **no archivadas**, en el orden de la cartera (`orden.posicion`, regla 13; las nuevas van al final). `?archivadas=true` devuelve solo las archivadas | `data`: array de `{ id, codigoOrdenFabricacion, numeroOrdenCustom, descripcion, estado, creado_en, archivada_en, pedidosCount, codigosPedido }` (`codigosPedido`: códigos de pedido de la orden, para que el listado busque por pedido) |
| `POST /ordenes/previsualizar` | **No escribe nada.** Lee TeoWin y devuelve lo que se cargaría, con el termolaminado de cada módulo según el despiece y según la partida (`ordenes.gestionar`) | body: `{ "codigoOrdenFabricacion": 263500002 }` → `data`: `{ codigoOrdenFabricacion, numeroOrdenCustom, descripcion, hayDiferencias, pedidos: [{ codigo_pedido, referencia, nombreComercial, termo_despiece, termo_partida, coincide, modulos: [{ pedido, modulo_id, descripcion, termo_despiece, termo_partida, coincide }], modulos_sin_piezas: [{ pedido, modulo_id, descripcion, termo_despiece: 0, termo_partida, coincide: false }] }] }`. `modulos` trae **todos** los módulos con piezas de corte (`coincide` dice cuáles hay que resolver); `modulos_sin_piezas` son los que no tienen piezas de corte (todos hay que resolverlos). Además `modulos_ocultos_3d: [{ pedido, modulo_id, descripcion, articulo }]` (a nivel de orden) lista los módulos que son artículos ocultos en 3D en TeoWin (no los despieza ni los corta; solo informativo, no cambia `coincide`) y `modulos`/`modulos_sin_piezas` suman `oculto_3d: boolean`. Errores: `404` (no existe en TeoWin), `409` (ya cargada), `422` (sin piezas de corte), `502` (no se pudieron leer las partidas) |
| `POST /ordenes` | Sincroniza una orden nueva desde TeoWin (`ordenes.gestionar`). El servidor recalcula todo; las resoluciones solo dicen qué hacer con las diferencias | body: `{ "codigoOrdenFabricacion": 263500002, "resoluciones": [{ "pedido": "26-02149", "modulo_id": 38, "origen": "DESPIECE" \| "PARTIDA" \| "MANUAL", "cantidad": 3 }] }` (`resoluciones` es opcional si no hay diferencias; `cantidad` solo se usa con `MANUAL`: entero de 0 o más; con `DESPIECE` y `PARTIDA` se ignora) → `201`, `data`: la orden creada. Errores: `400` (resolución repetida, módulo que no es de la orden o cantidad manual inválida), `404` (no existe en TeoWin), `409` (ya activa), `422` (sin piezas de corte, **o módulos con diferencia sin resolver**: `data.pendientes` = `[{ pedido, modulo_id, descripcion, termo_despiece, termo_partida }]`, y no se escribe nada), `502` (no se pudieron leer las partidas) |
| `GET /ordenes/:id` | Detalle de una orden | `data`: mismo shape que en la lista |
| `GET /ordenes/:id/pedidos` | Pedidos de esa orden | `data`: array de `{ id, codigo_pedido, referencia, nombreComercial, estado, modulosCount, lineas, termo_total, modulos_sin_corte }`. `termo_total`: piezas a termolaminar del pedido (`null` en órdenes cargadas antes de esta función). `modulos_sin_corte`: `[{ id, modulo_id, descripcion, termo_despiece, termo_partida, termo_cantidad, termo_origen, termo_resuelto_por, termo_resuelto_en }]` (ya incluidos en `termo_total`; no cuentan en `modulosCount`) |
| `PUT /ordenes/reordenar` | Reordena la cartera (`ordenes.gestionar`): reubica entre sí las órdenes de `ids` (lo visible con el filtro por línea, o las archivadas), conservando los lugares que ocupaban | body: `{ "ids": ["uuid", ...] }` en el orden nuevo → `204` sin cuerpo. `400` (ids vacío, repetidos, mal formados, o alguna orden no existe / está eliminada), `403` |
| `PATCH /ordenes/:id/archivar` | Archiva la orden (regla 7) | `data`: la orden |
| `PATCH /ordenes/:id/desarchivar` | Desarchiva la orden | `data`: la orden |
| `DELETE /ordenes/:id` | Elimina la orden con soft delete en cascada (regla 6). `404` si no existe o ya está eliminada | `data`: la orden (con `estado: "ELIMINADO"`) |

### Pedidos

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /pedidos/:id` | Detalle de un pedido | `data`: los campos del pedido (con `termo_total` y `modulos_sin_corte`, como en `GET /ordenes/:id/pedidos`) + `orden: { id, numeroOrdenCustom, descripcion }` |
| `GET /pedidos/:id/modulos` | Módulos de ese pedido | `data`: array de `{ id, idEscena, descripcion, estado, despieceTiposCount, termo_cantidad, termo_origen, termo_despiece, termo_partida, termo_resuelto_por, termo_resuelto_en }` (los `termo_*` son `null` en órdenes cargadas antes de esta función; `termo_origen`: `COINCIDE`, `DESPIECE`, `PARTIDA` o `MANUAL`; quién y cuándo resolvió solo si hubo diferencia) |

### Módulos

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /modulos/:id` | Detalle de un módulo | `data`: los campos del módulo (incluidos los `termo_*` de arriba) + `pedido: { id, codigo_pedido, nombreComercial }` + `orden: { id, numeroOrdenCustom }` |
| `GET /modulos/:id/piezas` | Piezas físicas de ese módulo | `data`: array de `{ id, idUnico, familia, articulo, color, descripcion, medida1, medida2, estado, escaneado_en }` |

### Hojas de corte (por orden)

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /ordenes/:ordenId/hojas-corte` | Lista las hojas de la orden (sin el archivo) | `data`: array de `{ id, orden_id, nombre, nombre_archivo, tamano, creado_en }` |
| `POST /ordenes/:ordenId/hojas-corte?nombre=...&archivo=...` | Sube una hoja. **Body: el PDF crudo** con `Content-Type: application/pdf` (no JSON) | `data`: la hoja creada. `400` (no es PDF / falta nombre), `404` (orden), `413` (más de 40 MB), `415` (no es `application/pdf`) |
| `GET /hojas-corte/:id/archivo` | Devuelve el PDF (`inline`) | binario `application/pdf` |
| `DELETE /hojas-corte/:id` | Borrado lógico | `data: null` |
| `GET /hojas-corte/:id/anotaciones` | Anotaciones vigentes de la hoja | `data`: array de `{ id, hoja_corte_id, pagina, tipo, datos, creado_en }` |
| `POST /hojas-corte/:id/anotaciones` | Crea una anotación (regla 8) | body JSON: `{ tipo, pagina, datos }` → `data`: la anotación. `400` si no valida |
| `DELETE /hojas-corte/:id/anotaciones/:anotacionId` | Borrado lógico de una anotación | `data: null` |

### Documentos de un pedido

Mismo esquema que las hojas de corte, colgando del pedido.

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /pedidos/:pedidoId/documentos` | Lista los documentos del pedido (sin el archivo) | `data`: array de `{ id, pedido_id, tipo, nombre, nombre_archivo, tamano, creado_en }` |
| `POST /pedidos/:pedidoId/documentos?tipo=...&archivo=...&nombre=...` | Sube un PDF. `tipo` es obligatorio (uno de `DocumentoPedidoTipo`); `nombre` es opcional (por defecto, la etiqueta del tipo). Body: PDF crudo, `Content-Type: application/pdf` | `data`: el documento creado |
| `GET /documentos-pedido/:id/archivo` · `DELETE /documentos-pedido/:id` | Descargar / borrado lógico | igual que en hojas de corte |
| `GET`/`POST /documentos-pedido/:id/anotaciones` · `DELETE /documentos-pedido/:id/anotaciones/:anotacionId` | Anotaciones del documento | mismo contrato (campo `documento_pedido_id`) |

### Planos de un pedido

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /pedidos/:pedidoId/planos` | Lista los planos (sin el archivo) | `data`: array de `{ id, pedido_id, nombre, nombre_archivo, mime, tamano, creado_en, modulo: { id, idEscena, descripcion } \| null }` |
| `POST /pedidos/:pedidoId/planos?nombre=...&archivo=...&moduloId=...` | Sube un plano. `nombre` obligatorio; `moduloId` opcional (UUID de un módulo **de ese pedido**). Body: el archivo crudo con su `Content-Type` (`image/jpeg`, `image/png`, `image/webp` o `application/pdf`) | `data`: el plano. `400` (la firma no coincide / módulo de otro pedido), `415` (formato no soportado) |
| `GET /planos-pedido/:id/archivo` · `DELETE /planos-pedido/:id` | Descargar (con su `Content-Type`) / borrado lógico | |
| `GET`/`POST /planos-pedido/:id/anotaciones` · `DELETE /planos-pedido/:id/anotaciones/:anotacionId` | Anotaciones del plano (una imagen es un documento de una sola página) | mismo contrato (campo `plano_pedido_id`) |

### Escenas 3D de un pedido

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /pedidos/:pedidoId/escenas` | Lista las escenas del pedido (sin el archivo ni la geometría) | `data`: array de `{ id, pedido_id, nombre, nombre_archivo, tamano, creado_en }` |
| `POST /pedidos/:pedidoId/escenas?nombre=...&archivo=...` | Sube e interpreta un `.3d` (regla 10). **Body: el archivo crudo** con `Content-Type: application/x-teowin-3d` | `data`: la escena creada. `400` (no es un `.3d`), `404` (pedido), `413` (más de 40 MB), `415` (falta el body), `422` (sin muebles ni paredes) |
| `GET /escenas-pedido/:id/escena` | Geometría interpretada para el visor | `data`: `{ nombre, escena: { version, cabecera, modulos[], cajas[], paredes[], suelo[], sinResolver[] } }` |
| `DELETE /escenas-pedido/:id` | Borrado lógico | `data: null` |

### Texturas de escenas 3D

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /texturas-3d/:catalogo/:material` | Imagen de la textura del material en ese catálogo (`documentacion.ver`). La copia desde la carpeta de TeoWin la primera vez | binario `image/jpeg` o `image/png`. `404` si no existe |
| `POST /texturas-3d/:catalogo/:material` | Alta o reemplazo manual (`documentacion.gestionar`). **Body: la imagen cruda** (`image/jpeg` o `image/png`, máx. 8 MB, se verifica la firma) | `data`: `{ clave, tamano }` |

### Planillas de Termolaminado

Todas bajo `/api/planillas`. `:planilla` es `lijado`, `encolado` o `pvc` (el tipo); `:estacionTrabajoId` es el UUID de la estación; `fecha`, `AAAA-MM-DD`.

| Método y ruta | Permiso | Qué hace |
|---|---|---|
| `GET /planillas/dia/:estacionTrabajoId/:planilla/:fecha` | `planillas.ver` (+ miembro activo de la estación o `planillas.configurar`) | La planilla de ese día con filas, fotos (metadatos), versiones y operarios (ver regla 11); si todavía no existe, la planilla «virtual» con la preselección (`id: null`) |
| `PUT /planillas/dia/:estacionTrabajoId/:planilla/:fecha` | `planillas.completar` (+ miembro activo o `planillas.configurar`) | Crea o actualiza con `{ estado: "BORRADOR" \| "GUARDADA", operarios: [usuario_id], filas: [{ id?, tipo, hora_inicio, hora_fin, pedido_codigo, cantidad_piezas, observaciones, ... }], version? }`. `version` (opcional) es el `actualizado_en` de la planilla tal como la cargó el cliente (`null` si no existía): si ya no coincide, `409` con `data: { motivo: "PLANILLA_DESACTUALIZADA" }` y no se escribe nada; ausente = sin control (clientes viejos). La respuesta trae el `actualizado_en` nuevo. En **PVC** cada fila es una tanda: `{ id?, tipo, hora_inicio, hora_fin, mesa_tamano: "CHICA"\|"GRANDE", mesa_cantidad, colores, colocacion_pvc, perfilado, observaciones, pedidos: [{ id?, pedido_codigo, cantidad_piezas }] }` (Lijado/Encolado ignoran `pedidos` y `mesa_*`). Cada fila de la respuesta suma `mesa_tamano`, `mesa_cantidad` y `pedidos: [{ id, orden, pedido_codigo, pedido_id, cantidad_piezas }]`. Responde la planilla completa. `tipo`: `PEDIDO`, `REPROCESO`, `RECLAMO`, `MUESTRAS` o `CANTOS` (obligatorio en filas nuevas; `ANTERIOR` solo en filas que ya lo eran; regla 15). Cada fila de la respuesta suma `tipo`. `400` (datos u operarios inválidos, tipo faltante o inválido, código que no corresponde al tipo; el mensaje empieza con «Fila N»), `403`, `404`, `409` (una guardada no vuelve a borrador; estación inactiva; carrera al crear; **tope por pedido superado**, con `data` = excesos; **planilla desactualizada**, `data.motivo = "PLANILLA_DESACTUALIZADA"`) |
| `GET /planillas/:id` · `GET /planillas/versiones/:id` | `planillas.ver` | Detalle de una planilla / una versión previa (`datos`) |
| `GET /planillas/registros?desde&hasta&estacion&estacion_trabajo_id&estado&pedido` | `planillas.ver` (+ solo sus estaciones si es `fabrica`) | Tabla cruda: una fila por registro con `tipo`, `estacion_trabajo {id, nombre}`, `fotos` (cantidad) y `versiones`; `estacion` es el tipo. En PVC, una fila por (tanda, pedido) con `fila_id`, `mesa_tamano`, `mesa_cantidad` y `piezas_tanda`. Por defecto, los últimos 30 días |
| `GET /planillas/indicadores?desde&hasta` | `planillas.indicadores` | Por estación (`dias`, `registros`, `pedidos`, `piezas` de todos los tipos y borradores, `porTipo` con las 6 claves `{ registros, piezas }`, `registros_sin_hora`), por día y estado de los pedidos del período. `minutos`, `piezasPorHora` y `mesas_por_hora` cuentan solo registros con hora de inicio y de fin; `pedidos` por estación cuenta códigos de registros PEDIDO, REPROCESO o ANTERIOR. `pedidos: { total, completos, enProceso, sinTotal, detalle }` (códigos PEDIDO o REPROCESO del rango; «completo» = lo cargado como PEDIDO llega al total en las tres planillas). PVC suma `mesas_chicas`, `mesas_grandes` y `mesas_por_hora` (tiempo una vez por tanda) y la raíz trae `mesasPorDia: [{ fecha, chicas, grandes }]` |
| `GET /planillas/trazabilidad?pedido=` | `planillas.ver` | Recorrido de un pedido por los tres tipos de planilla, con `total` de termolaminado (`null` si no hay dato) y, por estación, `registros`, `piezas`, `minutos`, `cargado` (registros PEDIDO, borradores incluidos) y `faltan`; más `completo` y `siguiente` (cada registro con su `tipo` y su `estacion_trabajo`; en PVC, las piezas del pedido y el tiempo y las fotos de la tanda completa, con `mesa_tamano` y `mesa_cantidad`) |
| `GET /planillas/pedidos-termolaminado?estacion=&planilla_id=&q=&limite=` | `planillas.ver` (+ tipo visible para el usuario, si no `403`) | Pedidos para un registro `PEDIDO` de esa planilla: pedidos cargados en la app con total de termolaminado mayor a 0. `estacion` es el tipo (`LIJADO`, `ENCOLADO` o `PVC`); `planilla_id` (opcional) deja afuera lo ya guardado de esa planilla (la que se está editando); `q` filtra por código; `limite` hasta 100 (por defecto 30). `data`: `[{ codigo_pedido, referencia, total, cargado, restante }]`, primero los que todavía tienen `restante` |
| `GET /planillas/pedidos-termolaminado/:codigo?estacion=&planilla_id=` | `planillas.ver` | Lo mismo para un solo pedido. `404` si no está cargado en la app o no tiene piezas a termolaminar |
| `GET /planillas/pedidos-vigentes?q=` | `planillas.ver` | Pedidos cargados en la app (para un registro `REPROCESO`), tengan o no termolaminado; `q` de 2 o más caracteres (con menos, lista vacía). `data`: `[{ codigo_pedido, referencia, total_termolaminado }]` (`total_termolaminado` es `null` si no hay dato) |
| `GET /planillas/pedidos-vigentes/:codigo` | `planillas.ver` | Lo mismo para un solo pedido; `404` si no está cargado |
| `GET /planillas/pedidos-sugeridos?q=` · `GET /planillas/colores` | `planillas.ver` | Autocompletado de N° de pedido y de códigos de color |
| `GET`/`PUT /planillas/estados` | `planillas.configurar` | Catálogo de estados de producción: `{ estados: [{ id?, nombre, color? (#rrggbb) }] }`. Respuesta: `[{ id, nombre, color, estaciones, usuarios, marcas }]` (`estaciones`: cuántas estaciones de trabajo lo tienen, el contador de usos; `usuarios` = `estaciones`, solo por compatibilidad). `409` si se quita uno asignado a estaciones o con marcas |

| `POST /planillas/filas/:filaId/fotos` | `planillas.completar` | **Body: la imagen cruda** (`image/jpeg`, `png` o `webp`). Solo filas de PVC. `201`: `{ id, mime, tamano, creado_en }` |
| `GET`/`DELETE /planillas/fotos/:fotoId` | `planillas.ver` / `planillas.completar` | Imagen / borrado lógico |

(`GET`/`PUT /planillas/accesos` y `GET /planillas/operarios` se quitaron: ahora son `/estaciones-trabajo` y el bloque `operarios` de la planilla.)

### Planificaciones semanales (reglas 13 y 14)

Los errores de validación salen como `400` con el primer mensaje (`campo: mensaje`). Todas las respuestas van en `{ status, data }`.

| Método y ruta | Permiso | Qué hace |
|---|---|---|
| `GET /planificacion/planificaciones` | `documentacion.ver` | Las planificaciones que el usuario puede elegir (admin, técnica, gerencia y encargado: todas; fábrica: las asignadas a sus estaciones activas, sin repetir): `data`: `[{ clave: "TERMOLAMINADO" \| "CALIDAD", nombre: "Termolaminado" \| "Calidad" }]`, en el orden del catálogo. Reemplaza a la vieja `GET /planificacion/estaciones` (quitada: `404`) |
| `GET /planificacion?plantilla=<clave>&semana=AAAA-MM-DD` | `documentacion.ver` | La semana de esa planificación (por defecto la actual y la primera planificación visible; la fecha se normaliza a su lunes): `{ planificacion: { clave, nombre }, semana_inicio, semanas[], estados[], mi_estado, mis_estados[], items[] }`. `semanas`: las semanas de esa planificación con filas (hasta 30). `items` vienen por `orden` (Calidad: por día y luego `orden`). `400` `plantilla` fuera del catálogo, `403` planificación que no ve, `404` sin `plantilla` y sin planificaciones visibles |
| `GET /planificacion/pedidos?q=&limit=20` | `documentacion.gestionar` | Pedidos para el buscador del N° TW: `[{ pedido_id, codigo_pedido, referencia, orden_id, n_orden }]`. `q` busca en `codigo_pedido` (contiene, sin distinguir mayúsculas); solo pedidos y órdenes no eliminados. Sin `q` devuelve los más recientes. `limit` 1 a 50 (por defecto 20) |
| `GET /planificacion/pedido?n_tw=` | `documentacion.gestionar` | Valida un N° TW tipeado (coincidencia **exacta**; pedido y orden no eliminados): `{ pedido_id, codigo_pedido, referencia, orden_id, n_orden }` o `null` si no existe (también con `n_tw` vacío) |
| `GET /planificacion/buscar?plantilla=<clave>&q=` | `documentacion.ver` | Dónde está un N° TW en esa planificación: `[{ item_id, semana_inicio, dia \| null, n_tw, cliente, sin_pedido }]` (filas vigentes cuyo `n_tw` contiene `q`, tengan o no pedido; semana más reciente primero, y dentro de la semana por día y `orden`; hasta 50). `q` vacío da `[]`. `plantilla` es obligatoria (`400`); mismas reglas de acceso (`403` si no la ve) |
| `POST /planificacion/items` · `PUT /planificacion/items/:id` · `DELETE /planificacion/items/:id` | `documentacion.gestionar` | Alta (`201`), edición (`200`) y baja lógica de una fila. Body de alta y edición: `{ plantilla, semana, dia?, n_tw, pedido_id?, cliente, modelo?, color?, compromiso?, modulos?, observaciones? }` (`semana` y `dia` en `AAAA-MM-DD`; `n_tw` obligatorio salvo que venga `pedido_id`; el resto opcional). Termolaminado usa modelo, color, compromiso y observaciones; Calidad usa `dia` (obligatorio, lunes a sábado de la semana), modelo, `modulos` y observaciones; lo que no corresponde a la planificación se ignora, y las claves de los reclamos viejos también. Reglas del N° TW y del pedido asociado: ver la regla 13. `400` (validación, `plantilla` ausente o fuera del catálogo), `404` fila inexistente. Devuelve la fila |
| `PUT /planificacion/reordenar` | `documentacion.gestionar` | Body `{ plantilla, semana, dia?, ids }` → `204`. `ids` = exactamente las filas vigentes de esa planificación + semana (+ `dia`, obligatorio en Calidad) en el orden nuevo (`400` si no coincide, hay repetidas, falta `dia` en Calidad o falta / es inválida la `plantilla`) |
| `PUT /planificacion/items/:id/marca` | `documentacion.ver` + estación con estado | `{ marcado: true \| false, estado_id?: uuid }`: marca o quita uno de los estados de las estaciones del usuario en la fila (no depende de la planificación mirada). `estado_id` es obligatorio si tiene más de uno (`400`); `403` si ninguna de sus estaciones tiene estado o si `estado_id` no es de sus estaciones |
| `POST /planificacion/items/:id/observaciones` | `documentacion.ver` | `{ texto }` (1 a 500 caracteres, se recorta): agrega una observación del usuario a la fila; queda firmada con su nombre (`autor`). Devuelve la fila completa. `404` si la fila no existe. |
| `PUT /planificacion/observaciones/:id` | `documentacion.ver` (solo la propia) | `{ texto }`: edita una observación **propia** (`403` si es de otro, `404` si está borrada); el historial guarda cada versión. Devuelve la fila. |
| `DELETE /planificacion/observaciones/:id` | `documentacion.ver` (la propia) o `documentacion.gestionar` (cualquiera) | Borrado lógico (`eliminado_en`, `eliminado_por`); `403` si es ajena y el usuario no gestiona. Devuelve la fila. |
| `POST /planificacion/importar/previsualizar` | `documentacion.gestionar` | **No escribe nada.** `multipart/form-data` con el `.xlsx` en el campo `archivo` (un solo archivo, hasta 5 MB). La semana sale del nombre del archivo (regla 14). Devuelve `{ archivo, semana_inicio, hojas: [{ nombre_hoja, planificacion: { clave, nombre } \| null, omitida, motivo?, existente: { filas, marcas, observaciones }, filas: [{ clave, fila_excel, dia \| null, cliente, n_tw, modelo, color, compromiso, modulos, observaciones, pedido: { pedido_id, n_orden } \| null, estado: "OK" \| "SIN_PEDIDO" \| "DUPLICADA" \| "INVALIDA", avisos[], ya_existe }], avisos? }], avisos[] }`. `400` (nombre sin fecha válida, no es `.xlsx`, ilegible, más de 2000 filas, falta el campo `archivo`, no es multipart, más de un archivo), `413` (más de 5 MB) |
| `POST /planificacion/importar/confirmar` | `documentacion.gestionar` | JSON `{ semana: "AAAA-MM-DD", sin_pedido: "cargar" \| "excluir", hojas: [{ plantilla, modo: "pisar" \| "agregar", filas: [{ dia?, cliente, n_tw, modelo?, color?, compromiso?, modulos?, observaciones? }] }] }`. Revalida todo, aplica `sin_pedido` y `modo` por planificación y carga en **una transacción**. Devuelve `{ semana_inicio, planificaciones: [{ clave, nombre, cargadas, sin_pedido, excluidas, ya_existentes_omitidas, quitadas, avisos[] }] }` (`cargadas` = filas insertadas; `sin_pedido` = cuántas de ellas quedaron sin pedido; `excluidas` = repetidas o sin pedido con `excluir`; `quitadas` = filas anteriores borradas con `pisar`). `400` (fila o `plantilla` inválida, dos hojas de la misma planificación, más de 2000 filas), `409` (falló el guardado: no se guardó nada), `413` (cuerpo de más de 3 MB) |

Cada fila (`items[]`) trae: `id, plantilla, semana_inicio, dia` (`AAAA-MM-DD` o `null`, solo Calidad)`, pedido_id, orden_id, sin_pedido` (bool)`, n_tw, n_orden` (de la orden si hay pedido; si no, el texto guardado o `null`)`, cliente, modelo, color, compromiso, modulos` (`null` en Termolaminado)`, observaciones, orden, marcas[], comentarios[]`. Ya no existen `tipo`, `codigo_pedido`, `finalizado_en`, `distribuidor`, `ticket`, `tipo_reclamo`, `fabrica` ni `fecha_limite`. `marcas[]`: `{ estado_id, estado, color, marcado_por, marcado_en }`. `comentarios[]`: `{ id, usuario_id, autor, texto, creado_en, editado_en, eliminado_en, eliminado_por, puede_editar, puede_borrar, historial[{ id, accion: CREADA|EDITADA|ELIMINADA, texto, por, en }] }`; incluye las borradas (con `eliminado_en`) para el historial, y `puede_editar` / `puede_borrar` los calcula el backend para quien pregunta. La observación de técnica (`observaciones` de la fila) no cambia.

### Piezas

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `POST /piezas/escanear` | El operario escaneó un código de barras — marca la pieza `CORTADA` y dispara la cascada | body: `{ "idUnico": "2195136" }` (string de **exactamente 7 dígitos**) → `data`: resumen (ver abajo). Errores: `400` (formato inválido), `404` (código no existe), `410` (la pieza pertenece a una orden descartada) |
| `PATCH /piezas/:id/confirmar` | Confirmación manual (Vista 4) — mismo efecto que escanear, pero por `id` propio en vez de código de barras | `data`: mismo resumen que el escaneo |
| `PATCH /piezas/:id/pendiente` | Deshace el corte: `CORTADA` → `PENDIENTE` y limpia `escaneado_en`; recalcula módulo, pedido y orden (regla 2). `410` si la pieza pertenece a una orden eliminada | `data`: `{ id, estado, modulo_id }` |

El **resumen** que devuelven `escanear` y `confirmar` (para mostrar en pantalla qué se acaba de marcar). `yaEscaneada` es `true` si la pieza ya estaba `CORTADA` antes de este llamado (regla 5):

```json
{
  "yaEscaneada": false,
  "pieza":  { "id": "05eeafec-874b-411e-9291-efc1bfab393b", "idUnico": 2200984, "familia": "PZA", "articulo": "F", "color": "FGG", "descripcion": "...", "medida1": "2310", "medida2": "1083" },
  "modulo": { "id": "15473367-afba-4c76-a547-9f107b58036e", "idEscena": 12, "descripcion": "VESTIDOR NEO 2200 PROF. 345 - 2 MÓDULOS" },
  "pedido": { "id": "596f87b8-cb0b-4022-8562-4a593419460b", "codigo_pedido": "26-02473", "referencia": "Ed.Torre Zeus-7A Vestidor" },
  "orden":  { "id": "d6f1a8ff-b734-42b3-a86f-5c4879af4508", "numeroOrdenCustom": "263502" }
}
```

Nota: `id` es siempre UUID (identidad interna de esta base); `idUnico` sigue siendo el número que trae la etiqueta de TeoWin (dato de negocio, no cambia con esta migración).

### Tokens de API del MCP (`/tokens-api`)

Todo con `tokens.gestionar` (admin). Detalle en `diseño.md` §22.3.

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `GET /tokens-api` | Tokens no eliminados (activos primero) | `data`: `[{ id, nombre, prefijo, usuario: { id, nombre_completo, rol }, creado_en, creado_por_nombre, vence_en, ultimo_uso_en, revocado_en, estado }]`; `estado`: `ACTIVO`, `VENCIDO` o `REVOCADO` |
| `GET /tokens-api/usuarios` | Usuarios activos cuyo rol tiene `mcp.usar` (el selector del alta) | `data`: `[{ id, nombre_completo, rol }]` |
| `POST /tokens-api` | Crea un token | body `{ usuario_id, nombre (1 a 60), dias? (1 a 365, por defecto 60) }` → `201`, `data`: `{ token, secreto }` (el `secreto` se devuelve **solo esta vez**). `400` si el usuario no existe, está inactivo o su rol no tiene `mcp.usar` |
| `POST /tokens-api/:id/regenerar` | Revoca el token y crea uno nuevo (mismo usuario y nombre) | body `{ dias? }` → `201`, `data`: `{ token, secreto }` |
| `PATCH /tokens-api/:id` | Cambia el vencimiento (extender o acortar) | body `{ vence_en }` (ISO, entre dentro de 1 hora y 365 días) → `data`: el token. `400` (fecha fuera de rango), `409` (el token está revocado) |
| `POST /tokens-api/:id/revocar` | Revoca (idempotente) | `data`: el token |
| `DELETE /tokens-api/:id` | Borrado lógico; si estaba activo, también lo revoca | `data`: `null` |

Un token que no existe o ya fue eliminado da `404`.

### MCP (`/api/mcp`)

Se autentica con `Authorization: Bearer nst_...` (token de API), **no** con la sesión de PIN. Está montado antes de `autenticar`. Sin token o con uno inválido, vencido o revocado: `401` («Token del MCP inválido, vencido o revocado. Pedile uno nuevo al administrador.»). Detalle en `diseño.md` §22.4 y §22.5.

| Método y ruta | Qué hace | Body / respuesta |
|---|---|---|
| `POST /api/mcp` | Endpoint MCP (Streamable HTTP, sin estado, respuesta JSON). Cada request arma el servidor con las herramientas que el usuario puede usar | Mensajes JSON-RPC del protocolo MCP (`initialize`, `tools/list`, `tools/call`). Un error de herramienta vuelve con `isError: true` y su mensaje. Límites: 120 llamadas por minuto por token, 30 s por herramienta, 200 KB de respuesta |
| `GET /api/mcp`, `DELETE /api/mcp` | No se usan (modo sin estado) | `405` |

Herramientas (nombre: permisos, además de `mcp.usar`): `buscar_ordenes`, `detalle_orden`, `detalle_pedido`, `detalle_modulo`, `buscar_pedidos` (el color o acabado se busca en la partida del módulo) e `identificar_aluminio` (modulación vidriada y Bajo Aluminio con el criterio del programa IdentificadorMA, ver `diseño.md` §22.5) (`produccion.ver`); `faltantes_documentacion` y `consumo_placas` (`produccion.ver` y `documentacion.ver`); `avance_termolaminado` y `registros_planilla` (`planillas.ver`); `indicadores_planillas` (`planillas.indicadores`); `planificacion` (`documentacion.ver`); y `esquema_base` y `consultar_sql`, sin permiso extra (consultas SQL de solo lectura; `503` si falta `MCP_DATABASE_URL`).

---

### Calidad — Fin de línea (`/calidad`)

Contrato completo (bodies y DTOs) en `diseño.md` §23.6–23.7.

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/calidad/estaciones?planilla=FIN_DE_LINEA\|RECLAMOS` | Estaciones con esa planilla visibles para el usuario, con `puede_cargar` |
| GET / PUT | `/calidad/partes/:estacionTrabajoId/:fecha` | Parte del día (observaciones, operarios; 409 `PARTE_DESACTUALIZADO`) |
| POST | `/calidad/partes/:estacionTrabajoId/:fecha/escanear` | `{codigo}` QR, pieza o `pedido id` → `CONTROLADO` / `YA_CONTROLADO` (422 `CODIGO_INVALIDO`, 404 `MODULO_NO_EN_PEDIDO`, 403 sin la estación) |
| POST | `/calidad/partes/:estacionTrabajoId/:fecha/controlar-modulo` | `{modulo_id}` marca a mano |
| GET | `/calidad/mis-controles` | Historial de Escanear: los controles del usuario de las últimas 24 h (también cancelados), lo más reciente primero, hasta 300 (`diseño.md` §23.20) |
| POST / PATCH | `/calidad/controles/:id/cancelar` · `/calidad/controles/:id` | Cancelar con motivo · pasar a accesorio/módulo (solo pedidos fuera de la app; si no, 409) |
| GET | `/calidad/pedidos/:codigo/avance` · `/calidad/pedidos/buscar?q=[&sin_terminados=1]` | Avance del pedido · buscar pedidos (con `sin_terminados=1`, sin los que ya figuran como terminados; `diseño.md` §23.21) |
| POST | `/calidad/partes/:estacionTrabajoId/:fecha/pedidos-terminados` · `/calidad/pedidos-terminados/:id/anular` | Pedido terminado · anular |
| POST / PUT / DELETE | `/calidad/partes/:estacionTrabajoId/:fecha/reclamos` · `/calidad/reclamos/:id` | Reclamos (borrado lógico). Body `{codigo, pedido_recorte?, modulos: [{cantidad, tipo, acabado, motivo_id, …}], observaciones?}` (`motivo_id` obligatorio en cada fila: `400` si falta, no existe o está dado de baja, salvo al editar uno que ese reclamo ya tenía) (con `pedido_recorte`, todas las filas con `id_escena`; sin él, ninguna — §23.26); detalle en `calidad_reclamo_modulo` (migración `20261211120000_calidad_reclamo_modulos`); `diseño.md` §23.24 y §23.29 |
| GET / POST / PATCH | `/calidad/motivos-reclamo` · `/calidad/motivos-reclamo/:id` | Motivos de reclamo (`{id, nombre, activo}`; `diseño.md` §23.29, migración `20261221180000_motivo_reclamo`, con `down.sql`). `GET`: todos (también los dados de baja), por nombre y «Otro» al final; lo ve quien ve Calidad o tiene `planillas.configurar`. `POST {nombre}` (3 a 60 caracteres): `201` el nuevo, `200` el existente si ya hay uno activo igual (sin acentos ni mayúsculas), `409` si el igual está de baja; lo agrega quien carga reclamos (admin, o `calidad.controlar` y operario de una estación con «Reclamos») o tiene `planillas.configurar`, si no `403`. `PATCH {nombre?, activo?}`: solo `planillas.configurar`; `404`, `409` si otro ya usa el nombre. Un motivo no se borra (`activo = false`). Los indicadores (`GET /calidad/indicadores`) suman a cada reclamo `id`, `observaciones` y `creado_por`, y `motivo` en cada fila del detalle |
| — | Acabados (§23.25) | `CalidadTerminacion`: MELAMINA, MELAMINA_VIDRIO, PVC (termolaminado 3D), PVC_VIDRIO, ALUMINIO, ALUMINIO_VIDRIO (VIDRIO, valor viejo); migraciones `20261211160000` y `20261211160100` |
| GET | `/calidad/reclamos/pedido-teowin/:codigo` | Módulos del pedido de recorte en TeoWin (solo SELECT) con tipo, acabado y modelo; 404 si no está, 502 si TeoWin falla (`calidad.controlar`) |
| GET | `/calidad/registros?desde&hasta` | Cada marca (también canceladas) con `fecha` del parte y `estacion {id, nombre}`; quien ve todo, todas las estaciones; el operario, sus estaciones de Fin de línea (máx. 400 días) |
| GET | `/calidad/indicadores?desde&hasta` | Filas agregadas por día, catálogo, modelo, terminación, tipo y pedido (máx. 400 días); pedidos terminados con `pedido_id` (o `null` si no está en la app) |

`GET /pedidos/:id/modulos` y `GET /modulos/:id` suman `calidad: {estado, color} | null`: el estado productivo de la estación que controló el módulo (p. ej. «Control de Calidad»; si la estación no tiene estado, ese nombre por defecto). La hora y quién no se exponen ahí: quedan en el parte del día y los indicadores (`diseño.md` §23.12).

## TeoWin: restricción de solo lectura

Esta app **nunca** debe poder escribir en TeoWin — es la base del ERP real de la fábrica. Hay dos capas de protección:

1. **A nivel de código** (`src/config/teowin.ts`): antes de mandar cualquier query a TeoWin, se revisa que sea un único `SELECT` — si contiene `INSERT`, `UPDATE`, `DELETE`, `DROP`, etc., se rechaza antes de tocar el driver. Esto es una red de seguridad, no la protección real.
2. **A nivel de infraestructura** (la que realmente importa): el usuario de SQL Server con el que se conecta este backend (`TEOWIN_DB_USER`/`TEOWIN_DB_PASSWORD`) tiene que tener permisos acotados a `SELECT` únicamente, otorgados por un administrador de esa instancia — nunca el usuario `sa` ni un usuario con `db_datawriter`. Así, aunque hubiera un bug en el código, es **físicamente imposible** escribir en TeoWin.

El script [`prisma/teowin-readonly-login.sql`](prisma/teowin-readonly-login.sql) crea ese usuario de solo lectura — hay que correrlo una vez, como administrador, contra el servidor que aloja TeoWin.

---

## Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `EADDRINUSE: address already in use :::4000` al arrancar | Ya hay otro backend corriendo en el puerto 4000 | Fijate qué proceso lo está usando (`netstat -ano \| findstr :4000` en PowerShell) y cerralo, o cambiá `PORT` en `.env` |
| `Faltan credenciales de TeoWin en el .env` al sincronizar una orden | No completaste `TEOWIN_DB_*` en `.env` | Completá esas variables (ver [Variables de entorno](#variables-de-entorno)) |
| `Failed to connect to <servidor>:1433` | El servidor es una **instancia con nombre** (ej. `SRVTEOWIN\TEOWIN`) y falta `TEOWIN_DB_INSTANCE` | Completá `TEOWIN_DB_INSTANCE` con el nombre de instancia (lo ves en la config de conexión de SSMS) |
| El servidor arranca pero se cae solo (crash) al sincronizar una orden | Dependencias de `node_modules` corruptas (pasa si se instala/desinstala un paquete a mano) | `rm -rf node_modules` (o borrarla en el explorador) y `npm ci` para reinstalar todo limpio desde `package-lock.json` |
| `409 Conflict` ("ya existe un registro activo") al sincronizar una orden que **sí** aparece en el listado de la app | Ya existe una fila activa con ese `codigoOrdenFabricacion` en la base propia | Es el comportamiento esperado — para recargarla hay que eliminarla primero (botón "Eliminar" del listado) |
| `409 Conflict` al sincronizar una orden que **no** aparece en ningún lado de la app (nunca se sincronizó) | `tArticuloDescripciones` puede tener más de una fila para el mismo familia/articulo/idioma con distinto `idCatalogo` — sin filtrar por `idCatalogo` en el join de descripción (`src/modules/sync/teowin-orden.queries.ts`), se duplican filas y dos piezas con el mismo `idUnico` terminan en el mismo `INSERT`, lo que dispara el índice único de la sección 8.3 con un mensaje engañoso ("ya existe") aunque la orden nunca se llegó a crear | Ya corregido (el join ahora exige `ad.idCatalogo = d.idCatalogo`/`= padre.idCatalogo`) — si vuelve a aparecer con otra orden, correr la query de `fetchOrdenDespiece` a mano y comparar el conteo de filas con/sin ese join |
| Un módulo muestra menos piezas que el escandallo de TeoWin, o falta una pieza (caso real: la puerta del módulo 145 de `SN-00021_002`) | La fila no cumple la regla del tablero: no tiene un hijo del catálogo 2 con familia de tablero (`AGL`, `MDF`, `FBP`, `CHAP`, `COMPA`), o el tablero es otra familia (`FPVC` y `VID` no cuentan). Antes el filtro era el listado `A02` y dejaba afuera familias como `LO`. También pasa con órdenes cargadas antes de la regla | Comparar el despiece de la orden en TeoWin (fila y sus hijos) con la regla 1. Para órdenes ya cargadas hay que **eliminarlas y volver a cargarlas** (no hay re-sincronización) |
| Al cargar una orden, `422` «Hay N módulo(s) con diferencia entre despiece y partida sin resolver» | Faltan resoluciones: el despiece y la partida no coinciden en esos módulos y nadie eligió cuál vale | En la app, elegir Despiece, Partida o Manual en cada módulo marcado (la respuesta trae la lista en `data.pendientes`); no se escribió nada |
| Al previsualizar o cargar una orden, `502` «No se pudieron leer las partidas de la orden en TeoWin» | TeoWin no respondió al leer las partidas; sin ellas no se puede comparar el termolaminado, así que no se carga la orden a medias | Probar de nuevo en unos minutos; si sigue, revisar la conexión con TeoWin (`TEOWIN_DB_*`) |
| El total de termolaminado de un pedido está mal, o la orden cambió en TeoWin | El total se decide al cargar la orden y queda fijo | Eliminar la orden (regla 6) y volver a cargarla; no hay otra vía |
| Al guardar una planilla, `409` «quedan N de M, intentaste cargar X» | El pedido ya tiene cargadas (en esa misma planilla, otras estaciones de trabajo o días, borradores incluidos) piezas que, sumadas a las de este guardado, pasan el total del pedido | Cargar hasta el restante (`GET /planillas/pedidos-termolaminado` lo informa); si el total está mal, ver la fila anterior |
| Al guardar una planilla, `400` «Ese pedido no está cargado en la app o no tiene piezas a termolaminar» | Un registro `PEDIDO` con un pedido que no existe vigente o cuyo total es 0 o no tiene dato (por ejemplo, una orden cargada antes de esta función) | Cargar la orden (o eliminarla y volver a cargarla si es vieja), o usar otro tipo de registro si corresponde |
| `npm test` falla | Alguien tocó una función pura (`termolaminado.ts`, `tipo-registro.ts`, `validar-planilla.ts`) y cambió una regla de la regla 15 | Leer qué prueba falla: cada una describe una regla con un ejemplo. Las pruebas no usan base ni TeoWin, así que un fallo no es un problema de conexión |
| Una escena 3D se ve con colores lisos en vez de texturas | El backend no llega a la carpeta de TeoWin (`TEOWIN_3D_DIR`, por defecto `T:/datos/3d/E_50`) y esa textura todavía no está en la base | Verificar que el disco esté disponible para el usuario que corre el backend (un servicio de Windows no ve las unidades mapeadas: usar ruta UNC) o subir la textura a mano (`POST /texturas-3d/...`). Se copia sola la primera vez que se la encuentra |
| Una escena 3D se ve incompleta (faltan tiradores, ventanas o alguna pieza) | v1 del intérprete: no cubre `tube` ni `malla` (los perfiles de relieve se dibujan como su caja envolvente), y usa 18 mm donde el espesor depende del catálogo | Ver los límites en `diseño.md` §13.3; la escena se puede re-interpretar desde el original guardado cuando mejore el parser |
| `prisma generate` falla con `EPERM: operation not permitted, rename ...query_engine-windows.dll.node` | El backend (`npm run dev`, `tsx watch`) está corriendo y tiene la DLL de Prisma abierta | Detené el backend, corré `npx prisma generate` y volvelo a levantar |
| Subir un PDF o plano falla con `413` | Supera los 40 MB | Reducir el archivo; el límite está en `MAX_PDF_BYTES` / `MAX_PLANO_BYTES` |
| El backend no arranca: `SESSION_SECRET debe tener al menos 16 caracteres` | Falta completar esa variable en `.env` (es obligatoria desde la feature de usuarios) | Generá un valor aleatorio largo (ver [Variables de entorno](#variables-de-entorno)) |
| Toda la app responde `401` / pide PIN y no hay forma de entrar | No hay ningún usuario cargado (la migración no crea usuarios) o el PIN no coincide con el de ningún usuario activo | Cargar un usuario con `npm run usuario:sql` (ver [Alta de usuarios](#alta-de-usuarios)). |
| `429` al ingresar el PIN | 8 PIN incorrectos en 10 minutos desde el mismo origen | Esperar el tiempo que indica el mensaje o reiniciar el backend (el contador está en memoria) |
| `403` en una acción que antes andaba | El rol del usuario no tiene ese permiso | Revisar `rol_permiso` (ver la tabla de la regla 9) |
| `npm run build`/`tsc` falla con `Invalid value for '--ignoreDeprecations'` | `tsconfig.json` tiene `"ignoreDeprecations": "6.0"` pero el TypeScript instalado es 5.9 (`npm run dev` no se ve afectado: `tsx` no chequea tipos) | Pendiente de decidir: subir TypeScript a 6 o cambiar el valor a `"5.0"` |

import { teowinQuery } from "../../config/teowin";
import { CATALOGOS_SINCRONIZADOS } from "./linea-producto";
import { CATALOGO_MATERIALES, FAMILIAS_TABLERO_SQL, seTermolamina } from "./termolaminado";
import type {
  TeowinDespieceRow,
  TeowinModuloInfo,
  TeowinModuloOculto3D,
  TeowinOrdenCabecera,
  TeowinPartidaRow,
  TeowinPedidoInfo,
} from "./teowin-orden.types";

// Catálogos de TeoWin que se sincronizan (3 = Cocinas, 4 = Placares). Son constantes numéricas
// del código, no entrada de usuario: se interpolan en el SQL.
const CATALOGOS_SQL = CATALOGOS_SINCRONIZADOS.join(", ");

// diseño.md §3.1 — cabecera de la orden (descripción, número corto).
export async function fetchOrdenCabecera(orden: number): Promise<TeowinOrdenCabecera | null> {
  const rows = await teowinQuery<TeowinOrdenCabecera>(
    `SELECT numeroOrden, numeroOrdenCustom, descripcion
     FROM tListaOrdenesFabricacion
     WHERE numeroOrden = @orden`,
    { orden },
  );
  return rows[0] ?? null;
}

// diseño.md §3.6, extendida con:
// - d.medida1/d.medida2 (documentadas en §3.4 sobre la misma tabla/alias
//   d = tdespieceLineaPresupuesto, no incluidas en el ejemplo de §3.6 pero
//   necesarias para poblar DespieceTipo.medida1/medida2).
// - descripción de artículo de la propia pieza, con el mismo join documentado
//   en §3.3 para la descripción del módulo (tArticuloDescripciones por
//   familia/articulo/idioma='ES') pero aplicado a familia/articulo de la
//   pieza (d) en vez de la fila raíz del mueble.
//
// BUG REAL encontrado con la orden 243300013 (2200 piezas): sin
// `ad.idCatalogo = d.idCatalogo` en el join, tArticuloDescripciones puede
// tener más de una fila para el mismo familia/articulo/idioma con distinto
// idCatalogo (confirmado con datos reales: MOESS/C4CYE tiene una fila con
// idCatalogo=4 y otra con idCatalogo=100265, misma descripción). Sin filtrar
// por idCatalogo, el LEFT JOIN duplicaba filas — de 2200 piezas reales
// pasaban a 3607, con 863 idUnico repetidos, lo que rompía el INSERT contra
// el índice único de la sección 8.3 con un 409 engañoso ("ya existe") para
// una orden que en realidad nunca se había llegado a insertar.
// IDIOMA: en tArticuloDescripciones el español está cargado como 'ESP' (más
// completo) y como 'ES' (parcial) — filtrar solo 'ES' dejaba sin descripción
// a piezas como PZD/D ("DIVISOR DE PLACARD", solo existe como 'ESP'). Como
// para un mismo familia/articulo/idCatalogo pueden existir ambas filas, el
// join se hace con OUTER APPLY TOP 1 (prefiere 'ESP') para no duplicar filas
// (mismo fan-out del bug descrito arriba). Igual en fetchModulosDePedido.
// REGLA DEL TABLERO (reemplaza al listado A02 de tFamiliasListadosFabricacion): una fila del despiece es una
// pieza de CORTE si es de catálogo 3 o 4 (cocinas y placares), siEscandallo = 1 y tiene un hijo directo
// (h.codigoPadre = d.codigo) del catálogo 2 (materiales) cuya familia es un tablero (AGL, MDF, FBP, CHAP, COMPA;
// FPVC es el film y VID el vidrio: no son tableros). Así entran las puertas, paneles y demás piezas que se cortan,
// y quedan afuera tarugos, herrajes, guías, etc. (no tienen tablero hijo).
// Las medidas (medida1/medida2) son las del TABLERO hijo: son las medidas de corte.
// El hijo se toma con CROSS APPLY (TOP 1 ... ORDER BY): una fila de despiece da UNA fila de salida por etiqueta;
// si un padre tuviera dos hijos tablero, un JOIN común duplicaría las filas y repetiría idUnico (el índice único
// parcial de pieza_fisica lo rechaza con un 409 engañoso: ver el bug de arriba). Se prefiere el MDF y, a igualdad,
// el de menor código, para que el resultado sea determinista.
// También se trae familia/artículo del padre directo (para excluir las patas curvas del termolaminado).
export async function fetchOrdenDespiece(orden: number): Promise<TeowinDespieceRow[]> {
  const rows = await teowinQuery<Omit<TeowinDespieceRow, "se_termolamina">>(
    `SELECT
        ofab.codigoOrdenFabricacion AS orden_fabricacion,
        d.presupuesto               AS pedido,
        d.idEscena                  AS modulo_id,
        d.codigo                    AS pieza_tipo_id,
        d.familia, d.articulo, d.color, d.idCatalogo,
        tab.medida1                 AS medida1,
        tab.medida2                 AS medida2,
        d.unidades,
        u.id                        AS idunico,
        ad.descripcion               AS pieza_descripcion,
        tab.familia                 AS tablero_familia,
        par.familia                 AS padre_familia,
        par.articulo                AS padre_articulo
     FROM tOrdenesFabricacion ofab
     JOIN tdespieceLineaPresupuesto d
         ON d.presupuesto = ofab.codigoPresupuesto
     CROSS APPLY (
         SELECT TOP 1 h.familia, h.medida1, h.medida2
         FROM tdespieceLineaPresupuesto h
         WHERE h.codigoPadre = d.codigo
           AND h.presupuesto = d.presupuesto
           AND h.idCatalogo = ${CATALOGO_MATERIALES}
           AND h.familia IN (${FAMILIAS_TABLERO_SQL})
         ORDER BY CASE WHEN h.familia = 'MDF' THEN 0 ELSE 1 END, h.codigo
     ) tab
     OUTER APPLY (
         SELECT TOP 1 p.familia, p.articulo
         FROM tdespieceLineaPresupuesto p
         WHERE p.codigo = d.codigoPadre
           AND p.presupuesto = d.presupuesto
     ) par
     LEFT JOIN tdespieceLineaPresupuestoUnico u
         ON u.idDespiece = d.codigo
     OUTER APPLY (
         SELECT TOP 1 x.descripcion
         FROM tArticuloDescripciones x
         WHERE x.familia = d.familia
           AND x.articulo = d.articulo
           AND x.idCatalogo = d.idCatalogo
           AND x.idioma IN ('ESP', 'ES')
         ORDER BY CASE WHEN x.idioma = 'ESP' THEN 0 ELSE 1 END
     ) ad
     WHERE ofab.codigoOrdenFabricacion = @orden
       AND d.siEscandallo = 1
       AND d.idCatalogo IN (${CATALOGOS_SQL})`,
    { orden },
  );
  return rows.map((r) => ({ ...r, se_termolamina: seTermolamina(r) }));
}

// diseño.md §8.2 "Nombre del cliente" / "referencia es de Pedido" — join
// documentado (tpedido.referencia, tpedido.codigo_cliente -> tcliente.codigo
// -> tcliente.nombreComercial), sin ejemplo de SELECT propio en el diseño.
export async function fetchPedidoInfo(codigoPedido: string): Promise<TeowinPedidoInfo | null> {
  const rows = await teowinQuery<TeowinPedidoInfo>(
    `SELECT p.codigo_pedido, p.referencia, c.nombreComercial
     FROM tpedido p
     LEFT JOIN tcliente c ON c.codigo = p.codigo_cliente
     WHERE p.codigo_pedido = @codigoPedido`,
    { codigoPedido },
  );
  return rows[0] ?? null;
}

// diseño.md §3.3 — descripción y medidas de cada módulo (fila raíz codigoPadre = -1)
// de un pedido dado. `ad.idCatalogo = padre.idCatalogo` evita el mismo
// problema de fan-out que en fetchOrdenDespiece (ver comentario ahí) —
// tArticuloDescripciones puede tener varias filas por familia/articulo/idioma
// con distinto idCatalogo.
export async function fetchModulosDePedido(codigoPedido: string): Promise<TeowinModuloInfo[]> {
  return teowinQuery<TeowinModuloInfo>(
    `SELECT
        padre.idEscena AS modulo_id,
        padre.familia  AS familia_mueble,
        padre.articulo AS articulo_mueble,
        ad.descripcion AS descripcion_mueble,
        padre.medida1  AS L,
        padre.medida2  AS H,
        padre.medida3  AS P,
        padre.idCatalogo AS idCatalogo
     FROM tdespieceLineaPresupuesto padre
     OUTER APPLY (
         SELECT TOP 1 x.descripcion
         FROM tArticuloDescripciones x
         WHERE x.familia = padre.familia
           AND x.articulo = padre.articulo
           AND x.idCatalogo = padre.idCatalogo
           AND x.idioma IN ('ESP', 'ES')
         ORDER BY CASE WHEN x.idioma = 'ESP' THEN 0 ELSE 1 END
     ) ad
     WHERE padre.presupuesto = @codigoPedido
       AND padre.codigoPadre = -1`,
    { codigoPedido },
  );
}

// Partida de cada módulo de una orden: la fila de tpresupuestoLineas de la RAÍZ del despiece
// (codigoPadre = -1; los hijos comparten lineaPresupuesto con su raíz y no tienen partida propia).
// Una sola consulta por orden. Referencia = familia/articulo/color de la raíz (l.referencia viene vacío
// en algunas partidas). Precio = l.precio (unitario); total = precio × cantidad. Capítulo: por patrón
// (tArticuloCapituloPatron, si no tFamiliaCapituloPatron) dentro de los capítulos del presupuesto; si no
// hay, el capítulo 0 («PARTIDAS SIN CAPÍTULO»). Solo SELECT.
export async function fetchPartidasDeOrden(orden: number): Promise<TeowinPartidaRow[]> {
  return teowinQuery<TeowinPartidaRow>(
    `SELECT
        ofab.codigoOrdenFabricacion AS orden_fabricacion,
        d.presupuesto               AS pedido,
        d.idEscena                  AS modulo_id,
        d.lineaPresupuesto          AS partida_linea,
        l.cantidad                  AS uds,
        d.familia + '/' + d.articulo + '/' + d.color AS referencia,
        CAST(l.descripcion AS varchar(max))          AS descripcion_partida,
        CAST(l.descripcion3D AS varchar(200))        AS titulo_partida,
        d.medida1 AS L, d.medida2 AS H, d.medida3 AS P,
        l.precioVariantes           AS variantes,
        l.precio                    AS precio_unitario,
        l.precio * l.cantidad       AS total,
        CAST(COALESCE(cap.descripcion, cap0.descripcion) AS varchar(255)) AS capitulo
     FROM tOrdenesFabricacion ofab
     JOIN tdespieceLineaPresupuesto d
         ON d.presupuesto = ofab.codigoPresupuesto AND d.codigoPadre = -1
     JOIN tpresupuestoLineas l
         ON l.codigoPresupuesto = d.presupuesto AND l.codigo = d.lineaPresupuesto
     OUTER APPLY (
         SELECT TOP 1 f.codigo
         FROM tArticuloCapituloPatron a
         JOIN tFamiliaCapituloPatron f ON f.id = a.idFamiliaCapituloPatron
         WHERE a.familia = d.familia AND a.articulo = d.articulo AND a.idCatalogo = d.idCatalogo
     ) pa
     OUTER APPLY (
         SELECT TOP 1 f.codigo
         FROM tFamiliaCapituloPatron f
         WHERE f.familia = d.familia AND f.idCatalogo = d.idCatalogo
         ORDER BY f.orden, f.id
     ) pf
     LEFT JOIN tCapitulos cap
         ON cap.codPresupuesto = d.presupuesto AND cap.capituloPatron = COALESCE(pa.codigo, pf.codigo)
     LEFT JOIN tCapitulos cap0
         ON cap0.codPresupuesto = d.presupuesto AND cap0.codigo = 0
     WHERE ofab.codigoOrdenFabricacion = @orden
       AND d.idCatalogo IN (${CATALOGOS_SQL})`,
    { orden },
  );
}

// Módulos (raíz, codigoPadre = -1) de la orden cuyo artículo está oculto en 3D (tarticulo.invisible3D = 1): TeoWin no los
// despieza ni los manda a cortar. Solo informativo para la previsualización (diseño.md §21.13). `a.idCatalogo` y el
// OUTER APPLY TOP 1 (ESP antes que ES) evitan filas duplicadas, igual que en fetchModulosDePedido. Solo SELECT.
export async function fetchModulosOcultos3D(orden: number): Promise<TeowinModuloOculto3D[]> {
  return teowinQuery<TeowinModuloOculto3D>(
    `SELECT
        d.presupuesto  AS pedido,
        d.idEscena     AS modulo_id,
        d.familia,
        d.articulo,
        ad.descripcion
     FROM tOrdenesFabricacion ofab
     JOIN tdespieceLineaPresupuesto d
         ON d.presupuesto = ofab.codigoPresupuesto
        AND d.codigoPadre = -1
        AND d.idCatalogo IN (${CATALOGOS_SQL})
     JOIN tarticulo a
         ON a.familia = d.familia
        AND a.codigo = d.articulo
        AND a.idCatalogo = d.idCatalogo
        AND a.invisible3D = 1
     OUTER APPLY (
         SELECT TOP 1 x.descripcion
         FROM tArticuloDescripciones x
         WHERE x.familia = d.familia
           AND x.articulo = d.articulo
           AND x.idCatalogo = d.idCatalogo
           AND x.idioma IN ('ESP', 'ES')
         ORDER BY CASE WHEN x.idioma = 'ESP' THEN 0 ELSE 1 END
     ) ad
     WHERE ofab.codigoOrdenFabricacion = @orden`,
    { orden },
  );
}

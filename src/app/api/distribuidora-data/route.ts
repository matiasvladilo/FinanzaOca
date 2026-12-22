/**
 * GET /api/distribuidora-data
 *
 * Gastos de la Distribuidora (compras para abastecerse), leídos de la pestaña
 * "Facturas" de su planilla de Google Sheets.
 *
 * Desde el panel de Distribuidora esta ruta SÍ devuelve ventas, catálogo y
 * stock, leídos de ConectOca: los pedidos de Distribuidora se cargan bajo el
 * mismo business_id que Producción, y /api/produccion-data los excluye de sus
 * números (ver esCategoriaDistribuidora) justamente porque son mercadería de
 * Distribuidora. Acá se hace la operación inversa: se queda solo con esos.
 *
 * Que la venta aparezca acá NO la convierte en venta del grupo: es
 * intercompañía, el local la registra de nuevo al revender. El dashboard la
 * sigue mostrando como referencial y sin sumar.
 *
 * El gasto tampoco se suma a los de Producción ni al total consolidado del
 * dashboard (src/app/page.tsx, `computed`/`computedDateRange`): va como línea
 * propia, solo referencial — ya está contado en el gasto del local.
 *
 * Query params (modo mes):
 *   mesDesde  → "YYYY-MM"  (default: hace 2 meses)
 *   mesHasta  → "YYYY-MM"  (default: mes actual)
 * Query params (modo fecha, tienen prioridad):
 *   fechaDesde → "YYYY-MM-DD"
 *   fechaHasta → "YYYY-MM-DD"
 * Query params (bloques opcionales):
 *   incluirConectOca → "1" agrega catalogo, ventas, velocidad,
 *     ventanaVelocidadDias, kpi.valorStock, kpi.totalVentas y `fallos`. Lo
 *     manda el panel; el dashboard no, porque solo usa el gasto.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDistribuidoraConfig } from '@/lib/google-sheets';
import { fetchGastosFacturas, topProveedores } from '@/lib/data/gastos';
import { getMesLabel } from '@/lib/data/parsers';
import { withCacheSWR } from '@/lib/data/cache';
import { requireAuth } from '@/lib/auth-api';
import { hoyISOChile } from '@/lib/date-utils';
import { getSupabaseClient } from '@/lib/supabase';
import {
  OCA_BUSINESS_ID,
  esCategoriaDistribuidora,
  fetchVentasSupabase,
  localDePedidoConectOca,
  type CategoriaRaw,
// Las funciones viven en ./handler desde que la ruta quedó como re-export.
} from '@/app/api/produccion-data/handler';
import { VENTANA_VELOCIDAD_DIAS, calcularVelocidadDiaria } from '@/lib/data/reposicion';
import {
  cruzarProveedores,
  parsearProveedoresSheet,
  type ProveedoresParseados,
  type ProveedorPrecio,
} from '@/lib/data/proveedores';
import { readSheet } from '@/lib/google-sheets';
import { limitesUtcDelRango } from '@/lib/date-utils';

const CACHE_PREFIX = 'distribuidora-v1';

// ── Rango de fechas (misma lógica que /api/produccion-data) ──────────────────
function getDateRange(params: {
  mesDesde?: string; mesHasta?: string;
  fechaDesde?: string; fechaHasta?: string;
}) {
  if (params.fechaDesde && params.fechaHasta) {
    const [dy, dm, dd] = params.fechaDesde.split('-').map(Number);
    const [hy, hm, hd] = params.fechaHasta.split('-').map(Number);
    return {
      desde: new Date(Date.UTC(dy, dm - 1, dd, 0, 0, 0, 0)),
      hasta: new Date(Date.UTC(hy, hm - 1, hd, 23, 59, 59, 999)),
    };
  }
  const [dy, dm] = (params.mesDesde ?? '').split('-').map(Number);
  const [hy, hm] = (params.mesHasta ?? '').split('-').map(Number);
  return {
    desde: new Date(Date.UTC(dy, dm - 1, 1, 0, 0, 0, 0)),
    hasta: new Date(Date.UTC(hy, hm, 0, 23, 59, 59, 999)), // último ms del mes
  };
}

// ── Catálogo de Distribuidora (ConectOca) ────────────────────────────────────

export interface ProductoDistribuidora {
  id: string;
  nombre: string;
  sku: string | null;
  stock: number;
  precioVenta: number;
  /** Si está en false el producto no se repone: no entra en la solapa Reposición. */
  trackStock: boolean;
  /** Costo del último lote CON SALDO. Valoriza lo que hay en bodega. */
  costoUnitario: number | null;
  /** Costo del último lote, tenga saldo o no: lo que salió la última compra. */
  ultimoCosto: number | null;
  /** Nombre de la subcategoría de Distribuidora (Abarrotes, Lácteos, …). */
  categoria: string | null;
  /**
   * A qué proveedores se le puede comprar, del más barato al más caro. Sale de
   * la pestaña `Proveedores` de la planilla, cargada a mano. Lista vacía = no
   * se cargó ninguno todavía.
   */
  proveedores: ProveedorPrecio[];
}

/**
 * El SELECT base de cualquier tabla de ConectOca: todas las consultas de este
 * módulo son de solo lectura y van acotadas al business_id de La Oca.
 */
function selectDeLaOca(tabla: string, columnas: string) {
  return getSupabaseClient().from(tabla).select(columnas).eq('business_id', OCA_BUSINESS_ID);
}

/**
 * El builder que devuelve `.select()`, no el que devuelve `.from()`.
 *
 * `from()` da un PostgrestQueryBuilder (select/insert/update/delete); recién
 * `select()` da el PostgrestFilterBuilder, que es el que tiene `.eq()`,
 * `.is()`, `.gt()` y, por herencia del transform builder, `.order()` y
 * `.range()`. Tipar el callback `filtrar` con el primero obligaba a castear en
 * cada llamada y dejaba `.order().range()` fuera del chequeo de tipos. Se
 * deriva de `selectDeLaOca` y no de `SupabaseClient['from']` a mano porque los
 * genéricos del builder se resuelven distinto según cómo se lo llame, y solo
 * el tipo de la expresión real calza con lo que recibe el callback.
 */
type SupabaseFilterBuilder = ReturnType<typeof selectDeLaOca>;

/**
 * Trae todas las páginas de una tabla de Supabase.
 *
 * PostgREST corta en 1000 filas por configuración del servidor y un .limit()
 * más alto no levanta ese techo — hay que paginar. El ORDER BY es
 * imprescindible: sin él, Postgres no garantiza ningún orden y entre páginas
 * se repiten y se pierden filas.
 *
 * `ordenarPor` tiene que ser una columna que exista EN ESA tabla —
 * `products`, `product_lots` y `categories` tienen `id`, pero
 * `precios_compra` no, así que para esa se ordena por `observado_en`. Pedirle
 * a PostgREST que ordene por una columna inexistente devuelve error — por eso
 * quien llama tiene que pasar la columna correcta a propósito, no asumir `id`
 * por default.
 *
 * Cualquier error lanza. Devolverlo como `[]` era peor que inútil: aguas
 * arriba se cacheaba 30 minutos y se mostraba como "no hay datos" (ver
 * `sinRomper`).
 */
async function traerTodo(
  tabla: string,
  columnas: string,
  ordenarPor: string,
  filtrar?: (q: SupabaseFilterBuilder) => SupabaseFilterBuilder,
): Promise<Record<string, unknown>[]> {
  const filas: Record<string, unknown>[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const base = selectDeLaOca(tabla, columnas);
    const q = filtrar ? filtrar(base) : base;
    const { data, error } = await q.order(ordenarPor, { ascending: true }).range(from, from + PAGE - 1);
    // Un error de PostgREST NO se puede devolver como `[]`: aguas arriba se
    // cachea 30 minutos y se muestra como "no hay datos". Se lanza para que
    // la ruta lo reporte como un fallo y no lo guarde (ver `sinRomper`).
    if (error) {
      throw new Error(`${tabla}: ${error.message}`);
    }
    if (!data?.length) break;
    filas.push(...(data as unknown as Record<string, unknown>[]));
    if (data.length < PAGE) break;
  }
  return filas;
}

/**
 * Productos activos de la rama DISTRIBUIDORA, con su stock, su precio de venta,
 * el costo de su último lote vivo y su precio de compra.
 *
 * Cobertura real de los datos al escribir esto: 387 productos, 387 con stock,
 * 298 con lote vivo y 145 con precio de compra. Los campos que faltan van en
 * null y el front los muestra como tales, en vez de asumir cero — un total que
 * aparenta ser completo cuando cubre un tercio del catálogo engaña más de lo
 * que informa.
 */
async function fetchCatalogoDistribuidora(): Promise<ProductoDistribuidora[]> {
  // Lanzar y no devolver `[]`: un catálogo vacío es un dato válido (lo cachea
  // withCacheSWR y el panel lo muestra como hecho), y "ConectOca no está
  // configurado" no es eso. Ver `sinRomper` en el GET.
  if (!process.env.SUPABASE_URL || !(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)) {
    throw new Error('ConectOca no está configurado (faltan SUPABASE_URL / SUPABASE_*_KEY)');
  }

  const { data: catData, error: catError } = await selectDeLaOca('categories', 'id, name, parent_id');
  if (catError) throw new Error(`categories: ${catError.message}`);

  // El cast es el mismo de `traerTodo`: con las columnas como string,
  // PostgREST no puede inferir la forma de las filas y las tipa como
  // GenericStringError[]. No hay `any` de por medio.
  const filasCat = (catData ?? []) as unknown as Record<string, unknown>[];
  const categorias: CategoriaRaw[] = filasCat.map(r => {
    return {
      id: String(r.id ?? ''),
      name: String(r.name ?? ''),
      parent_id: r.parent_id ? String(r.parent_id) : null,
    };
  });
  const porId = new Map(categorias.map(c => [c.id, c]));
  const idsDistribuidora = new Set(
    categorias.filter(c => c.id && esCategoriaDistribuidora(c.id, porId)).map(c => c.id),
  );
  if (idsDistribuidora.size === 0) return [];

  // Cada llamada pasa explícitamente la columna de orden de SU tabla, nunca un
  // default asumido: pedirle a PostgREST que ordene por una columna
  // inexistente devuelve error y `traerTodo` cortaría en silencio con `[]`.
  //
  // Acá NO se lee `precios_compra`, y es deliberado. Esa tabla la llena un
  // scraper de precios online (cada fila trae `url`, el proveedor viene como
  // slug — alvi, jumbo, santa-isabel — y pisa lo que había en cada corrida).
  // No es "a quién le compra Distribuidora": es dónde se encontró un precio
  // publicado. Mostrarlo como proveedor inducía a error, así que los costos
  // salen de `product_lots`, que es lo que de verdad se pagó.
  //
  // Se traen TODOS los lotes, no solo los que tienen saldo, porque de acá
  // salen dos números que necesitan lotes distintos (ver más abajo).
  const [productos, lotes] = await Promise.all([
    traerTodo('products', 'id, name, sku, stock, price, track_stock, unlimited_stock, category_id, archived_at',
      'id', q => q.is('archived_at', null)),
    traerTodo('product_lots', 'id, product_id, costo_unitario, cantidad_restante, created_at', 'id'),
  ]);

  // Dos costos, porque responden preguntas distintas y confundirlos daba un
  // panel inútil justo donde más se lo necesita:
  //
  //   costoUnitario → el lote CON SALDO más reciente. Valoriza lo que hay en
  //     bodega. Un lote agotado no vale nada porque ya no está.
  //   ultimoCosto   → el lote más reciente, tenga saldo o no. Es "cuánto me
  //     salió la última vez", y sirve para estimar lo que va a costar el
  //     próximo pedido.
  //
  // La diferencia importa muchísimo: de los 49 productos en stock 0 — los más
  // urgentes de reponer — NINGUNO tiene lote con saldo, por definición. Si el
  // costo del pedido usara `costoUnitario`, las filas más urgentes de la tabla
  // aparecerían todas sin precio. Con `ultimoCosto` se cubren 40 de esos 49, y
  // la cobertura general sube de 298 a 361 de 379 productos.
  //
  // Desempate explícito ante fechas iguales: `>=` hace ganar a la última fila
  // recorrida, que por el ORDER BY id ascendente de traerTodo es la de mayor
  // id — un criterio fijo, en vez de depender del orden incidental del array.
  const costoPorProducto  = new Map<string, { costo: number; fecha: string }>();
  const ultimoPorProducto = new Map<string, { costo: number; fecha: string }>();
  for (const l of lotes) {
    const pid = String(l.product_id ?? '');
    const costo = Number(l.costo_unitario ?? 0);
    const fecha = String(l.created_at ?? '');
    if (!pid || !Number.isFinite(costo)) continue;

    const previoUltimo = ultimoPorProducto.get(pid);
    if (!previoUltimo || fecha >= previoUltimo.fecha) ultimoPorProducto.set(pid, { costo, fecha });

    if (Number(l.cantidad_restante ?? 0) > 0) {
      const previo = costoPorProducto.get(pid);
      if (!previo || fecha >= previo.fecha) costoPorProducto.set(pid, { costo, fecha });
    }
  }

  // category_id → nombre de la subcategoría, para poder filtrar por rubro en
  // la solapa Reposición. `categorias` ya se trajo arriba para resolver la
  // rama de Distribuidora, así que no cuesta una consulta extra.
  const nombrePorCategoria = new Map(categorias.map(c => [c.id, c.name.trim()]));

  return productos
    .filter(p => idsDistribuidora.has(String(p.category_id ?? '')))
    .map(p => {
      const id = String(p.id ?? '');
      const costo  = costoPorProducto.get(id);
      const ultimo = ultimoPorProducto.get(id);
      return {
        id,
        nombre: String(p.name ?? '(sin nombre)'),
        sku: p.sku ? String(p.sku) : null,
        stock: Number(p.stock ?? 0),
        precioVenta: Number(p.price ?? 0),
        trackStock: Boolean(p.track_stock) && !p.unlimited_stock,
        costoUnitario: costo ? costo.costo : null,
        ultimoCosto: ultimo ? ultimo.costo : null,
        categoria: nombrePorCategoria.get(String(p.category_id ?? '')) ?? null,
        // Lo llena el cruce con la planilla, fuera de esta función: acá no hay
        // nada que leer de ConectOca para esto.
        proveedores: [] as ProveedorPrecio[],
      };
    })
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/**
 * Pares producto+proveedor cargados a mano en la pestaña `Proveedores` de la
 * planilla de Distribuidora.
 *
 * Si la pestaña todavía no existe, Google devuelve un error de rango y acá se
 * trata como "no hay datos cargados", no como un fallo: el panel tiene que
 * funcionar igual mientras la planilla se arma. Eso es distinto de un error de
 * ConectOca, que sí se reporta — ver `sinRomper` en el GET.
 *
 * Sin caché, esto le pegaba a Sheets en CADA request: `readSheet` reintenta 3
 * veces (con esperas de 1s y 2s) antes de lanzar, y un rango inválido no es un
 * error transitorio — los tres intentos fallan siempre mientras la pestaña no
 * exista. El llamador la envuelve con `withCacheSWR`, igual que el resto de
 * los bloques de este módulo.
 *
 * NO unificar esta lectura con la de Facturas usando `readSheetBatch`, aunque
 * sean la misma planilla: en un `batchGet` un solo rango inválido hace fallar
 * la llamada entera, así que mientras la pestaña `Proveedores` no exista se
 * llevaría puesto el bloque de gastos, que hoy funciona y es lo único que
 * necesitan TODOS los llamadores de esta ruta (incluido el dashboard).
 */
async function fetchProveedoresSheet(): Promise<ProveedoresParseados> {
  const vacio: ProveedoresParseados = { pares: [], filasSinCodigo: 0, filasSinProveedor: 0 };
  const config = getDistribuidoraConfig();
  if (!config) return vacio;

  let filas: string[][];
  try {
    // Z2000: ~1998 filas de datos para 379 productos, o sea ~5 proveedores por
    // producto, y 26 columnas cuando se usan 4. Pasado ese techo la lectura se
    // truncaría en silencio; si algún día se acerca, hay que subir el número.
    filas = await readSheet(config.id, 'Proveedores!A1:Z2000');
  } catch (err) {
    // El caso esperado mientras la planilla no tenga la pestaña. Se loguea para
    // poder distinguirlo de una pestaña vacía si alguna vez hay que depurarlo;
    // con el caché puesto esto ya no se repite en cada request, solo cuando
    // vence el TTL o arranca el proceso.
    console.warn('[distribuidora-data] no se pudo leer la pestaña Proveedores:',
      err instanceof Error ? err.message : err);
    return vacio;
  }

  return parsearProveedoresSheet(filas);
}

// ── Ventas de Distribuidora (ConectOca) ──────────────────────────────────────

export interface VentasDistribuidora {
  total: number;
  /** Cuánto le compró cada sucursal. La clave es el nombre del local. */
  porLocal: Record<string, number>;
  porProducto: Array<{ productId: string; nombre: string; unidades: number; ingresos: number }>;
}

/**
 * Lo que Distribuidora le vendió a los locales por ConectOca en un rango.
 *
 * fetchVentasSupabase devuelve `categoriasExcluidas` = las categorías que
 * cuelgan de DISTRIBUIDORA. Producción se queda con los ítems que NO están
 * ahí; acá se hace exactamente lo contrario.
 */
async function fetchVentasDistribuidora(desdeISO: string, hastaISO: string): Promise<VentasDistribuidora> {
  const { items, productCategoryMap, categoriasExcluidas, accountNameMap } =
    await fetchVentasSupabase(desdeISO, hastaISO);

  const porLocal: Record<string, number> = {};
  const prodMap = new Map<string, { nombre: string; unidades: number; ingresos: number }>();
  let total = 0;

  for (const item of items) {
    const productId = String(item.product_id ?? '');
    const categoria = productCategoryMap[productId] ?? 'Sin área';
    if (!categoriasExcluidas.has(categoria)) continue; // no es de Distribuidora

    const cantidad = Number(item.quantity ?? 0);
    const precio   = Number(item.price    ?? 0);
    const importe  = cantidad * precio;
    total += importe;

    const local = localDePedidoConectOca(accountNameMap[String(item.user_id ?? '')]);
    // Los pedidos que no son de una de las 4 sucursales (Despacho, cuentas
    // personales) se agrupan aparte en vez de descartarse: si no, el desglose
    // por local no cuadraría con el total.
    const clave = local ?? 'Otros';
    porLocal[clave] = (porLocal[clave] ?? 0) + importe;

    const acc = prodMap.get(productId);
    if (acc) {
      acc.unidades += cantidad;
      acc.ingresos += importe;
    } else {
      prodMap.set(productId, {
        nombre: String(item.product_name ?? '(sin nombre)'),
        unidades: cantidad,
        ingresos: importe,
      });
    }
  }

  const porProducto = [...prodMap.entries()]
    .map(([productId, v]) => ({ productId, ...v }))
    .sort((a, b) => b.ingresos - a.ingresos);

  return { total, porLocal, porProducto };
}

/**
 * Unidades vendidas por día de cada producto, sobre los últimos
 * VENTANA_VELOCIDAD_DIAS días.
 *
 * A propósito NO respeta el filtro de período de la página: alimenta la solapa
 * Reposición, que responde "qué pido hoy". La velocidad de un mes cerrado no
 * sirve para decidir el pedido de esta semana.
 */
async function fetchVelocidadVenta(hoyISO: string): Promise<Record<string, number>> {
  // Un solo reloj. Antes la ventana se armaba con `new Date()` + `toISOString()`
  // (día UTC) mientras la clave de caché usaba `hoyISOChile()`: entre las 21:00
  // y la medianoche de Chile la clave ya había cambiado de día y la ventana
  // todavía no, así que la ventana cacheada podía quedar corrida un día. Ahora
  // el día de Chile que recibe es el único criterio, el mismo de la clave.
  const [y, m, d] = hoyISO.split('-').map(Number);
  const desde = new Date(Date.UTC(y, m - 1, d) - VENTANA_VELOCIDAD_DIAS * 24 * 60 * 60 * 1000);
  const { desdeISO, hastaISO } = limitesUtcDelRango(desde.toISOString().slice(0, 10), hoyISO);

  const { items, productCategoryMap, categoriasExcluidas } =
    await fetchVentasSupabase(desdeISO, hastaISO);

  const unidades: Record<string, number> = {};
  for (const item of items) {
    const productId = String(item.product_id ?? '');
    const categoria = productCategoryMap[productId] ?? 'Sin área';
    if (!categoriasExcluidas.has(categoria)) continue;
    unidades[productId] = (unidades[productId] ?? 0) + Number(item.quantity ?? 0);
  }

  const velocidad: Record<string, number> = {};
  for (const [productId, u] of Object.entries(unidades)) {
    velocidad[productId] = calcularVelocidadDiaria(u, VENTANA_VELOCIDAD_DIAS);
  }
  return velocidad;
}

/**
 * Claves de los bloques de ConectOca que pueden fallar por separado. Viajan en
 * `fallos` para que el panel distinga "falló" de "no hay nada".
 */
export type BloqueConectOca = 'catalogo' | 'ventas' | 'velocidad';

/**
 * Corre un bloque de ConectOca sin tumbar la respuesta entera, pero dejando
 * constancia de que falló.
 *
 * El punto es que un fallo transitorio no se confunda nunca con "no hay
 * datos". Antes, un 500 o un timeout de PostgREST en el primer request después
 * de un arranque en frío terminaba en `catalogo: []`, que `withCacheSWR`
 * guardaba 30 minutos y la respuesta servía con `ok: true`: el panel mostraba
 * "Catálogo · 0 productos", "Valor del stock $0", Reposición vacía y una
 * Diferencia roja igual a menos el gasto entero, todo presentado como hecho.
 *
 * Ahora los fetchers lanzan, así que `withCacheSWR` no llega a cachear el
 * vacío (solo guarda lo que el fetcher devuelve), el fallback de acá vive un
 * solo request, y la clave queda en `fallos` para que el panel lo diga.
 */
async function sinRomper<T>(
  bloque: BloqueConectOca,
  fallback: T,
  fallos: BloqueConectOca[],
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[distribuidora-data] bloque "${bloque}" falló:`,
      e instanceof Error ? e.message : String(e));
    fallos.push(bloque);
    return fallback;
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth instanceof NextResponse) return auth;

  const config = getDistribuidoraConfig();
  if (!config) {
    return NextResponse.json(
      { ok: false, error: 'SHEET_DISTRIBUIDORA_ID no está configurada' },
      { status: 503 },
    );
  }

  try {
    const { searchParams } = req.nextUrl;

    const hoy = new Date();
    const defaultHasta = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const d2 = new Date(hoy.getFullYear(), hoy.getMonth() - 2, 1);
    const defaultDesde = `${d2.getFullYear()}-${String(d2.getMonth() + 1).padStart(2, '0')}`;

    const mesDesde   = searchParams.get('mesDesde')   ?? defaultDesde;
    const mesHasta   = searchParams.get('mesHasta')   ?? defaultHasta;
    const fechaDesde = searchParams.get('fechaDesde') ?? '';
    const fechaHasta = searchParams.get('fechaHasta') ?? '';

    // Los bloques de ConectOca (catálogo, ventas, velocidad) se calculan solo
    // a pedido. El consumidor principal de esta ruta NO es el panel: es el
    // dashboard (src/app/page.tsx), que de toda la respuesta lee únicamente
    // kpi.totalGastos y finDeMes.kpi.totalGastos. Calcularlos para él costaba
    // ~9 idas y vueltas a Supabase y ~14.000 filas por carga — dos barridos
    // paginados de orders + order_items, tres páginas de catálogo y dos
    // lecturas repetidas del trío categories/products/profiles — para datos
    // que después descartaba. En Netlify el proceso arranca en frío seguido,
    // así que el caché en memoria no lo amortizaba.
    //
    // Se omiten del JSON en vez de mandarlos vacíos: un 0 en `valorStock`
    // indistinguible de un valor real es justo la clase de dato que después
    // alguien lee de buena fe.
    const conConectOca = searchParams.get('incluirConectOca') === '1';

    const { desde, hasta } = getDateRange({ mesDesde, mesHasta, fechaDesde, fechaHasta });

    const cacheKey = `${CACHE_PREFIX}:${desde.toISOString()}:${hasta.toISOString()}`;
    const gastosFinDeMes = await withCacheSWR(cacheKey, () =>
      fetchGastosFacturas(config.id, 'todos', desde, hasta),
    );
    const HOY_ISO = hoyISOChile();
    const gastosHastaHoy = gastosFinDeMes.filter(r => r.fecha <= HOY_ISO);

    function agregar(gastosArr: typeof gastosFinDeMes) {
      const totalGastos = gastosArr.reduce((s, r) => s + r.monto, 0);
      const totalFacturas = gastosArr.length;

      const mesMap: Record<string, { mes: number; anio: number; monto: number }> = {};
      for (const r of gastosArr) {
        if (!r.mes || !r.anio) continue;
        const key = `${r.anio}-${String(r.mes).padStart(2, '0')}`;
        if (!mesMap[key]) mesMap[key] = { mes: r.mes, anio: r.anio, monto: 0 };
        mesMap[key].monto += r.monto;
      }
      const gastosPorMes = Object.entries(mesMap)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, v]) => ({ key, mes: getMesLabel(v.mes, v.anio), monto: v.monto }));

      const detalle = [...gastosArr]
        .sort((a, b) => b.fecha.localeCompare(a.fecha))
        .map(r => ({ fecha: r.fecha, proveedor: r.proveedor, monto: r.monto }));

      return {
        kpi: { totalGastos, totalFacturas },
        gastosPorMes,
        topProveedores: topProveedores(gastosArr),
        detalle,
      };
    }

    const hastaHoy = agregar(gastosHastaHoy);
    // `finDeMes` lleva todo lo que el panel muestra de un mes cuyos
    // vencimientos todavía no llegaron (KPIs, gráfico y top proveedores). Se
    // deja afuera `detalle` — una entrada por factura — porque nadie lo
    // consume y duplicaba el peso de la respuesta: el otro llamador de esta
    // ruta es el dashboard, que sólo lee finDeMes.kpi.totalGastos.
    const finDeMesFull = agregar(gastosFinDeMes);
    const finDeMes = {
      kpi: finDeMesFull.kpi,
      gastosPorMes: finDeMesFull.gastosPorMes,
      topProveedores: finDeMesFull.topProveedores,
    };

    // Bloque de gastos (Google Sheets), que es lo único que necesitan TODOS
    // los llamadores. Lo de ConectOca se agrega aparte y solo a pedido.
    const respuesta: Record<string, unknown> = {
      ok: true,
      kpi: { ...hastaHoy.kpi },
      gastosPorMes: hastaHoy.gastosPorMes,
      topProveedores: hastaHoy.topProveedores,
      detalle: hastaHoy.detalle,
      mesDesde,
      mesHasta,
      finDeMes,
    };

    if (conConectOca) {
      // El catálogo es foto de AHORA, no del período: `products.stock` es el
      // stock actual. Por eso la clave de caché no lleva el rango — se comparte
      // entre períodos — y la solapa Reposición ignora el filtro.
      const { desdeISO, hastaISO } = limitesUtcDelRango(
        desde.toISOString().slice(0, 10),
        hasta.toISOString().slice(0, 10),
      );

      // Cada bloque falla por su cuenta: que ConectOca esté caído no tiene por
      // qué tapar el gasto, que sale de la planilla. Lo que no puede pasar es
      // que el fallo se vea igual que un período sin datos — de ahí `fallos`.
      const fallos: BloqueConectOca[] = [];
      const [catalogo, ventas, velocidad, proveedoresSheet] = await Promise.all([
        // Foto de AHORA, no del período: la clave no lleva el rango.
        sinRomper('catalogo', [] as ProductoDistribuidora[], fallos,
          () => withCacheSWR(`${CACHE_PREFIX}:catalogo`, () => fetchCatalogoDistribuidora())),
        sinRomper('ventas', { total: 0, porLocal: {}, porProducto: [] } as VentasDistribuidora, fallos,
          () => withCacheSWR(`${CACHE_PREFIX}:ventas:${desdeISO}:${hastaISO}`,
            () => fetchVentasDistribuidora(desdeISO, hastaISO))),
        // Ventana fija de 30 días: la clave lleva el día de hoy para que se
        // renueve una vez por día y no en cada request.
        sinRomper('velocidad', {} as Record<string, number>, fallos,
          () => withCacheSWR(`${CACHE_PREFIX}:velocidad:${HOY_ISO}`, () => fetchVelocidadVenta(HOY_ISO))),
        // La planilla es una fuente aparte de ConectOca: que no esté cargada no
        // es un fallo del panel, así que esto va fuera de `sinRomper` (la
        // función ya se come su propio error y devuelve vacío).
        //
        // Va DENTRO del Promise.all y no después: en caché frío, mientras la
        // pestaña `Proveedores` no exista, el fetcher se come los 3 reintentos
        // de `readSheet` (esperas de 1s y 2s). Esperado afuera, eso eran ~3
        // segundos AGREGADOS al final; acá quedan escondidos detrás de las
        // lecturas de ConectOca que ya estaban corriendo. Y no es una vez en la
        // vida: en Netlify el proceso arranca en frío seguido, así que el caché
        // en memoria no lo amortiza.
        withCacheSWR(`${CACHE_PREFIX}:proveedores`, () => fetchProveedoresSheet()),
      ]);

      const valorStock = catalogo.reduce(
        (s, p) => s + (p.costoUnitario !== null ? p.stock * p.costoUnitario : 0),
        0,
      );

      const { catalogo: catalogoConProveedores, sinMatch: proveedoresSinMatch } =
        cruzarProveedores(catalogo, proveedoresSheet.pares);

      respuesta.kpi = { ...hastaHoy.kpi, valorStock, totalVentas: ventas.total };
      respuesta.catalogo = catalogoConProveedores;
      respuesta.proveedoresSinMatch = proveedoresSinMatch;
      // Dos conteos y no uno: una fila con proveedor y sin código es dato roto,
      // una con código y sin proveedor es carga todavía pendiente. Ver
      // ProveedoresParseados.
      respuesta.proveedoresFilasSinCodigo = proveedoresSheet.filasSinCodigo;
      respuesta.proveedoresFilasSinProveedor = proveedoresSheet.filasSinProveedor;
      respuesta.ventas = ventas;
      respuesta.velocidad = velocidad;
      respuesta.ventanaVelocidadDias = VENTANA_VELOCIDAD_DIAS;
      respuesta.fallos = fallos;
    }

    return NextResponse.json(respuesta);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error desconocido';
    console.error('[distribuidora-data]', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

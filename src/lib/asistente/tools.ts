/**
 * tools.ts
 * Definición de las 8 herramientas que puede usar el asistente virtual.
 * Cada nombre acá tiene que tener un handler con el mismo nombre en
 * handlers.ts (ver ASISTENTE_HANDLERS) — el dispatcher del endpoint del chat
 * los busca por nombre.
 */

import type { Tool } from '@anthropic-ai/sdk/resources/messages';

const FECHA_DESC = 'Formato YYYY-MM-DD.';

export const ASISTENTE_TOOLS: Tool[] = [
  {
    name: 'obtener_informe_periodo',
    description: 'KPIs completos de un período: ventas, gastos, margen, índice 60, desglose por sucursal, top proveedores y alertas automáticas. Es la herramienta principal para preguntas generales de un rango de fechas. OJO con el desglose "porSucursal": incluye una fila "Producción" cuyos gastos son REFERENCIALES — no están sumados en los campos "ventas"/"gastos"/"margen" del período, porque son insumos intercompañía que las sucursales ya pagan al comprarle el pan. Para el total del grupo usá siempre los campos "ventas" y "gastos" tal como vienen; NUNCA sumes las filas de porSucursal para recalcularlos, porque daría un gasto más alto que el real. Por el mismo motivo, el margen y el índice 60 de la fila Producción no tienen significado: no los calcules ni los comentes (su venta es solo la externa y su gasto es de todo lo producido).',
    input_schema: {
      type: 'object',
      properties: {
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
        sucursal: { type: 'string', description: 'Nombre exacto de una sucursal ("La Reina", "PV", "PT", "Bilbao") para filtrar a una sola. Omitir para todas.' },
      },
      required: ['fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'buscar_merma',
    description: 'Busca en TODO el histórico de merma (no solo un período corto) filtrando por producto, tipo, local y/o rango de meses. Usar para preguntas de merma de un producto específico, o para comparar merma entre meses distintos. Además de los totales agregados (porProducto, porLocal, porMes), el resultado trae registrosDetalle: la lista de movimientos individuales (fecha, producto, tipo, monto, local) tal como están en la planilla, más recientes primero — usala cuando pidan el detalle o quieran ver los movimientos uno por uno, no solo el total.',
    input_schema: {
      type: 'object',
      properties: {
        producto: { type: 'string', description: 'Substring del nombre del producto a buscar (ej. "palta"). Omitir para no filtrar por producto.' },
        tipo: { type: 'string', description: 'Tipo de merma exacto (ej. "Corporativo", "Verdura", "Produccion"). Omitir para no filtrar por tipo.' },
        local: { type: 'string', description: 'Nombre exacto de una sucursal ("La Reina", "PV", "PT", "Bilbao") para filtrar a una sola. Omitir para todas.' },
        mesDesde: { type: 'string', description: 'Mes de inicio, formato YYYY-MM. Omitir para desde el principio del histórico.' },
        mesHasta: { type: 'string', description: 'Mes de fin, formato YYYY-MM. Omitir para hasta el mes más reciente.' },
      },
      required: [],
    },
  },
  {
    name: 'buscar_gasto_proveedor',
    description: 'Busca en el histórico de gastos de los 4 locales agrupado por proveedor (ya con los nombres tipeados a mano unificados). Usar para preguntas tipo "cuánto le compramos a X proveedor".',
    input_schema: {
      type: 'object',
      properties: {
        proveedor: { type: 'string', description: 'Substring del nombre del proveedor (ej. "central mayorista"). Omitir para traer el ranking completo.' },
        mesDesde: { type: 'string', description: 'Mes de inicio, formato YYYY-MM. Omitir para desde el principio del histórico.' },
        mesHasta: { type: 'string', description: 'Mes de fin, formato YYYY-MM. Omitir para hasta el mes más reciente.' },
      },
      required: [],
    },
  },
  {
    name: 'buscar_producto_venta',
    description: 'Busca un producto específico por nombre en TODO el catálogo de ventas de ConectOca (Producción) — no solo el top 15 más vendido. Usar para preguntas sobre un producto puntual, incluida su participación porcentual sobre el total (para eso, llamar también a obtener_informe_periodo del mismo rango y calcular el % vos mismo). Cada resultado trae "porLocalIdentificado" (cuánto pidió cada sucursal — La Reina, PV, PT, Bilbao, resuelto por la cuenta de ConectOca que hizo cada pedido) y "sinIdentificar" (pedidos de canales que no son ninguna de las 4 sucursales, ej. despacho — normalmente muy chico o cero). porLocalIdentificado es un dato completo y real: si sinIdentificar sale en 0 (lo más común), decilo así de directo. Si sinIdentificar tiene algo, mencionalo de pasada, sin darle un peso que no tiene.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Substring del nombre del producto (ej. "sopaipilla").' },
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
      },
      required: ['nombre', 'fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'obtener_gasto_fijo',
    description: 'Costos fijos por local en un período (arriendo, servicios, etc.).',
    input_schema: {
      type: 'object',
      properties: {
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
      },
      required: ['fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'obtener_gasto_indirecto',
    description: 'Gasto indirecto por categoría en un período.',
    input_schema: {
      type: 'object',
      properties: {
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
      },
      required: ['fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'obtener_produccion',
    description: 'Totales de Producción (el área de ConectOca, no una de las 4 sucursales) en un período: ventas, gastos/costos, pedidos, deuda pendiente y top productos. Usar para preguntas de "cuánto vendió/gastó Producción" — es la fuente directa; no confundir con obtener_distribuidora (compras a proveedores externos) ni con buscar_producto_venta (un producto puntual). OJO con los tres campos de venta: "totalVentas" es la venta REAL de Producción y vale lo mismo que "panExterno" (pan a clientes externos) — es el número que hay que dar si preguntan cuánto vendió Producción. "ventasConectOca" es lo que Producción le vende a las propias sucursales: NO es venta del grupo, cada sucursal ya la registra como costo propio, así que sumarla la duplicaría; mencionala solo como volumen producido o venta interna si viene al caso. Su "gastos" tampoco suma al gasto del grupo: es referencial, ya contado en las Facturas del local.',
    input_schema: {
      type: 'object',
      properties: {
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
      },
      required: ['fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'obtener_distribuidora',
    description: 'Cuánto compró Distribuidora a proveedores externos en un período, y a quién. No incluye lo que le compraron los locales a Distribuidora — para eso usar buscar_gasto_proveedor con proveedor="distribuidora".',
    input_schema: {
      type: 'object',
      properties: {
        fechaDesde: { type: 'string', description: `Inicio del período. ${FECHA_DESC}` },
        fechaHasta: { type: 'string', description: `Fin del período. ${FECHA_DESC}` },
      },
      required: ['fechaDesde', 'fechaHasta'],
    },
  },
  {
    name: 'obtener_presupuesto',
    description: 'Presupuesto cargado por local y mes, para comparar contra lo real (usar obtener_informe_periodo para lo real del mismo local/mes).',
    input_schema: {
      type: 'object',
      properties: {
        local: { type: 'string', description: 'Nombre exacto de una sucursal ("La Reina", "PV", "PT", "Bilbao") para filtrar a una sola. Omitir para todas.' },
        mesDesde: { type: 'string', description: 'Mes de inicio, formato YYYY-MM. Omitir para desde el principio.' },
        mesHasta: { type: 'string', description: 'Mes de fin, formato YYYY-MM. Omitir para hasta el final.' },
      },
      required: [],
    },
  },
];

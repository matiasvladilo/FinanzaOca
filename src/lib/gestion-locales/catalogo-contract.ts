export const CATALOGO_API_PATH = '/api/gestion-locales/catalogos';
export const CATALOGOS = ['proveedor', 'tipo_merma', 'persona_retiro', 'producto_merma'] as const;
export type CatalogoNombre = (typeof CATALOGOS)[number];

/** Mismo techo que la columna de destino: mermas.tipo admite 120. */
export function catalogoLimite(catalogo: CatalogoNombre) {
  return catalogo === 'tipo_merma' ? 120 : 240;
}

export const CATALOGO_ETIQUETAS: Record<CatalogoNombre, string> = {
  proveedor: 'Proveedores',
  tipo_merma: 'Tipos de merma',
  persona_retiro: 'Personas de retiro corporativo',
  producto_merma: 'Productos de merma',
};

export type CatalogoEstado = 'pendiente' | 'aprobado' | 'inactivo' | 'descartado';

export function catalogoAdmiteDesactivacion(catalogo: CatalogoNombre) {
  return catalogo === 'proveedor' || catalogo === 'producto_merma';
}

export type CatalogoEntrada = {
  id: string;
  catalogo: CatalogoNombre;
  valor: string;
  estado: CatalogoEstado;
  fusionadoEn: string | null;
  /** Solo en producto_merma: el tipo de merma al que pertenece. */
  perteneceA: string | null;
  revision: number;
  creadoPor: string;
};

export const CATALOGO_COLUMNS = [
  'id', 'catalogo', 'valor', 'estado', 'fusionadoEn:fusionado_en', 'perteneceA:pertenece_a',
  'revision', 'creadoPor:created_by',
].join(',');

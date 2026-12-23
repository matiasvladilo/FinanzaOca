import 'server-only';

import { CATALOGO_COLUMNS, type CatalogoEntrada, type CatalogoNombre } from './catalogo-contract';
import type { DisponibilidadCatalogo, EntradaConRevision, GuardadoCatalogo } from './catalogo-input';
import { openRecordsRelay } from './records-staging';

export { RecordsStoreError as CatalogoStoreError } from './records-staging';

export async function openCatalogoStore(session: string | undefined) {
  const { call, readRows } = await openRecordsRelay(session, '/catalogos');

  return {
    list(catalogo: CatalogoNombre) {
      return readRows<CatalogoEntrada>('', new URLSearchParams({
        select: CATALOGO_COLUMNS, catalogo: 'eq.' + catalogo, order: 'valor.asc',
      }));
    },
    create(catalogo: CatalogoNombre, valor: string) {
      return call('/crear', null, { p_catalogo: catalogo, p_valor: valor });
    },
    async save({ catalogo, valor, motivo, id, revision, tipo, cambiarTipo }: GuardadoCatalogo) {
      await call('/guardar', null, {
        p_catalogo: catalogo, p_valor: valor, p_motivo: motivo, p_id: id,
        p_revision: revision, p_tipo: tipo, p_cambiar_tipo: cambiarTipo,
      });
    },
    async setAvailability({ id, revision, activo }: DisponibilidadCatalogo) {
      await call('/disponibilidad', null, { p_id: id, p_revision: revision, p_activo: activo });
    },
    async remove({ id, revision }: EntradaConRevision) {
      await call('/eliminar', null, { p_id: id, p_revision: revision });
    },
    /** Solo para producto_merma. `tipo` nulo limpia la pertenencia. */
    async assignType({ id, tipo, motivo }: { id: string; tipo: string | null; motivo: string }) {
      await call('/tipo', null, { p_id: id, p_tipo: tipo, p_motivo: motivo });
    },
    async resolve({ id, estado, destino, motivo }: {
      id: string; estado: 'aprobado' | 'descartado'; destino: string | null; motivo: string;
    }) {
      await call('/resolver', null, {
        p_id: id, p_estado: estado, p_destino: destino, p_motivo: motivo,
      });
    },
  };
}

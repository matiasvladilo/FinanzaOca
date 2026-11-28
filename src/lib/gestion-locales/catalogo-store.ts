import 'server-only';

import { CATALOGO_COLUMNS, type CatalogoEntrada, type CatalogoNombre } from './catalogo-contract';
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
    async resolve({ id, estado, destino, motivo }: {
      id: string; estado: 'aprobado' | 'descartado'; destino: string | null; motivo: string;
    }) {
      await call('/resolver', null, {
        p_id: id, p_estado: estado, p_destino: destino, p_motivo: motivo,
      });
    },
  };
}

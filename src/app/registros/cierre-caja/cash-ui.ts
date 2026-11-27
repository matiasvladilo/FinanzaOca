export const cashCurrency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' });
export const cashPayments = [
  { name: 'efectivo', label: 'Efectivo final' },
  { name: 'tarjetas', label: 'Tarjetas' },
  { name: 'transferencias', label: 'Transferencias' },
] as const;

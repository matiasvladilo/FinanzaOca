# Traspasos financieros

- [x] Registrar traspasos de factura e internos y aplicar permisos por participación en servidor y PostgreSQL.
- [x] Verificar reservas de factura, confirmación, observación, reapertura, cancelación y auditoría.
- [x] Habilitar el formulario, el listado y el historial por traspaso en el entorno aislado.
- [x] Verificar importes por sucursal, consolidado y fechas de imputación con datos de prueba.

Un traspaso de factura reserva saldo de una factura de gasto registrada en el local de origen. Los estados Pendiente, Observado y Confirmado consumen saldo. Cancelar libera la reserva. Los traspasos internos requieren una observación.

El local de destino o un administrador confirma. Un participante o un administrador puede observar. El origen o un administrador puede volver a enviar un traspaso observado. El administrador cancela con motivo. Confirmar y revertir un efecto en un período cerrado requiere autorización administrativa explícita.

La fecha de imputación se guarda al crear. Cada traspaso confirmado representa dos ajustes de igual magnitud y signo opuesto. La primera comprobación usa los ajustes de staging y los compara con valores de venta y gasto de prueba. La integración con los indicadores existentes debe respetar la procedencia de Google Sheets y Supabase para evitar reaplicar traspasos históricos.

La migración `20261126211047` quedó registrada únicamente en staging. Se enviaron tres reservas concurrentes de $400.000 contra una factura de $1.000.000. El servidor aceptó dos y rechazó la tercera por saldo. Se verificaron el reintento, la autorización para confirmar o cancelar en un período cerrado y la exclusión de un local ajeno. Con un traspaso de $400.000 confirmado se comprobó el ajuste por local, el efecto consolidado de $0 y la conservación del monto y número de cheque originales.

Con ventas ficticias de $2.000.000 en origen y $1.000.000 en destino, y gastos originales respectivos de $1.000.000 y $300.000, el gasto ajustado fue $600.000 y $700.000. Las relaciones gasto/ventas resultaron 30 % y 70 %, y el gasto consolidado siguió en $1.300.000.

Se verificaron navegación, historial y ajustes en Chrome a 375 y 1280 px. Pasaron 173 pruebas Vitest locales, 44 del entorno aislado y el puente, ESLint dirigido y TypeScript de `src/`.

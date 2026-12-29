'use client';

import AnalysisTransitionNotice from '@/components/layout/AnalysisTransitionNotice';
import type { GastosEnTransicion, OrigenGasto } from '@/types/api';
import { useState, useMemo, useEffect, useRef } from 'react';
import { getLocalRestriction } from '@/lib/session-client';
import { esMesActualChile, esMesFuturoChile, hoyISOChile } from '@/lib/date-utils';
import {
  AreaChart, Area,
  LineChart, Line,
  BarChart, Bar,
  PieChart, Pie, Legend,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LabelList, Cell,
} from 'recharts';
import {
  Calendar, ChevronDown,
  Download, TrendingUp, TrendingDown,
  DollarSign, ShoppingCart,
  BarChart2, Receipt, Activity, LayoutGrid, GitCompare, Wallet,
  Maximize2, List as ListIcon, PieChart as PieChartIcon,
} from 'lucide-react';
import clsx from 'clsx';
import MonthMultiSelect from '@/components/ui/MonthMultiSelect';
import { ComparisonPanel } from '@/components/ui/ComparisonPanel';
import { exportToCSV } from '@/lib/csv-export';
import { toast } from '@/components/ui/Toast';
import { getSucursalColor } from '@/config/sucursales';
import FacturasSinFecha, { type FacturaSinFecha } from '@/components/dashboard/FacturasSinFecha';
import SucursalFilter from '@/components/ui/SucursalFilter';
import Header from '@/components/layout/Header';

// ─── tipos ───────────────────────────────────────────────
type Periodo = '7D' | '14D' | '30D';
type Metrica = 'ventas' | 'gastos' | 'ambos';
type TipoGrafico = 'area' | 'linea' | 'barras';
// ─── datos crudos por período (fallback sin conexión) ────
const rawData: Record<Periodo, { fecha: string; ventas: number; gastos: number }[]> = {
  '7D': [
    { fecha: 'Lun', ventas: 4800000, gastos: 2100000 },
    { fecha: 'Mar', ventas: 3900000, gastos: 1950000 },
    { fecha: 'Mié', ventas: 5200000, gastos: 2400000 },
    { fecha: 'Jue', ventas: 7100000, gastos: 3200000 },
    { fecha: 'Vie', ventas: 6400000, gastos: 2900000 },
    { fecha: 'Sáb', ventas: 8900000, gastos: 3600000 },
    { fecha: 'Dom', ventas: 6200000, gastos: 2700000 },
  ],
  '14D': [
    { fecha: 'Jun 17', ventas: 3600000, gastos: 1700000 },
    { fecha: 'Jun 18', ventas: 4200000, gastos: 1900000 },
    { fecha: 'Jun 19', ventas: 3800000, gastos: 1800000 },
    { fecha: 'Jun 20', ventas: 5100000, gastos: 2300000 },
    { fecha: 'Jun 21', ventas: 4700000, gastos: 2100000 },
    { fecha: 'Jun 22', ventas: 8200000, gastos: 3400000 },
    { fecha: 'Jun 23', ventas: 6100000, gastos: 2600000 },
    { fecha: 'Jun 24', ventas: 4800000, gastos: 2100000 },
    { fecha: 'Jun 25', ventas: 3900000, gastos: 1950000 },
    { fecha: 'Jun 26', ventas: 5200000, gastos: 2400000 },
    { fecha: 'Jun 27', ventas: 7100000, gastos: 3200000 },
    { fecha: 'Jun 28', ventas: 6400000, gastos: 2900000 },
    { fecha: 'Jun 29', ventas: 8900000, gastos: 3600000 },
    { fecha: 'Jun 30', ventas: 6200000, gastos: 2700000 },
  ],
  '30D': [
    { fecha: 'Jun 01', ventas: 3200000, gastos: 1500000 },
    { fecha: 'Jun 04', ventas: 3800000, gastos: 1750000 },
    { fecha: 'Jun 07', ventas: 3500000, gastos: 1600000 },
    { fecha: 'Jun 10', ventas: 4200000, gastos: 1900000 },
    { fecha: 'Jun 13', ventas: 3900000, gastos: 1800000 },
    { fecha: 'Jun 16', ventas: 3100000, gastos: 1450000 },
    { fecha: 'Jun 19', ventas: 5800000, gastos: 2600000 },
    { fecha: 'Jun 22', ventas: 7200000, gastos: 3200000 },
    { fecha: 'Jun 25', ventas: 6100000, gastos: 2700000 },
    { fecha: 'Jun 28', ventas: 4800000, gastos: 2100000 },
    { fecha: 'Jun 30', ventas: 6200000, gastos: 2700000 },
  ],
};



const fmt = (v: number) => v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(1)}M` : `$${(v / 1000).toFixed(0)}k`;
const fmtFull = (v: number) => `$${v.toLocaleString('es-CL')}`;

// ─── Tipo fila del gráfico ────────────────────────────────
type ChartRow = {
  fecha: string; ventas: number; gastos: number;
  ventasComp?: number; gastosComp?: number; fechaComp?: string;
};
type MultiChartRow = Record<string, string | number>;
type LocalDef = { local: string; color: string; idx: number };
type ProductionMonth = { ventas: number; gastos: number };
const PRODUCCION_LOCAL = 'Producción';

// ─── Tooltip custom ──────────────────────────────────────
const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  const main = payload.filter((p: any) => !String(p.dataKey).endsWith('Comp'));
  const comp = payload.filter((p: any) => String(p.dataKey).endsWith('Comp'));
  const fechaComp = payload[0]?.payload?.fechaComp;

  return (
    <div
      style={{
        background: 'rgba(10,14,28,0.88)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
        border: '1px solid rgba(255,255,255,0.08)',
        borderRadius: 12,
        boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
        padding: '10px 14px',
        minWidth: 195,
        fontSize: 12,
      }}
    >
      {/* Header */}
      <div style={{ marginBottom: 9, paddingBottom: 7, borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
        <span style={{ fontWeight: 700, fontSize: 13, color: 'rgba(255,255,255,0.92)', letterSpacing: '-0.01em' }}>{label}</span>
      </div>

      {/* Período actual */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {main.map((p: any) => {
          const matchComp = comp.find((c: any) => c.name.replace(' Comp', '') === p.name || c.dataKey === p.dataKey + 'Comp');
          const delta = matchComp && matchComp.value > 0
            ? ((p.value - matchComp.value) / matchComp.value) * 100
            : null;
          const barColor = p.color ?? p.fill;
          return (
            <div key={p.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{
                  width: 8, height: 8, borderRadius: '50%',
                  background: barColor,
                  display: 'inline-block', flexShrink: 0,
                  boxShadow: `0 0 6px ${barColor}88`,
                }} />
                <span style={{ color: 'rgba(255,255,255,0.55)', fontSize: 11 }}>{p.name}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <span style={{ fontWeight: 700, color: 'rgba(255,255,255,0.9)', fontVariantNumeric: 'tabular-nums' }}>{fmtFull(p.value)}</span>
                {delta !== null && (
                  <span style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 20,
                    background: delta >= 0 ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                    color: delta >= 0 ? '#4ade80' : '#f87171',
                    letterSpacing: '-0.01em',
                  }}>
                    {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)}%
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Período comparado */}
      {comp.length > 0 && (
        <>
          <div style={{ margin: '9px 0 7px', borderTop: '1px dashed rgba(255,255,255,0.07)', paddingTop: 7 }}>
            {fechaComp && (
              <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                vs {fechaComp}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {comp.map((p: any) => (
              <div key={p.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: p.color ?? p.fill, opacity: 0.4, display: 'inline-block', flexShrink: 0 }} />
                  <span style={{ color: 'rgba(255,255,255,0.35)', fontSize: 11 }}>{p.name.replace(' Comp', '')}</span>
                </div>
                <span style={{ fontWeight: 600, color: 'rgba(255,255,255,0.45)', fontVariantNumeric: 'tabular-nums' }}>{fmtFull(p.value)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

// ─── Componente del gráfico interactivo ──────────────────
function InteractiveChart({
  data, metrica, tipo, hasComp, localDefs, localName, showPresupuesto,
}: {
  data: ChartRow[] | MultiChartRow[];
  metrica: Metrica;
  tipo: TipoGrafico;
  hasComp?: boolean;
  localDefs?: LocalDef[];
  localName?: string;
  showPresupuesto?: boolean;
}) {
  const yFmt = (v: number) => fmt(v);
  const showVentas = metrica === 'ventas' || metrica === 'ambos';
  const showGastos = metrica === 'gastos' || metrica === 'ambos';
  const isMulti = !!localDefs && localDefs.length >= 2;

  // Colores según local seleccionado (o defaults genéricos)
  const colorVentas = localName ? getSucursalColor(localName) : '#3B82F6';
  const colorGastos = localName ? getSucursalColor(localName) + 'AA' : '#EF4444';
  const isBar = tipo === 'barras';

  // Totales por local (solo modo multi)
  const mDataForTotals = isMulti ? data as MultiChartRow[] : [];
  const localTotals = isMulti ? localDefs!.map(d => ({
    ...d,
    ventas: mDataForTotals.reduce((s, r) => s + (((r[`ventas_${d.idx}`]) as number) ?? 0), 0),
    gastos: mDataForTotals.reduce((s, r) => s + (((r[`gastos_${d.idx}`]) as number) ?? 0), 0),
  })) : [];

  // ── Leyenda lateral ───────────────────────────────────────
  const SideLegend = () => (
    <div className="flex flex-col gap-3 justify-center pl-4 border-l" style={{ minWidth: 130, borderColor: 'var(--border)' }}>
      {isMulti ? (
        localTotals.map(d => (
          <div key={d.idx} className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: d.color }} />
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-2)' }}>{d.local}</span>
            </div>
            {showVentas && (
              <div className="text-[10px] pl-4 font-medium" style={{ color: d.color }}>
                V: {fmt(d.ventas)}
              </div>
            )}
            {showGastos && (
              <div className="text-[10px] pl-4" style={{ color: d.color, opacity: 0.65 }}>
                G: {fmt(d.gastos)}
              </div>
            )}
          </div>
        ))
      ) : (
        [
          ...(showVentas ? [{ key: 'v', color: colorVentas, label: 'Ventas' }] : []),
          ...(showGastos ? [{ key: 'g', color: colorGastos, label: 'Gastos' }] : []),
          ...(hasComp && showVentas ? [{ key: 'vc', color: colorVentas, label: 'Ventas comp.', dashed: true }] : []),
          ...(hasComp && showGastos ? [{ key: 'gc', color: colorGastos, label: 'Gastos comp.', dashed: true }] : []),
          ...(showPresupuesto ? [{ key: 'pres', color: '#EF4444', label: 'Presupuesto' }] : []),
        ].map(item => (
          <div key={item.key} className="flex items-center gap-2">
            <div className="flex-shrink-0 flex items-center justify-center" style={{ width: 18 }}>
              {(item as { dashed?: boolean }).dashed ? (
                <svg width="18" height="8" viewBox="0 0 18 8">
                  <line x1="0" y1="4" x2="18" y2="4" stroke={item.color} strokeWidth="2" strokeDasharray="4 2" />
                </svg>
              ) : (
                <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: item.color }} />
              )}
            </div>
            <span className="text-[11px] leading-tight" style={{ color: 'var(--text-3)' }}>{item.label}</span>
          </div>
        ))
      )}
    </div>
  );

  const barLabel = (key: string) => isBar ? (
    <LabelList dataKey={key} position="top"
      formatter={(v: unknown) => typeof v === 'number' && v > 0 ? fmt(v) : ''}
      style={{ fontSize: '9px', fill: 'var(--chart-axis)', fontWeight: 600 }} />
  ) : null;

  const commonChildren = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
      <XAxis dataKey="fecha" tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} />
      <YAxis tick={{ fontSize: 10, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} tickFormatter={yFmt} width={52} />
      <Tooltip
        content={<CustomTooltip />}
        cursor={isBar
          ? { fill: 'rgba(255,255,255,0.04)', radius: 4 }
          : { stroke: 'rgba(255,255,255,0.18)', strokeWidth: 1, strokeDasharray: '4 3' }
        }
        wrapperStyle={{ outline: 'none' }}
        animationDuration={120}
      />
    </>
  );

  const wrap = (chart: React.ReactNode) => (
    <div className="flex items-stretch gap-2">
      <div className="flex-1 min-w-0">{chart}</div>
      <div className="hidden sm:flex"><SideLegend /></div>
    </div>
  );

  // ── Modo multi-local: una serie por local ────────────────
  if (isMulti) {
    const mData = data as MultiChartRow[];
    if (tipo === 'area') return wrap(
      <ResponsiveContainer width="100%" height={260}>
        <AreaChart data={mData} style={{ background: 'transparent' }}>
          <defs>
            {localDefs!.map(d => (
              <linearGradient key={d.idx} id={`gML${d.idx}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={d.color} stopOpacity={0.15} />
                <stop offset="95%" stopColor={d.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          {commonChildren}
          {localDefs!.flatMap(d => [
            showVentas && <Area key={`v${d.idx}`} type="monotone" dataKey={`ventas_${d.idx}`} name={d.local}
              stroke={d.color} strokeWidth={2.5} fill={`url(#gML${d.idx})`}
              dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />,
            showGastos && <Area key={`g${d.idx}`} type="monotone" dataKey={`gastos_${d.idx}`} name={`${d.local} Gastos`}
              stroke={d.color} strokeWidth={1.5} strokeDasharray="5 3" fill="none"
              dot={false} activeDot={{ r: 4 }} />,
          ])}
        </AreaChart>
      </ResponsiveContainer>
    );

    if (tipo === 'linea') return wrap(
      <ResponsiveContainer width="100%" height={260}>
        <LineChart data={mData} style={{ background: 'transparent' }}>
          {commonChildren}
          {localDefs!.flatMap(d => [
            showVentas && <Line key={`v${d.idx}`} type="monotone" dataKey={`ventas_${d.idx}`} name={d.local}
              stroke={d.color} strokeWidth={2.5}
              dot={{ r: 3, fill: d.color, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} />,
            showGastos && <Line key={`g${d.idx}`} type="monotone" dataKey={`gastos_${d.idx}`} name={`${d.local} Gastos`}
              stroke={d.color} strokeWidth={1.5} strokeDasharray="5 3"
              dot={false} activeDot={{ r: 4 }} />,
          ])}
        </LineChart>
      </ResponsiveContainer>
    );

    return wrap(
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={mData} barCategoryGap="25%" barGap={2} margin={{ top: 22 }} style={{ background: 'transparent' }}>
          <defs>
            {localDefs!.map(d => (
              <pattern key={`hatch_${d.idx}`} id={`hatch_${d.idx}`} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                <rect width="6" height="6" fill={d.color} fillOpacity={0.15} />
                <line x1="0" y1="0" x2="0" y2="6" stroke={d.color} strokeWidth="2.5" strokeOpacity={0.75} />
              </pattern>
            ))}
          </defs>
          {commonChildren}
          {localDefs!.flatMap(d => [
            <Bar key={`v${d.idx}`} dataKey={`ventas_${d.idx}`} name={d.local}
              fill={d.color} opacity={showVentas ? 1 : 0} radius={[4, 4, 0, 0]}
              activeBar={{ fill: d.color, opacity: 0.85, filter: 'brightness(1.25)' }}>
              {showVentas ? barLabel(`ventas_${d.idx}`) : null}
            </Bar>,
            <Bar key={`g${d.idx}`} dataKey={`gastos_${d.idx}`} name={`${d.local} Gastos`}
              fill={showGastos ? `url(#hatch_${d.idx})` : d.color} opacity={showGastos ? 1 : 0} radius={[4, 4, 0, 0]}
              activeBar={{ fill: d.color, opacity: 0.75 }}>
              {showGastos ? barLabel(`gastos_${d.idx}`) : null}
            </Bar>,
            <Bar key={`pres${d.idx}`} dataKey={`presupuesto_${d.idx}`} name={`${d.local} Presup.`}
              fill="#EF4444" opacity={showPresupuesto ? 0.55 : 0} radius={[4, 4, 0, 0]}
              activeBar={{ fill: '#EF4444', opacity: 0.8 }}>
              {showPresupuesto ? barLabel(`presupuesto_${d.idx}`) : null}
            </Bar>,
          ])}
        </BarChart>
      </ResponsiveContainer>
    );
  }

  // ── Modo normal / comparación de período ─────────────────
  const sData = data as ChartRow[];
  if (tipo === 'area') return wrap(
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={sData} style={{ background: 'transparent' }}>
        <defs>
          <linearGradient id="gV" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={colorVentas} stopOpacity={0.15} /><stop offset="95%" stopColor={colorVentas} stopOpacity={0} />
          </linearGradient>
          <linearGradient id="gG" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={colorGastos} stopOpacity={0.12} /><stop offset="95%" stopColor={colorGastos} stopOpacity={0} />
          </linearGradient>
        </defs>
        {commonChildren}
        {showVentas && <Area type="monotone" dataKey="ventas" name="Ventas" stroke={colorVentas} strokeWidth={3} fill="url(#gV)" dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />}
        {showGastos && <Area type="monotone" dataKey="gastos" name="Gastos" stroke={colorGastos} strokeWidth={2.5} fill="url(#gG)" dot={false} activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2 }} />}
        {hasComp && showVentas && <Area type="monotone" dataKey="ventasComp" name="Ventas (comp.)" stroke={colorVentas} strokeWidth={2} strokeDasharray="5 3" fill="none" dot={false} activeDot={{ r: 4 }} />}
        {hasComp && showGastos && <Area type="monotone" dataKey="gastosComp" name="Gastos (comp.)" stroke={colorGastos} strokeWidth={2} strokeDasharray="5 3" fill="none" dot={false} activeDot={{ r: 4 }} />}
      </AreaChart>
    </ResponsiveContainer>
  );

  if (tipo === 'linea') return wrap(
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={sData} style={{ background: 'transparent' }}>
        {commonChildren}
        {showVentas && <Line type="monotone" dataKey="ventas" name="Ventas" stroke={colorVentas} strokeWidth={2.5} dot={{ r: 3, fill: colorVentas, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} />}
        {showGastos && <Line type="monotone" dataKey="gastos" name="Gastos" stroke={colorGastos} strokeWidth={2.5} dot={{ r: 3, fill: colorGastos, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} />}
        {hasComp && showVentas && <Line type="monotone" dataKey="ventasComp" name="Ventas (comp.)" stroke={colorVentas} strokeWidth={2} strokeDasharray="5 3" dot={false} activeDot={{ r: 4 }} />}
        {hasComp && showGastos && <Line type="monotone" dataKey="gastosComp" name="Gastos (comp.)" stroke={colorGastos} strokeWidth={2} strokeDasharray="5 3" dot={false} activeDot={{ r: 4 }} />}
      </LineChart>
    </ResponsiveContainer>
  );

  return wrap(
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={sData} barCategoryGap="30%" barGap={2} margin={{ top: 22 }} style={{ background: 'transparent' }}>
        <defs>
          <pattern id="hatch_single" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <rect width="6" height="6" fill={colorGastos} fillOpacity={0.15} />
            <line x1="0" y1="0" x2="0" y2="6" stroke={colorGastos} strokeWidth="2.5" strokeOpacity={0.75} />
          </pattern>
          <pattern id="hatch_single_comp" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <rect width="6" height="6" fill={colorGastos} fillOpacity={0.08} />
            <line x1="0" y1="0" x2="0" y2="6" stroke={colorGastos} strokeWidth="2.5" strokeOpacity={0.4} />
          </pattern>
        </defs>
        {commonChildren}
        {showVentas && <Bar dataKey="ventas" name="Ventas" fill={colorVentas} radius={[4, 4, 0, 0]} activeBar={{ fill: colorVentas, opacity: 0.85, filter: 'brightness(1.25)' }}>{barLabel('ventas')}</Bar>}
        {showGastos && <Bar dataKey="gastos" name="Gastos" fill="url(#hatch_single)" radius={[4, 4, 0, 0]} activeBar={{ fill: colorGastos, opacity: 0.85 }}>{barLabel('gastos')}</Bar>}
        {hasComp && showVentas && <Bar dataKey="ventasComp" name="Ventas (comp.)" fill={colorVentas} opacity={0.5} radius={[4, 4, 0, 0]} activeBar={{ fill: colorVentas, opacity: 0.75 }}>{barLabel('ventasComp')}</Bar>}
        {hasComp && showGastos && <Bar dataKey="gastosComp" name="Gastos (comp.)" fill="url(#hatch_single_comp)" radius={[4, 4, 0, 0]} activeBar={{ fill: colorGastos, opacity: 0.75 }}>{barLabel('gastosComp')}</Bar>}
        {showPresupuesto && <Bar dataKey="presupuesto" name="Presupuesto" fill="#EF4444" opacity={0.55} radius={[4, 4, 0, 0]} activeBar={{ fill: '#EF4444', opacity: 0.8 }}>{barLabel('presupuesto')}</Bar>}
      </BarChart>
    </ResponsiveContainer>
  );
}

// ─── Helpers ─────────────────────────────────────────────
const MESES_LABELS = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
function keyToLabel(key: string) {
  const [anio, mes] = key.split('-');
  return `${MESES_LABELS[parseInt(mes, 10)]} ${anio}`;
}

// Paleta para el gráfico de torta de Top Proveedores (hasta 8 proveedores,
// ver el slice(0, 8) de buildTopProveedores).
const PIE_COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#EF4444', '#06B6D4', '#84CC16'];

// ── Helpers para selección de meses múltiples ────────────────────────────
/** Mes actual si está en la lista, si no el más reciente disponible. */
function mesDefault(meses: string[]): string {
  const hoy = new Date();
  const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  return meses.includes(mesActual) ? mesActual : meses[meses.length - 1];
}

function permiteGastosFuturos(meses: ReadonlySet<string>, modoGastos: 'total' | 'hastaHoy') {
  if (meses.size !== 1) return false;
  const [mes] = meses;
  return esMesFuturoChile(mes) || (esMesActualChile(mes) && modoGastos === 'total');
}
/** ¿La lista ordenada de meses "YYYY-MM" es una secuencia consecutiva? */
function esContiguo(meses: string[]): boolean {
  for (let i = 1; i < meses.length; i++) {
    const [y0, m0] = meses[i - 1].split('-').map(Number);
    const [y1, m1] = meses[i].split('-').map(Number);
    if ((y1 * 12 + m1) - (y0 * 12 + m0) !== 1) return false;
  }
  return true;
}
/** Label para un conjunto de meses: 1 mes → el mes; contiguos → rango "A – B";
 *  hasta 4 sueltos → lista separada por comas; más → "N meses". */
function formatMesesLabel(mesesOrdenados: string[]): string {
  if (mesesOrdenados.length === 0) return 'Sin período';
  if (mesesOrdenados.length === 1) return keyToLabel(mesesOrdenados[0]);
  if (esContiguo(mesesOrdenados)) {
    return `${keyToLabel(mesesOrdenados[0])} – ${keyToLabel(mesesOrdenados[mesesOrdenados.length - 1])}`;
  }
  if (mesesOrdenados.length <= 4) return mesesOrdenados.map(keyToLabel).join(', ');
  return `${mesesOrdenados.length} meses`;
}

type MesSlice = { ventas: number; efectivo: number; tarjeta: number; transf: number };
type DiaCaja = { fecha: string; local: string; ventas: number; efectivo: number; tarjeta: number; transf: number };
type DiaGasto = { fecha: string; mesKey?: string; sucursal: string; monto: number; proveedor?: string; subtipo?: string; origenDatos?: OrigenGasto };

// Obtiene el lunes de la semana de una fecha ISO
// FIX: no usar toISOString() — da fecha UTC, en UTC-3 devuelve domingo en lugar de lunes
function getLunesSemana(isoDate: string): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (isNaN(date.getTime())) return isoDate;
  const day = date.getDay(); // 0=Dom, 1=Lun, ..., 6=Sab
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(y, m - 1, d + diffToMonday, 0, 0, 0, 0);
  if (isNaN(monday.getTime())) return isoDate;
  // Construir YYYY-MM-DD desde partes LOCALES — nunca toISOString() (da UTC)
  const my = monday.getFullYear();
  const mm = String(monday.getMonth() + 1).padStart(2, '0');
  const md = String(monday.getDate()).padStart(2, '0');
  return `${my}-${mm}-${md}`;
}

function formatDayLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${parseInt(d)}/${parseInt(m)}`;
}
function formatWeekLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `Sem ${parseInt(d)}/${parseInt(m)}`;
}

// ─── Cuerpo de "Proyección de Ventas" (chico en la card, grande en el modal) ──
interface ProyeccionRow {
  local: string;
  real: number;
  restante: number;
  proyeccion: number;
  diasConRegistros: number;
  totalDias: number;
  color: string;
}
function ProyeccionBody({ data, total, height = 200 }: { data: ProyeccionRow[]; total: number; height?: number }) {
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical" barCategoryGap="20%" margin={{ left: 4, right: 16, top: 4, bottom: 4 }}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="local" tick={{ fontSize: 11, fill: 'var(--chart-axis)' }} axisLine={false} tickLine={false} width={58} />
          <Tooltip
            cursor={{ fill: 'rgba(255,255,255,0.04)' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0]?.payload;
              return (
                <div className="rounded-xl shadow-lg px-3 py-2.5 text-[11px]"
                  style={{ background: 'var(--card)', border: '1px solid var(--border-2)', color: 'var(--text)' }}>
                  <p className="font-bold mb-1.5">{d.local}</p>
                  <p style={{ color: 'var(--text-3)' }}>Real: <span className="font-semibold" style={{ color: d.color }}>{fmtFull(d.real)}</span></p>
                  <p style={{ color: 'var(--text-3)' }}>Proyección: <span className="font-semibold" style={{ color: 'var(--text)' }}>{fmtFull(d.proyeccion)}</span></p>
                  <p className="text-[10px] mt-1" style={{ color: 'var(--text-3)' }}>{d.diasConRegistros} días con registros / {d.totalDias} días del mes</p>
                </div>
              );
            }}
          />
          <Bar dataKey="real" stackId="p" name="Real" radius={[0, 0, 0, 0]}>
            {data.map((d, i) => <Cell key={i} fill={d.color} />)}
          </Bar>
          <Bar dataKey="restante" stackId="p" name="Proyección restante" radius={[0, 4, 4, 0]}>
            {data.map((d, i) => <Cell key={i} fill={d.color} fillOpacity={0.2} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="mt-3 space-y-2">
        {data.map(d => (
          <div key={d.local} className="flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full" style={{ background: d.color }} />
              <span style={{ color: 'var(--text-2)' }}>{d.local}</span>
            </div>
            <span className="font-bold" style={{ color: 'var(--text)' }}>{fmtFull(d.proyeccion)}</span>
          </div>
        ))}
        <div className="flex items-center justify-between border-t pt-2 text-[11px]" style={{ borderColor: 'var(--border)' }}>
          <span className="font-bold uppercase tracking-wide" style={{ color: 'var(--text)' }}>Total</span>
          <span className="font-bold" style={{ color: 'var(--text)' }}>{fmtFull(total)}</span>
        </div>
      </div>
    </>
  );
}

// ─── Modal de detalle de proveedor ────────────────────────
function ProveedorModal({
  nombre,
  detalle,
  onClose,
}: {
  nombre: string;
  detalle: { total: number; meses: [string, number][]; locales: [string, number][] };
  onClose: () => void;
}) {
  const maxMes = Math.max(...detalle.meses.map(([, v]) => v), 1);
  const mesLabel = (k: string) => {
    const [y, m] = k.split('-');
    return `${['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][parseInt(m)-1]} ${y}`;
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden"
        style={{ background: 'var(--card)', border: '1px solid var(--border)' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <p className="text-[11px] font-bold tracking-widest text-gray-400 uppercase mb-0.5">Proveedor</p>
            <h2 className="text-[18px] font-bold" style={{ color: 'var(--text)' }}>{nombre}</h2>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-[10px] text-gray-400">Total período</p>
              <p className="text-[16px] font-bold text-blue-600">{fmtFull(detalle.total)}</p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors text-gray-400 text-lg leading-none"
            >✕</button>
          </div>
        </div>

        {/* Body */}
        <div className="px-6 py-5 grid grid-cols-2 gap-6">
          {/* Por mes */}
          <div>
            <p className="text-[10px] font-bold tracking-widest text-gray-400 uppercase mb-3">Evolución mensual</p>
            <div className="space-y-2.5">
              {detalle.meses.length === 0
                ? <p className="text-[11px] text-gray-400">Sin datos</p>
                : detalle.meses.map(([k, v]) => (
                  <div key={k} className="flex items-center gap-2.5">
                    <span className="text-[11px] text-gray-500 w-16 shrink-0">{mesLabel(k)}</span>
                    <div className="flex-1 bg-gray-100 rounded-full h-2">
                      <div className="h-2 rounded-full bg-blue-400 transition-all" style={{ width: `${(v / maxMes) * 100}%` }} />
                    </div>
                    <span className="text-[11px] font-semibold text-blue-600 w-24 text-right">{fmtFull(v)}</span>
                  </div>
                ))
              }
            </div>
          </div>

          {/* Por local */}
          <div>
            <p className="text-[10px] font-bold tracking-widest text-gray-400 uppercase mb-3">Por local</p>
            <div className="space-y-2.5">
              {detalle.locales.length === 0
                ? <p className="text-[11px] text-gray-400">Sin datos</p>
                : detalle.locales.map(([loc, v]) => {
                  const pct = detalle.total > 0 ? (v / detalle.total) * 100 : 0;
                  return (
                    <div key={loc} className="flex items-center gap-2.5">
                      <span className="text-[11px] text-gray-500 w-16 shrink-0 truncate">{loc}</span>
                      <div className="flex-1 bg-gray-100 rounded-full h-2">
                        <div className="h-2 rounded-full bg-purple-400 transition-all" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-[11px] font-semibold text-purple-600 w-24 text-right">{fmtFull(v)}</span>
                    </div>
                  );
                })
              }
            </div>
            {detalle.locales.length > 0 && (
              <div className="mt-4 pt-3 border-t flex justify-between text-[11px]" style={{ borderColor: 'var(--border)' }}>
                <span className="text-gray-400">% mayor local</span>
                <span className="font-bold" style={{ color: 'var(--text)' }}>
                  {detalle.locales[0]?.[0]} · {detalle.total > 0 ? ((detalle.locales[0]?.[1] / detalle.total) * 100).toFixed(0) : 0}%
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="px-6 pb-5">
          <p className="text-[10px] text-gray-400 text-center">Hacé click fuera o en ✕ para cerrar</p>
        </div>
      </div>
    </div>
  );
}

// ─── Tipo presupuesto (eliminado — ahora se calcula como 50% de ventas) ───────

function ssGet(key: string, fallback: string): string {
  try { return sessionStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

// ─── Página principal ─────────────────────────────────────
export default function VentasPage() {
  const [localSel, setLocalSel] = useState<string[]>([]);
  const [metrica, setMetrica] = useState<Metrica>('ambos');
  const [tipoGrafico, setTipoGrafico] = useState<TipoGrafico>('barras');
  const dateRef  = useRef<HTMLDivElement>(null);
  // ── Estado raw desde Sheets ──────────────────────────────
  const [rawLocalMes, setRawLocalMes] = useState<Record<string, Record<string, MesSlice>>>({});
  const [rawGastosMesHastaHoy, setRawGastosMesHastaHoy] = useState<Record<string, number>>({});
  const [rawGastosMesFinDeMes, setRawGastosMesFinDeMes] = useState<Record<string, number>>({});
  const [rawGastosMesSucursalHastaHoy, setRawGastosMesSucursalHastaHoy] = useState<Record<string, Record<string, number>>>({});
  const [rawGastosMesSucursalFinDeMes, setRawGastosMesSucursalFinDeMes] = useState<Record<string, Record<string, number>>>({});
  const [rawDiasCaja, setRawDiasCaja] = useState<DiaCaja[]>([]);
  const [rawDiasGastos, setRawDiasGastos] = useState<DiaGasto[]>([]);
  const [produccionMesHastaHoy, setProduccionMesHastaHoy] = useState<Record<string, ProductionMonth>>({});
  const [produccionMesFinDeMes, setProduccionMesFinDeMes] = useState<Record<string, ProductionMonth>>({});
  const [produccionTopProveedores, setProduccionTopProveedores] = useState<{ nombre: string; monto: number }[]>([]);
  const [mesesDisponibles, setMesesDisponibles] = useState<string[]>([]);
  const [mesesSel, setMesesSel] = useState<Set<string>>(new Set());
  const mesesSelOrdenados = [...mesesSel].sort();
  // mesDesde/mesHasta son el mín/máx de mesesSel, no un rango real — sirven
  // para "¿hay un solo mes elegido?" (mesDesde === mesHasta) y como tramo a
  // pedirle al backend de Producción, pero NUNCA para filtrar datos por
  // rango (m >= mesDesde && m <= mesHasta): con una selección no contigua
  // eso volvería a incluir los meses salteados. Para filtrar, usar siempre
  // mesesSel.has(m).
  const mesDesde = mesesSelOrdenados[0] ?? '';
  const mesHasta = mesesSelOrdenados[mesesSelOrdenados.length - 1] ?? '';
  const [modoGastos, setModoGastos] = useState<'total' | 'hastaHoy'>('total');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [modoFiltro, setModoFiltro] = useState<'mes' | 'dia'>('mes');
  // Comparación por período
  const [compOn, setCompOn] = useState(false);
  const [compMes, setCompMes] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [loadingSheet, setLoadingSheet] = useState(true);
  const [gastosEnTransicion, setGastosEnTransicion] = useState<GastosEnTransicion>();
  // Modal de proveedor
  const [proveedorModal, setProveedorModal] = useState<{ nombre: string; localFilter: string | null } | null>(null);
  // Proyección de Ventas expandida (modal) y vista de Top Proveedores (lista/torta)
  const [proyeccionExpandida, setProyeccionExpandida] = useState(false);
  const [proveedoresVista, setProveedoresVista] = useState<'lista' | 'torta'>('lista');
  // Presupuesto (50% de ventas dinámico)
  const [presupuestoOn, setPresupuestoOn] = useState(false);
  const [facturasSinFecha, setFacturasSinFecha] = useState<FacturaSinFecha[]>([]);

  // Restaura el toggle Total/Hasta hoy persistido en sessionStorage
  useEffect(() => {
    setModoGastos(ssGet('ventas_modoGastos', 'total') as 'total' | 'hastaHoy');
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem('ventas_modoGastos', modoGastos); } catch {}
  }, [modoGastos]);

  // Cierra dropdowns al hacer click fuera
  useEffect(() => {
    if (!dateOpen) return;
    function handler(e: MouseEvent) {
      if (dateRef.current && !dateRef.current.contains(e.target as Node)) setDateOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [dateOpen]);

  useEffect(() => {
    Promise.all([
      fetch('/api/cierre-caja').then(r => r.json()),
      fetch('/api/ventas').then(r => r.json()),
    ])
      .then(([caja, facturas]) => {
        setGastosEnTransicion(caja.ventasEnTransicion ?? facturas.gastosEnTransicion);
        if (caja.ok) {
          setRawLocalMes(caja.porLocalMes ?? {});
          setRawDiasCaja(caja.registrosDiarios ?? []);
        }
        const gastosPorMes: Record<string, number> = facturas.ok ? (facturas.gastosPorMes ?? {}) : {};
        if (facturas.ok) {
          setRawGastosMesHastaHoy(gastosPorMes);
          setRawGastosMesFinDeMes(facturas.finDeMes?.gastosPorMes ?? gastosPorMes);
          setRawDiasGastos(facturas.registrosDiariosGastos ?? []);
          setRawGastosMesSucursalHastaHoy(facturas.gastosPorMesSucursal ?? {});
          setRawGastosMesSucursalFinDeMes(facturas.finDeMes?.gastosPorMesSucursal ?? (facturas.gastosPorMesSucursal ?? {}));
          setFacturasSinFecha(facturas.facturasSinFecha ?? []);
        }

        // Unión de meses de ambas fuentes (YYYY-MM), ordenados. `gastosPorMes`
        // es la vista "hasta hoy" — un mes futuro con facturas ya cargadas
        // (vencimiento por delante) nunca aparece ahí porque todas sus fechas
        // son > hoy. Se suma también finDeMes.gastosPorMes (sin ese corte)
        // para que ese mes sea seleccionable.
        const gastosPorMesFinDeMes = facturas.ok ? (facturas.finDeMes?.gastosPorMes ?? gastosPorMes) : {};
        const setCaja    = new Set<string>(caja.ok     ? (caja.mesesDisponibles ?? [])        : []);
        const setFactura = new Set<string>(facturas.ok ? Object.keys(gastosPorMesFinDeMes)     : []);
        const meses = [...new Set([...setCaja, ...setFactura])].sort();
        setMesesDisponibles(meses);
        if (meses.length) {
          setMesesSel(new Set([mesDefault(meses)]));
        }
        // Si el usuario tiene restricción de local, pre-seleccionarlo
        const lr = getLocalRestriction();
        if (lr) setLocalSel([lr]);
      })
      .catch(() => {})
      .finally(() => setLoadingSheet(false));
  }, []);

  // Si el usuario vacía la selección de meses (botón "Ninguno" del selector),
  // evita que los cálculos se queden sin ningún mes — vuelve al mismo default
  // que al cargar los datos.
  useEffect(() => {
    if (mesesSel.size === 0 && mesesDisponibles.length > 0) {
      setMesesSel(new Set([mesDefault(mesesDisponibles)]));
    }
  }, [mesesSel, mesesDisponibles]);

  useEffect(() => {
    if (modoFiltro === 'dia' && (!fechaDesde || !fechaHasta)) return;
    if (modoFiltro === 'mes' && !mesDesde) return;
    const params = new URLSearchParams({ local: 'todos' });
    if (modoFiltro === 'dia') {
      params.set('fechaDesde', fechaDesde);
      params.set('fechaHasta', fechaHasta);
    } else {
      params.set('mesDesde', mesDesde);
      params.set('mesHasta', mesHasta || mesDesde);
    }

    let cancelled = false;
    fetch(`/api/produccion-data?${params}`)
      .then(r => r.json())
      .then(d => {
        if (cancelled) return;
        if (!d?.ok) {
          setProduccionMesHastaHoy({});
          setProduccionMesFinDeMes({});
          return;
        }
        // ventasExternasPorMes, no ventasPorMes: esta página consolida al grupo,
        // así que la única venta de Producción que puede sumar es la externa. La
        // venta a las 4 sucursales es intercompañía (el local ya la anota como
        // costo propio) y `ventasPorMes` la incluye — esa serie es el volumen
        // producido y sólo tiene sentido adentro de /produccion.
        const next: Record<string, ProductionMonth> = {};
        for (const item of d.ventasExternasPorMes ?? []) {
          next[item.key] = { ...(next[item.key] ?? { ventas: 0, gastos: 0 }), ventas: item.ventas ?? 0 };
        }
        for (const item of d.gastosPorMes ?? []) {
          next[item.key] = { ...(next[item.key] ?? { ventas: 0, gastos: 0 }), gastos: item.monto ?? 0 };
        }
        // Fallback coherente con el camino principal: `kpi.totalVentas` ya es
        // sólo la venta externa (ver calcularKpiVentas en el API), igual que
        // ventasExternasPorMes.
        if (Object.keys(next).length === 0 && d.kpi) {
          const fallbackKey = modoFiltro === 'dia' ? fechaDesde.slice(0, 7) : mesDesde;
          next[fallbackKey] = { ventas: d.kpi.totalVentas ?? 0, gastos: d.kpi.totalCostos ?? 0 };
        }
        const nextFinDeMes: Record<string, ProductionMonth> = {};
        for (const item of d.ventasExternasPorMes ?? []) {
          nextFinDeMes[item.key] = { ...(nextFinDeMes[item.key] ?? { ventas: 0, gastos: 0 }), ventas: item.ventas ?? 0 };
        }
        for (const item of d.finDeMes?.gastosPorMes ?? d.gastosPorMes ?? []) {
          nextFinDeMes[item.key] = { ...(nextFinDeMes[item.key] ?? { ventas: 0, gastos: 0 }), gastos: item.monto ?? 0 };
        }
        if (Object.keys(nextFinDeMes).length === 0 && d.kpi) {
          const fallbackKey = modoFiltro === 'dia' ? fechaDesde.slice(0, 7) : mesDesde;
          nextFinDeMes[fallbackKey] = { ventas: d.kpi.totalVentas ?? 0, gastos: d.finDeMes?.kpi?.totalCostos ?? (d.kpi.totalCostos ?? 0) };
        }
        setProduccionMesHastaHoy(next);
        setProduccionMesFinDeMes(nextFinDeMes);
        setProduccionTopProveedores(d.topProveedoresProd ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setProduccionMesHastaHoy({});
          setProduccionMesFinDeMes({});
          setProduccionTopProveedores([]);
        }
      });

    return () => { cancelled = true; };
  }, [modoFiltro, mesDesde, mesHasta, fechaDesde, fechaHasta]);

  // ── Variante activa de gastos (Total / Hasta hoy) ────────────────────────
  // El toggle sólo se muestra cuando hay un único mes seleccionado y ese mes
  // es el mes en curso (ver Step 7); en cualquier otro caso (rango de meses,
  // mes cerrado) el modo efectivo es siempre "hasta hoy", sin importar el
  // último valor que haya quedado guardado en modoGastos.
  // La derivación vive adentro de cada useMemo que la consume (y no acá
  // afuera) para no romper la memoización que valida el React Compiler.

  // ── Datos filtrados ──────────────────────────────────────
  const filteredData = useMemo(() => {
    const modoEfectivo: 'total' | 'hastaHoy' =
      modoFiltro !== 'mes' || mesDesde !== mesHasta ? 'hastaHoy'
      : esMesFuturoChile(mesDesde) ? 'total'
      : esMesActualChile(mesDesde) ? modoGastos
      : 'hastaHoy';
    // El resto del memo no cambia: se le redirige el dato de entrada según el
    // toggle, con los mismos nombres que ya consumía.
    const rawGastosMes = modoEfectivo === 'total' ? rawGastosMesFinDeMes : rawGastosMesHastaHoy;
    const rawGastosMesSucursal = modoEfectivo === 'total' ? rawGastosMesSucursalFinDeMes : rawGastosMesSucursalHastaHoy;
    const produccionMes = modoEfectivo === 'total' ? produccionMesFinDeMes : produccionMesHastaHoy;
    const hoy = hoyISOChile();

    function netoTraspasos(locales: readonly string[]) {
      return rawDiasGastos.reduce((total, row) => {
        if (row.origenDatos !== 'traspaso' || (locales.length > 0 && !locales.includes(row.sucursal))) return total;
        if (modoFiltro === 'dia') {
          if ((fechaDesde && row.fecha < fechaDesde) || (fechaHasta && row.fecha > fechaHasta)) return total;
        } else if (!mesesSel.has(row.mesKey ?? row.fecha.slice(0, 7)) || (modoEfectivo === 'hastaHoy' && row.fecha > hoy)) {
          return total;
        }
        return total + row.monto;
      }, 0);
    }
    // ── Helper: chart data para un rango de días ─────────────────────────────
    function buildDayChart(fDesde: string, fHasta: string, localFilter: string | null = null) {
      // Producción no tiene registros diarios en rawDiasCaja — usar produccionMes (granularidad mensual)
      if (localFilter === PRODUCCION_LOCAL) {
        const mesesEnRango = Object.keys(produccionMes)
          .filter(m => {
            const lastDay = new Date(parseInt(m.slice(0, 4)), parseInt(m.slice(5, 7)), 0);
            const mesStart = m + '-01';
            const mesEnd   = `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, '0')}-${String(lastDay.getDate()).padStart(2, '0')}`;
            return (!fDesde || mesEnd >= fDesde) && (!fHasta || mesStart <= fHasta);
          })
          .sort();
        const data = mesesEnRango.map(m => ({
          fecha:   keyToLabel(m),
          ventas:  produccionMes[m]?.ventas  ?? 0,
          gastos:  produccionMes[m]?.gastos  ?? 0,
        }));
        const totVentas = data.reduce((s, r) => s + r.ventas, 0);
        const totGastos = data.reduce((s, r) => s + r.gastos, 0);
        const porLocal: Record<string, { ventas: number; gastos: number }> =
          totVentas > 0 || totGastos > 0
            ? { [PRODUCCION_LOCAL]: { ventas: totVentas, gastos: totGastos } }
            : {};
        return { data, porLocal };
      }

      const diasVentas: Record<string, number> = {};
      const diasGastos: Record<string, number> = {};
      const porLocal: Record<string, { ventas: number; gastos: number }> = {};
      for (const r of rawDiasCaja) {
        if (!r.fecha) continue;
        if (localFilter !== null && r.local !== localFilter) continue;
        if (fDesde && r.fecha < fDesde) continue;
        if (fHasta && r.fecha > fHasta) continue;
        diasVentas[r.fecha] = (diasVentas[r.fecha] ?? 0) + r.ventas;
        if (!porLocal[r.local]) porLocal[r.local] = { ventas: 0, gastos: 0 };
        porLocal[r.local].ventas += r.ventas;
      }
      for (const r of rawDiasGastos) {
        if (!r.fecha) continue;
        if (localFilter !== null && r.sucursal !== localFilter) continue;
        if (fDesde && r.fecha < fDesde) continue;
        if (fHasta && r.fecha > fHasta) continue;
        diasGastos[r.fecha] = (diasGastos[r.fecha] ?? 0) + r.monto;
        if (r.sucursal) {
          if (!porLocal[r.sucursal]) porLocal[r.sucursal] = { ventas: 0, gastos: 0 };
          porLocal[r.sucursal].gastos += r.monto;
        }
      }
      const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
      const allDays = [...new Set([...Object.keys(diasVentas), ...Object.keys(diasGastos)])]
        .filter(d => { if (!ISO_RE.test(d)) return false; const [_y,_m,_day]=d.split('-').map(Number); return !isNaN(new Date(_y,_m-1,_day).getTime()); })
        .sort();
      let data: { fecha: string; ventas: number; gastos: number }[];
      if (allDays.length <= 31) {
        data = allDays.map(d => ({ fecha: formatDayLabel(d), ventas: diasVentas[d] ?? 0, gastos: diasGastos[d] ?? 0 }));
      } else {
        const porSemana: Record<string, { label: string; ventas: number; gastos: number }> = {};
        for (const d of allDays) {
          const lunes = getLunesSemana(d);
          if (!porSemana[lunes]) porSemana[lunes] = { label: formatWeekLabel(lunes), ventas: 0, gastos: 0 };
          porSemana[lunes].ventas += diasVentas[d] ?? 0;
          porSemana[lunes].gastos += diasGastos[d] ?? 0;
        }
        data = Object.entries(porSemana).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => ({ fecha: v.label, ventas: v.ventas, gastos: v.gastos }));
      }
      return { data, porLocal };
    }

    // ── Helper: chart data para un conjunto de meses ──────────────────────────
    function buildMonthChart(mesesFiltro: Set<string>, localFilter: string | null = null) {
      const includeProduccion = localFilter === null || localFilter === PRODUCCION_LOCAL;
      const locals = localFilter !== null
        ? (localFilter === PRODUCCION_LOCAL ? [] : [localFilter])
        : Object.keys(rawLocalMes);
      const meses = mesesDisponibles.filter(m => mesesFiltro.has(m));
      const byMes: Record<string, { ventas: number; gastos: number }> = {};
      for (const local of locals) {
        for (const mes of meses) {
          const d = rawLocalMes[local]?.[mes];
          if (!d) continue;
          if (!byMes[mes]) byMes[mes] = { ventas: 0, gastos: 0 };
          byMes[mes].ventas += d.ventas;
        }
      }
      if (includeProduccion) {
        for (const mes of meses) {
          const prod = produccionMes[mes];
          if (!prod) continue;
          if (!byMes[mes]) byMes[mes] = { ventas: 0, gastos: 0 };
          byMes[mes].ventas += prod.ventas;
        }
      }
      if (localFilter === null) {
        for (const mes of meses) {
          if (!byMes[mes]) byMes[mes] = { ventas: 0, gastos: 0 };
          // Sin el gasto de Producción: los insumos de la panadería ya los pagó
          // el local al comprarle el pan (proveedor "Panadería y Pastelería"),
          // así que sumarlos acá los contaría dos veces. Se sigue mostrando
          // como gasto referencial de la unidad, no en el total del grupo.
          byMes[mes].gastos = rawGastosMes[mes] ?? 0;
        }
      } else if (localFilter === PRODUCCION_LOCAL) {
        for (const mes of meses) {
          if (!byMes[mes]) byMes[mes] = { ventas: 0, gastos: 0 };
          byMes[mes].gastos = produccionMes[mes]?.gastos ?? 0;
        }
      } else {
        for (const mes of meses) {
          if (!byMes[mes]) byMes[mes] = { ventas: 0, gastos: 0 };
          byMes[mes].gastos = rawGastosMesSucursal[localFilter]?.[mes] ?? 0;
        }
      }
      return meses.map(m => ({ fecha: keyToLabel(m), ventas: byMes[m]?.ventas ?? 0, gastos: byMes[m]?.gastos ?? 0 }));
    }

    // ── Helper: fusiona período A y B alineados por índice ───────────────────
    function mergeWithComp(
      dataA: { fecha: string; ventas: number; gastos: number }[],
      dataB: { fecha: string; ventas: number; gastos: number }[],
    ): ChartRow[] {
      const maxLen = Math.max(dataA.length, dataB.length);
      return Array.from({ length: maxLen }, (_, i) => ({
        fecha:      dataA[i]?.fecha  ?? `+${i + 1}`,
        ventas:     dataA[i]?.ventas ?? 0,
        gastos:     dataA[i]?.gastos ?? 0,
        ventasComp: dataB[i]?.ventas,
        gastosComp: dataB[i]?.gastos,
        fechaComp:  dataB[i]?.fecha,
      }));
    }

    // ── Helper: top proveedores filtrado ─────────────────────────────────────
    function buildTopProveedores(fDesde: string, fHasta: string, meses: Set<string> | null, modo: 'dia' | 'mes', localFilter: string | null = null) {
      if (localFilter === PRODUCCION_LOCAL) {
        // El ranking de Producción viene pre-agregado del backend sobre todo
        // el tramo mín↔máx pedido (ver el fetch a /api/produccion-data más
        // arriba) — no tiene desglose por mes para filtrar en el cliente. Si
        // la selección no es contigua, ese tramo incluye meses salteados que
        // acá no se puede excluir, así que se oculta en vez de mostrar un
        // número mezclado con meses que el usuario no eligió.
        if (modo === 'mes' && meses && meses.size > 1 && !esContiguo([...meses].sort())) return [];
        return produccionTopProveedores;
      }
      const provMap: Record<string, number> = {};
      const provNombre: Record<string, string> = {};
      for (const r of rawDiasGastos) {
        if (!r.fecha || !r.proveedor) continue;
        if (localFilter !== null && r.sucursal !== localFilter) continue;
        if (modo === 'dia') {
          if (fDesde && r.fecha < fDesde) continue;
          if (fHasta && r.fecha > fHasta) continue;
        } else {
          if (gastosEnTransicion && modoEfectivo === 'hastaHoy' && r.fecha > hoy) continue;
          // Usar mesKey (mes de pago) si disponible; si no, usar YYYY-MM de la fecha de emisión
          const mes = r.mesKey ?? r.fecha.slice(0, 7);
          if (meses && !meses.has(mes)) continue;
        }
        const key = r.proveedor.toLowerCase();
        if (!provNombre[key]) provNombre[key] = r.proveedor;
        provMap[key] = (provMap[key] ?? 0) + r.monto;
      }
      return Object.entries(provMap).sort(([, a], [, b]) => b - a).slice(0, 8).map(([key, monto]) => ({ nombre: provNombre[key], monto }));
    }

    // ── Helper: transacciones (cierres de caja) filtrado ─────────────────────
    function buildTransacciones(fDesde: string, fHasta: string, meses: Set<string> | null, modo: 'dia' | 'mes', localFilter: string | null = null) {
      let count = 0;
      for (const r of rawDiasCaja) {
        if (!r.fecha) continue;
        if (localFilter !== null && r.local !== localFilter) continue;
        if (modo === 'dia') {
          if (fDesde && r.fecha < fDesde) continue;
          if (fHasta && r.fecha > fHasta) continue;
        } else {
          const mes = r.fecha.slice(0, 7);
          if (meses && !meses.has(mes)) continue;
        }
        count++;
      }
      return count;
    }

    // ── Helpers multi-local ───────────────────────────────────────────────────
    function buildMultiLocalMonthChart(mesesFiltro: Set<string>, locals: string[]): MultiChartRow[] {
      const meses = mesesDisponibles.filter(m => mesesFiltro.has(m));
      return meses.map(m => {
        const row: MultiChartRow = { fecha: keyToLabel(m) };
        for (let i = 0; i < locals.length; i++) {
          const isProduccion = locals[i] === PRODUCCION_LOCAL;
          row[`ventas_${i}`] = isProduccion
            ? (produccionMes[m]?.ventas ?? 0)
            : (rawLocalMes[locals[i]]?.[m]?.ventas ?? 0);
          row[`gastos_${i}`] = isProduccion
            ? (produccionMes[m]?.gastos ?? 0)
            : (rawGastosMesSucursal[locals[i]]?.[m] ?? 0);
        }
        return row;
      });
    }

    function buildMultiLocalDayChart(fDesde: string, fHasta: string, locals: string[]): MultiChartRow[] {
      const perLocalDays: Record<string, Record<string, { ventas: number; gastos: number }>> = {};
      const allDaysSet = new Set<string>();
      for (const r of rawDiasCaja) {
        if (!r.fecha || !locals.includes(r.local)) continue;
        if (fDesde && r.fecha < fDesde) continue;
        if (fHasta && r.fecha > fHasta) continue;
        allDaysSet.add(r.fecha);
        if (!perLocalDays[r.local]) perLocalDays[r.local] = {};
        if (!perLocalDays[r.local][r.fecha]) perLocalDays[r.local][r.fecha] = { ventas: 0, gastos: 0 };
        perLocalDays[r.local][r.fecha].ventas += r.ventas;
      }
      for (const r of rawDiasGastos) {
        if (!r.fecha || !r.sucursal || !locals.includes(r.sucursal)) continue;
        if (fDesde && r.fecha < fDesde) continue;
        if (fHasta && r.fecha > fHasta) continue;
        allDaysSet.add(r.fecha);
        if (!perLocalDays[r.sucursal]) perLocalDays[r.sucursal] = {};
        if (!perLocalDays[r.sucursal][r.fecha]) perLocalDays[r.sucursal][r.fecha] = { ventas: 0, gastos: 0 };
        perLocalDays[r.sucursal][r.fecha].gastos += r.monto;
      }
      const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
      const sortedDays = [...allDaysSet].filter(d => ISO_RE.test(d)).sort();
      if (sortedDays.length <= 31) {
        return sortedDays.map(d => {
          const row: MultiChartRow = { fecha: formatDayLabel(d) };
          for (let i = 0; i < locals.length; i++) {
            row[`ventas_${i}`] = perLocalDays[locals[i]]?.[d]?.ventas ?? 0;
            row[`gastos_${i}`] = perLocalDays[locals[i]]?.[d]?.gastos ?? 0;
          }
          return row;
        });
      }
      const porSemana: Record<string, Record<string, { ventas: number; gastos: number }>> = {};
      for (const d of sortedDays) {
        const lunes = getLunesSemana(d);
        for (const local of locals) {
          if (!porSemana[lunes]) porSemana[lunes] = {};
          if (!porSemana[lunes][local]) porSemana[lunes][local] = { ventas: 0, gastos: 0 };
          porSemana[lunes][local].ventas += perLocalDays[local]?.[d]?.ventas ?? 0;
          porSemana[lunes][local].gastos += perLocalDays[local]?.[d]?.gastos ?? 0;
        }
      }
      return Object.entries(porSemana).sort(([a], [b]) => a.localeCompare(b)).map(([lunes, byLocal]) => {
        const row: MultiChartRow = { fecha: formatWeekLabel(lunes) };
        for (let i = 0; i < locals.length; i++) {
          row[`ventas_${i}`] = byLocal[locals[i]]?.ventas ?? 0;
          row[`gastos_${i}`] = byLocal[locals[i]]?.gastos ?? 0;
        }
        return row;
      });
    }

    // ── Modo multi-local (2+ locales seleccionados) ───────────────────────────
    if (localSel.length >= 2) {
      const localDefs: LocalDef[] = localSel.map((local, i) => ({
        local, color: getSucursalColor(local, i), idx: i,
      }));
      let multiChartData: MultiChartRow[];
      if (modoFiltro === 'dia') {
        multiChartData = buildMultiLocalDayChart(fechaDesde, fechaHasta, localSel);
      } else {
        multiChartData = buildMultiLocalMonthChart(mesesSel, localSel);
      }
      const perLocalTotals = localSel.map((_, i) => ({
        ventas: multiChartData.reduce((s, r) => s + ((r[`ventas_${i}`] as number) ?? 0), 0),
        gastos: multiChartData.reduce((s, r) => s + ((r[`gastos_${i}`] as number) ?? 0), 0),
      }));
      const totalVentas = localSel.length === 2
        ? perLocalTotals[0].ventas
        : perLocalTotals.reduce((s, l) => s + l.ventas, 0);
      // Con 3+ locales el total es un consolidado: el gasto de Producción no
      // entra (mismo criterio que "Todas"), aunque su serie se siga graficando.
      // Con 2 locales es una comparación A vs B y cada tarjeta es de una sola
      // unidad, donde el gasto referencial sí corresponde mostrarlo.
      const totalGastos = localSel.length === 2
        ? perLocalTotals[0].gastos
        : perLocalTotals.reduce((s, l, i) => localSel[i] === PRODUCCION_LOCAL ? s : s + l.gastos, 0);
      const totalVentasComp = localSel.length === 2 ? perLocalTotals[1].ventas : 0;
      const totalGastosComp = localSel.length === 2 ? perLocalTotals[1].gastos : 0;
      const porLocalFiltrado: Record<string, { ventas: number; gastos: number }> = {};
      localSel.forEach((local, i) => { porLocalFiltrado[local] = perLocalTotals[i]; });
      const topProveedores = modoFiltro === 'dia'
        ? buildTopProveedores(fechaDesde, fechaHasta, null, 'dia', localSel[0])
        : buildTopProveedores('', '', mesesSel, 'mes', localSel[0]);
      const topProveedoresComp = localSel.length === 2
        ? (modoFiltro === 'dia'
          ? buildTopProveedores(fechaDesde, fechaHasta, null, 'dia', localSel[1])
          : buildTopProveedores('', '', mesesSel, 'mes', localSel[1]))
        : [];
      const totalTransacciones = modoFiltro === 'dia'
        ? buildTransacciones(fechaDesde, fechaHasta, null, 'dia', localSel[0])
        : buildTransacciones('', '', mesesSel, 'mes', localSel[0]);
      return {
        totalVentas, totalGastos, totalVentasComp, totalGastosComp,
        totalGastoPorProveedor: totalGastos - netoTraspasos(localSel.length === 2 ? localSel.slice(0, 1) : localSel),
        totalGastoPorProveedorComp: totalGastosComp - (localSel.length === 2 ? netoTraspasos(localSel.slice(1)) : 0),
        chartData: multiChartData as unknown as ChartRow[],
        porLocalFiltrado, hasComp: localSel.length === 2, localDefs,
        totalTransacciones, topProveedores, topProveedoresComp,
      };
    }

    // ── Determinar modo de comparación ───────────────────────────────────────
    const localFilter = localSel.length === 1 ? localSel[0] : null;
    const isLocalComp = false; // multi-local path handles 2+ now
    const isPeriodComp = compOn && !!compMes;
    // Cuando hay comparación A vs B, dataA debe usar solo el primer local (no null)
    const dataAFilter = localFilter;

    // ── Modo día/semana ───────────────────────────────────────────────────────
    if (modoFiltro === 'dia') {
      const { data: dataA, porLocal } = buildDayChart(fechaDesde, fechaHasta, dataAFilter);
      let chartData: ChartRow[] = dataA;
      let totalVentasComp = 0, totalGastosComp = 0;
      if (isLocalComp) {
        const { data: dataB } = buildDayChart(fechaDesde, fechaHasta, localSel[1]);
        totalVentasComp = dataB.reduce((s, r) => s + r.ventas, 0);
        totalGastosComp = dataB.reduce((s, r) => s + r.gastos, 0);
        chartData = mergeWithComp(dataA, dataB);
      }
      const totalVentas = dataA.reduce((s, r) => s + r.ventas, 0);
      const totalGastos = dataA.reduce((s, r) => s + r.gastos, 0);
      const totalTransacciones = buildTransacciones(fechaDesde, fechaHasta, null, 'dia', dataAFilter);
      const topProveedores = buildTopProveedores(fechaDesde, fechaHasta, null, 'dia', dataAFilter);
      const topProveedoresComp = isLocalComp ? buildTopProveedores(fechaDesde, fechaHasta, null, 'dia', localSel[1]) : [];
      return {
        totalVentas, totalGastos, totalVentasComp, totalGastosComp, chartData, porLocalFiltrado: porLocal,
        hasComp: isLocalComp, totalTransacciones, topProveedores, topProveedoresComp,
        totalGastoPorProveedor: totalGastos - netoTraspasos(localSel), totalGastoPorProveedorComp: totalGastosComp,
      };
    }

    // ── Modo mes ─────────────────────────────────────────────────────────────
    const dataA = buildMonthChart(mesesSel, dataAFilter);
    let chartData: ChartRow[] = dataA;
    let totalVentasComp = 0, totalGastosComp = 0;
    if (isLocalComp) {
      const dataB = buildMonthChart(mesesSel, localSel[1]);
      totalVentasComp = dataB.reduce((s, r) => s + r.ventas, 0);
      totalGastosComp = dataB.reduce((s, r) => s + r.gastos, 0);
      chartData = mergeWithComp(dataA, dataB);
    } else if (isPeriodComp) {
      const dataB = buildMonthChart(new Set([compMes]), localFilter);
      totalVentasComp = dataB.reduce((s, r) => s + r.ventas, 0);
      totalGastosComp = dataB.reduce((s, r) => s + r.gastos, 0);
      chartData = mergeWithComp(dataA, dataB);
    }
    const totalVentas = dataA.reduce((s, r) => s + r.ventas, 0);
    const totalGastos = dataA.reduce((s, r) => s + r.gastos, 0);

    const mesesFiltrados = mesesDisponibles.filter(m => mesesSel.has(m));
    const porLocalFiltrado: Record<string, { ventas: number; gastos: number }> = {};
    const localsToShow = localSel.length > 0 ? localSel : [...Object.keys(rawLocalMes), PRODUCCION_LOCAL];
    for (const local of localsToShow) {
      if (local === PRODUCCION_LOCAL) {
        for (const mes of mesesFiltrados) {
          const prod = produccionMes[mes];
          if (!prod) continue;
          if (!porLocalFiltrado[local]) porLocalFiltrado[local] = { ventas: 0, gastos: 0 };
          porLocalFiltrado[local].ventas += prod.ventas;
        }
        continue;
      }
      for (const mes of mesesFiltrados) {
        const d = rawLocalMes[local]?.[mes];
        if (!d) continue;
        if (!porLocalFiltrado[local]) porLocalFiltrado[local] = { ventas: 0, gastos: 0 };
        porLocalFiltrado[local].ventas += d.ventas;
      }
    }
    if (localSel.length === 0 || localSel.includes(PRODUCCION_LOCAL)) {
      for (const mes of mesesFiltrados) {
        const g = produccionMes[mes]?.gastos ?? 0;
        if (!g) continue;
        if (!porLocalFiltrado[PRODUCCION_LOCAL]) porLocalFiltrado[PRODUCCION_LOCAL] = { ventas: 0, gastos: 0 };
        porLocalFiltrado[PRODUCCION_LOCAL].gastos += g;
      }
    }
    for (const local of Object.keys(rawGastosMesSucursal)) {
      if (localSel.length > 0 && !localSel.includes(local)) continue;
      for (const mes of mesesFiltrados) {
        const g = rawGastosMesSucursal[local]?.[mes] ?? 0;
        if (!g) continue;
        if (!porLocalFiltrado[local]) porLocalFiltrado[local] = { ventas: 0, gastos: 0 };
        porLocalFiltrado[local].gastos += g;
      }
    }

    const totalTransacciones = buildTransacciones('', '', mesesSel, 'mes', dataAFilter);
    const topProveedores = buildTopProveedores('', '', mesesSel, 'mes', dataAFilter);
    const topProveedoresComp = isLocalComp ? buildTopProveedores('', '', mesesSel, 'mes', localSel[1]) : [];
    const hasComp = isLocalComp || (isPeriodComp && totalVentasComp > 0);
    return {
      totalVentas, totalGastos, totalVentasComp, totalGastosComp, chartData, porLocalFiltrado, hasComp,
      totalTransacciones, topProveedores, topProveedoresComp,
      totalGastoPorProveedor: totalGastos - netoTraspasos(localSel), totalGastoPorProveedorComp: totalGastosComp,
    };
  }, [rawLocalMes, modoGastos, rawGastosMesHastaHoy, rawGastosMesFinDeMes, rawGastosMesSucursalHastaHoy, rawGastosMesSucursalFinDeMes, rawDiasCaja, rawDiasGastos, produccionMesHastaHoy, produccionMesFinDeMes, produccionTopProveedores, localSel,
      mesesSel, mesesDisponibles, fechaDesde, fechaHasta, modoFiltro,
      compOn, compMes, gastosEnTransicion]);

  // ── Detalle de proveedor seleccionado ──────────────────────
  const proveedorDetalle = useMemo(() => {
    if (!proveedorModal) return null;
    const { nombre, localFilter } = proveedorModal;
    const porMes: Record<string, number> = {};
    const porLocal: Record<string, number> = {};
    let total = 0;
    const corte = gastosEnTransicion && !permiteGastosFuturos(mesesSel, modoGastos) ? hoyISOChile() : null;
    for (const r of rawDiasGastos) {
      if ((r.proveedor ?? '').toLowerCase() !== nombre.toLowerCase()) continue;
      if (localFilter && r.sucursal !== localFilter) continue;
      const mes = r.fecha?.slice(0, 7) ?? '';
      if (modoFiltro === 'mes') {
        if (!mesesSel.has(mes)) continue;
        if (corte && r.fecha > corte) continue;
      } else {
        if (fechaDesde && r.fecha < fechaDesde) continue;
        if (fechaHasta && r.fecha > fechaHasta) continue;
      }
      porMes[mes] = (porMes[mes] ?? 0) + r.monto;
      const suc = r.sucursal || 'Sin local';
      porLocal[suc] = (porLocal[suc] ?? 0) + r.monto;
      total += r.monto;
    }
    const meses = Object.entries(porMes).sort(([a], [b]) => a.localeCompare(b));
    const locales = Object.entries(porLocal).sort(([, a], [, b]) => b - a);
    return { total, meses, locales };
  }, [proveedorModal, rawDiasGastos, mesesSel, fechaDesde, fechaHasta, modoFiltro, modoGastos, gastosEnTransicion]);

  const ventasReal = filteredData.totalVentas;
  const gastosReal = filteredData.totalGastos;
  const gastosOriginales = filteredData.totalGastoPorProveedor;
  const gastosOriginalesComp = filteredData.totalGastoPorProveedorComp;
  const ventasComp = filteredData.totalVentasComp ?? 0;
  const gastosComp = filteredData.totalGastosComp ?? 0;
  const hasComp    = filteredData.hasComp ?? false;
  const margen = ventasReal > 0 ? (((ventasReal - gastosReal) / ventasReal) * 100).toFixed(1) : '0.0';
  const margenComp = ventasComp > 0 ? (((ventasComp - gastosComp) / ventasComp) * 100).toFixed(1) : null;

  // ── Índice P: igual a Índice 60 pero excluyendo proveedor panadería/pastelería ──
  const PANADERIA_RE = /panaderi|pasteler/i;
  const gastosSinPanaderia = useMemo(() => {
    const locFilt = localSel.length === 1 ? localSel[0] : null;
    const corte = gastosEnTransicion && !permiteGastosFuturos(mesesSel, modoGastos) ? hoyISOChile() : null;
    let sum = 0;
    for (const r of rawDiasGastos) {
      if (!r.fecha) continue;
      if (locFilt !== null && r.sucursal !== locFilt) continue;
      if (localSel.length >= 2 && !localSel.includes(r.sucursal)) continue;
      const provNorm = (r.proveedor ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (PANADERIA_RE.test(provNorm)) continue;
      if (modoFiltro === 'dia') {
        if (fechaDesde && r.fecha < fechaDesde) continue;
        if (fechaHasta && r.fecha > fechaHasta) continue;
      } else {
        const mes = r.fecha.slice(0, 7);
        if (!mesesSel.has(mes)) continue;
        if (corte && r.fecha > corte) continue;
      }
      sum += r.monto;
    }
    return sum;
  }, [rawDiasGastos, localSel, modoFiltro, fechaDesde, fechaHasta, mesesSel, modoGastos, gastosEnTransicion]);
  const indiceP = ventasReal > 0 ? ((gastosSinPanaderia / ventasReal) * 100).toFixed(1) : '0.0';
  const chartData = filteredData.chartData.length > 0 ? filteredData.chartData : rawData['30D'];
  const localRestriccion = getLocalRestriction(); // null si puede ver todos
  const localesDisponibles = localRestriccion
    ? Object.keys(rawLocalMes).filter(l => l === localRestriccion)
    : [...new Set([...Object.keys(rawLocalMes), PRODUCCION_LOCAL])];
  const isLocalComp = localSel.length === 2;
  const isMultiLocal = localSel.length >= 2;
  const localDefs = (filteredData as any).localDefs as LocalDef[] | undefined;

  // ── Chart data enriquecido con presupuesto (50% de ventas proyectadas) ──
  const chartDataWithPres = useMemo(() => {
    const base = filteredData.chartData.length > 0 ? filteredData.chartData : rawData['30D'];
    if (!presupuestoOn) return base;

    // Mapeo label → YYYY-MM para encontrar la clave del mes
    const lToK: Record<string, string> = {};
    for (const m of mesesDisponibles) lToK[keyToLabel(m)] = m;

    // Proyección = (ventas reales / días con registro) × días totales del mes
    // Para meses pasados completos ≈ ventas reales. Para mes en curso > ventas reales.
    const getProjected = (mesKey: string, local: string | null): number => {
      if (!mesKey) return 0;
      const [year, month] = mesKey.split('-').map(Number);
      const totalDias = new Date(year, month, 0).getDate();
      const locals = local ? [local] : localesDisponibles;
      let projected = 0;
      for (const loc of locals) {
        const ventas = rawLocalMes[loc]?.[mesKey]?.ventas ?? 0;
        const dias = new Set(
          rawDiasCaja
            .filter(r => r.local === loc && r.fecha?.startsWith(mesKey) && r.ventas > 0)
            .map(r => r.fecha)
        ).size;
        projected += dias > 0 ? (ventas / dias) * totalDias : ventas;
      }
      return projected * 0.5;
    };

    if (isMultiLocal && localDefs) {
      return (base as MultiChartRow[]).map(row => {
        const mesKey = lToK[row.fecha as string] ?? '';
        const extra: Record<string, number> = {};
        for (const def of localDefs) extra[`presupuesto_${def.idx}`] = getProjected(mesKey, def.local);
        return { ...row, ...extra };
      });
    }
    return (base as ChartRow[]).map(row => ({
      ...row,
      presupuesto: getProjected(lToK[row.fecha] ?? '', localSel.length === 1 ? localSel[0] : null),
    }));
  }, [filteredData.chartData, presupuestoOn, isMultiLocal, localDefs, rawDiasCaja, rawLocalMes, mesesDisponibles, localSel, localesDisponibles]);

  // ── Proyección de ventas ───────────────────────────────────
  const proyeccionData = useMemo(() => {
    if (mesesSel.size !== 1) return [];
    // Misma derivación que en filteredData (ver comentario más arriba).
    const modoEfectivo: 'total' | 'hastaHoy' =
      modoFiltro !== 'mes' || mesDesde !== mesHasta ? 'hastaHoy'
      : esMesFuturoChile(mesDesde) ? 'total'
      : esMesActualChile(mesDesde) ? modoGastos
      : 'hastaHoy';
    const produccionMes = modoEfectivo === 'total' ? produccionMesFinDeMes : produccionMesHastaHoy;
    const mes = mesDesde; // YYYY-MM (usa el mes inicial del filtro)
    const [year, month] = mes.split('-').map(Number);
    const totalDias = new Date(year, month, 0).getDate();
    const lista = localSel.length > 0 ? localSel : localesDisponibles;
    const today = new Date();
    const isCurrentMonth = today.getFullYear() === year && today.getMonth() + 1 === month;

    return lista.map(local => {
      const isProduccion = local === PRODUCCION_LOCAL;
      const ventasActual = isProduccion
        ? (produccionMes[mes]?.ventas ?? 0)
        : (rawLocalMes[local]?.[mes]?.ventas ?? 0);
      // Días únicos con registros de venta para este local y mes
      const diasConRegistros = isProduccion
        ? (ventasActual > 0 ? Math.min(totalDias, isCurrentMonth ? today.getDate() : totalDias) : 0)
        : new Set(
            rawDiasCaja
              .filter(r => r.local === local && r.fecha?.startsWith(mes) && r.ventas > 0)
              .map(r => r.fecha)
          ).size;
      const proyeccion = diasConRegistros > 0
        ? Math.round((ventasActual / diasConRegistros) * totalDias)
        : 0;
      const restante = Math.max(0, proyeccion - ventasActual);
      return {
        local,
        real: ventasActual,
        restante,
        proyeccion,
        diasConRegistros,
        totalDias,
        color: getSucursalColor(local),
      };
    }).filter(d => d.proyeccion > 0 || d.real > 0);
  }, [rawDiasCaja, rawLocalMes, produccionMesHastaHoy, produccionMesFinDeMes, modoGastos, modoFiltro, mesesSel, localSel, localesDisponibles]);

  const proyeccionTotal = useMemo(() => {
    return proyeccionData.reduce((sum, item) => sum + item.proyeccion, 0);
  }, [proyeccionData]);

  const handleExportChart = () => {
    exportToCSV(chartData.map(d => ({ Fecha: d.fecha, Ventas: d.ventas, Gastos: d.gastos })), 'ventas_gastos');
    toast('Datos del gráfico exportados');
  };

  if (gastosEnTransicion === 'error') return (
    <>
      <Header />
      <main className="px-3 py-4 sm:px-6"><AnalysisTransitionNotice status="error" /></main>
    </>
  );

  return (
    <div className="flex flex-col flex-1 min-h-screen" style={{ background: 'var(--bg)' }}>

      <Header />

      {/* ── Sub-barra: título + filtros (clara, igual que Factor Índice) ── */}
      <div className="flex items-center justify-between flex-wrap px-3 sm:px-6 py-3 gap-2 transition-colors"
        style={{ background: 'var(--card)', borderBottom: '1px solid var(--border)' }}>
        <h1 className="text-[16px] sm:text-[18px] font-bold shrink-0" style={{ color: 'var(--text)' }}>Ventas & Gastos</h1>
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">

          {/* Período: meses múltiples (incluye combinaciones no contiguas) */}
          <MonthMultiSelect
            label="Período"
            mesesDisponibles={mesesDisponibles}
            selected={mesesSel}
            onChange={next => {
              setMesesSel(next);
              setModoFiltro('mes');
              setFechaDesde(''); setFechaHasta('');
            }}
          />

          {/* Rango días */}
          <div className="relative" ref={dateRef}>
            <button
              onClick={() => setDateOpen(!dateOpen)}
              className={clsx(
                'flex items-center gap-1.5 border rounded-xl px-3.5 py-2 text-[12px] font-medium transition-all',
                modoFiltro === 'dia' || fechaDesde || fechaHasta
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-blue-400 hover:text-blue-600'
              )}
            >
              <Calendar className="w-3.5 h-3.5 opacity-80" />
              <span className="font-semibold text-[11px]">
                {modoFiltro === 'dia' && (fechaDesde || fechaHasta)
                  ? `${fechaDesde || '…'} – ${fechaHasta || '…'}`
                  : 'Rango días'}
              </span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>
            {dateOpen && (
              <div className="absolute left-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg z-50 p-3 min-w-[240px]">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-2">Rango de días</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-[10px] text-gray-400 mb-1">Desde</p>
                    <input type="date" value={fechaDesde} onChange={e => { setFechaDesde(e.target.value); setModoFiltro('dia'); }}
                      className="w-full text-[12px] border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-blue-400" />
                  </div>
                  <div>
                    <p className="text-[10px] text-gray-400 mb-1">Hasta</p>
                    <input type="date" value={fechaHasta} onChange={e => { setFechaHasta(e.target.value); setModoFiltro('dia'); }}
                      className="w-full text-[12px] border border-gray-200 rounded-lg px-2 py-1.5 outline-none focus:border-blue-400" />
                  </div>
                </div>
                <p className="text-[10px] text-gray-400 mt-1.5">≤ 31 días → diario · &gt; 31 días → semanal</p>
                {(fechaDesde || fechaHasta) && (
                  <button onClick={() => { setFechaDesde(''); setFechaHasta(''); setModoFiltro('mes'); }}
                    className="mt-1.5 text-[10px] text-red-400 hover:text-red-600 font-semibold">
                    Limpiar fechas
                  </button>
                )}
                <button onClick={() => setDateOpen(false)}
                  className="mt-3 w-full text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg py-1.5 transition-colors">
                  Aplicar
                </button>
              </div>
            )}
          </div>

          {/* Locales filter */}
          <SucursalFilter
            sucursales={localesDisponibles}
            selected={localSel}
            onChange={setLocalSel}
            disabled={!!localRestriccion}
          />

          {/* Comparar por período (solo cuando no hay comparación de locales) */}
          {!isLocalComp && (
            <>
              <button
                onClick={() => {
                  const next = !compOn;
                  setCompOn(next);
                  if (next && !compMes && mesesDisponibles.length >= 2) {
                    setCompMes(mesesDisponibles[mesesDisponibles.length - 2]);
                  }
                }}
                className={clsx(
                  'flex items-center gap-1.5 border rounded-xl px-3.5 py-2 text-[12px] font-medium transition-all',
                  compOn
                    ? 'bg-purple-50 border-purple-300 text-purple-700'
                    : 'bg-white border-gray-200 text-gray-600 hover:border-purple-400 hover:text-purple-600',
                )}
              >
                <GitCompare className="w-3.5 h-3.5 opacity-80" />
                <span className="font-semibold text-[11px]">Comparar</span>
              </button>
              {compOn && (
                <select value={compMes} onChange={e => setCompMes(e.target.value)}
                  className="border border-purple-300 bg-purple-50 rounded-xl px-3 py-2 text-[11px] font-semibold text-purple-700 outline-none">
                  <option value="">— mes —</option>
                  {mesesDisponibles.map(m => <option key={m} value={m}>{keyToLabel(m)}</option>)}
                </select>
              )}
            </>
          )}

          {/* Presupuesto toggle */}
          <button
            onClick={() => setPresupuestoOn(v => !v)}
            className={clsx(
              'flex items-center gap-1.5 border rounded-xl px-3.5 py-2 text-[12px] font-medium transition-all',
              presupuestoOn
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'bg-white border-gray-200 text-gray-600 hover:border-emerald-400 hover:text-emerald-600',
            )}
          >
            <Wallet className="w-3.5 h-3.5 opacity-80" />
            <span className="font-semibold text-[11px]">Presupuesto</span>
          </button>

          {/* Toggle Total / Hasta hoy — sólo tiene sentido en el mes en curso */}
          {modoFiltro === 'mes' && mesDesde === mesHasta && esMesActualChile(mesDesde) && (
            <button
              onClick={() => setModoGastos(m => m === 'total' ? 'hastaHoy' : 'total')}
              className={clsx(
                'flex items-center gap-1 border rounded-xl px-3 py-2 text-[11px] font-semibold transition-all',
                modoGastos === 'total'
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'bg-white border-gray-200 text-gray-600 hover:border-emerald-400 hover:text-emerald-600',
              )}
            >
              {modoGastos === 'total' ? 'Total' : 'Hasta hoy'}
            </button>
          )}
        </div>
      </div>

      <main className="flex-1 px-3 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5 pb-8">
        <AnalysisTransitionNotice status={gastosEnTransicion} />


        {/* ── KPIs ── */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          {[
            {
              label: 'Ventas Total', value: loadingSheet ? '...' : fmtFull(ventasReal),
              comp: hasComp && ventasComp > 0 ? fmtFull(ventasComp) : null,
              deltaPct: hasComp && ventasComp > 0 ? (((ventasReal - ventasComp) / ventasComp) * 100).toFixed(1) : null,
              icon: <DollarSign className="w-4 h-4 text-blue-600" />, bg: 'bg-blue-50',
            },
            {
              label: 'Gasto Total', value: loadingSheet ? '...' : fmtFull(gastosReal),
              comp: hasComp && gastosComp > 0 ? fmtFull(gastosComp) : null,
              deltaPct: hasComp && gastosComp > 0 ? (((gastosReal - gastosComp) / gastosComp) * 100).toFixed(1) : null,
              icon: <Receipt className="w-4 h-4 text-red-500" />, bg: 'bg-red-50',
            },
            {
              label: 'Margen Neto', value: `${margen}%`,
              comp: margenComp ? `${margenComp}%` : null,
              deltaPct: margenComp ? (parseFloat(margen) - parseFloat(margenComp)).toFixed(1) : null,
              icon: <BarChart2 className="w-4 h-4 text-green-600" />, bg: 'bg-green-50',
            },
            {
              label: 'Índice 60', value: loadingSheet ? '...' : ventasReal > 0 ? `${((gastosReal / ventasReal) * 100).toFixed(1)}%` : '—', comp: null, deltaPct: null,
              icon: <Activity className="w-4 h-4 text-purple-600" />, bg: 'bg-purple-50',
            },
            {
              label: 'Índice P', value: loadingSheet ? '...' : ventasReal > 0 ? `${indiceP}%` : '—',
              comp: null, deltaPct: null,
              sub: loadingSheet ? null : fmtFull(gastosSinPanaderia),
              icon: <Wallet className="w-4 h-4 text-orange-500" />, bg: 'bg-orange-50',
            },
          ].map(k => {
            const delta = k.deltaPct !== null ? parseFloat(k.deltaPct) : null;
            const pos = delta === null ? true : delta >= 0;
            return (
            <div key={k.label} className="rounded-2xl p-3 sm:p-5 shadow-sm" style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between mb-2 sm:mb-3">
                <p className="text-[9px] sm:text-[10px] font-bold tracking-widest text-gray-400 uppercase">{k.label}</p>
                <div className={clsx('w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center', k.bg)}>{k.icon}</div>
              </div>
              <div className="flex items-end gap-1.5 mb-1">
                <p className="text-[14px] sm:text-[20px] font-black leading-none break-words" style={{ color: 'var(--text)' }}>{k.value}</p>
                {delta !== null && (
                  <span className={clsx('text-[11px] font-bold pb-0.5', pos ? 'text-green-600' : 'text-red-500')}>
                    {pos ? <TrendingUp className="w-3 h-3 inline mr-0.5" /> : <TrendingDown className="w-3 h-3 inline mr-0.5" />}
                    {pos ? '+' : ''}{k.deltaPct}%
                  </span>
                )}
              </div>
              {k.comp
                ? <p className="text-[10px] text-blue-500 font-medium">comp: {k.comp}</p>
                : (k as any).sub
                  ? <p className="text-[10px] font-medium" style={{ color: 'var(--text-3)' }}>Gasto: {(k as any).sub}</p>
                  // Índice 60 acá incluye la venta externa de Producción salvo que haya un
                  // único local elegido (mismo criterio que totalVentas/totalGastos, ver
                  // includeProduccion más arriba). Su gasto NO entra: es intercompañía y el
                  // local ya lo paga. Factor Índice mide sólo los 4 locales físicos, a
                  // propósito — se aclara para que la diferencia no parezca un error.
                  : k.label === 'Índice 60' && localSel.length !== 1
                    ? <p className="text-[10px] text-gray-400">Incluye venta externa de Producción</p>
                    : <p className="text-[10px] text-gray-400">{hasComp ? 'sin datos comparativos' : 'Período seleccionado'}</p>
              }
            </div>
            );
          })}
        </div>

        {/* ── Facturas que quedaron fuera de los totales por falta de vencimiento ── */}
        <FacturasSinFecha facturas={facturasSinFecha} />

        {/* ── Panel de Comparación ── */}
        {hasComp && (
          <ComparisonPanel
            labelA={
              isLocalComp
                ? localSel[0]
                : modoFiltro === 'dia' && (fechaDesde || fechaHasta)
                  ? `${fechaDesde || '…'} → ${fechaHasta || '…'}`
                  : formatMesesLabel(mesesSelOrdenados)
            }
            labelB={
              isLocalComp
                ? localSel[1]
                : compMes
                  ? keyToLabel(compMes)
                  : 'Período B'
            }
            colorA="#3B82F6"
            colorB="#8B5CF6"
            loading={loadingSheet}
            metrics={[
              {
                label: 'Ventas',
                valueA: ventasReal,
                valueB: ventasComp,
                format: fmtFull,
                higherIsBetter: true,
              },
              {
                label: 'Gastos',
                valueA: gastosReal,
                valueB: gastosComp,
                format: fmtFull,
                higherIsBetter: false,
              },
              {
                label: 'Margen %',
                valueA: parseFloat(margen),
                valueB: margenComp !== null ? parseFloat(margenComp) : null,
                format: v => v.toFixed(1) + '%',
                higherIsBetter: true,
              },
            ]}
          />
        )}

        {/* ── Gráfico interactivo ── */}
        <div className="rounded-2xl p-5 shadow-sm" style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
          {/* Controles */}
          <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-bold text-gray-900 mr-2">Tendencia</h3>

              {/* Métrica */}
              <div className="flex items-center bg-gray-100 rounded-xl p-1 gap-1">
                {(['ventas', 'gastos', 'ambos'] as Metrica[]).map(m => (
                  <button key={m} onClick={() => setMetrica(m)}
                    className={clsx('px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all capitalize',
                      metrica === m ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700')}>
                    {m === 'ambos' ? 'Ventas + Gastos' : m.charAt(0).toUpperCase() + m.slice(1)}
                  </button>
                ))}
              </div>

              {/* Rango activo */}
              {mesesSelOrdenados.length > 0 && (
                <span className="text-[11px] text-gray-500 bg-gray-100 rounded-xl px-3 py-1.5 font-medium">
                  {formatMesesLabel(mesesSelOrdenados)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Tipo de gráfico */}
              <div className="flex items-center bg-gray-100 rounded-xl p-1 gap-1">
                <button onClick={() => setTipoGrafico('area')}
                  className={clsx('p-1.5 rounded-lg transition-all', tipoGrafico === 'area' ? 'bg-white shadow-sm' : 'hover:bg-white/60')}
                  title="Área">
                  <Activity className={clsx('w-3.5 h-3.5', tipoGrafico === 'area' ? 'text-blue-600' : 'text-gray-400')} />
                </button>
                <button onClick={() => setTipoGrafico('linea')}
                  className={clsx('p-1.5 rounded-lg transition-all', tipoGrafico === 'linea' ? 'bg-white shadow-sm' : 'hover:bg-white/60')}
                  title="Línea">
                  <TrendingUp className={clsx('w-3.5 h-3.5', tipoGrafico === 'linea' ? 'text-blue-600' : 'text-gray-400')} />
                </button>
                <button onClick={() => setTipoGrafico('barras')}
                  className={clsx('p-1.5 rounded-lg transition-all', tipoGrafico === 'barras' ? 'bg-white shadow-sm' : 'hover:bg-white/60')}
                  title="Barras">
                  <LayoutGrid className={clsx('w-3.5 h-3.5', tipoGrafico === 'barras' ? 'text-blue-600' : 'text-gray-400')} />
                </button>
              </div>

              <button onClick={handleExportChart} className="flex items-center gap-1.5 text-[12px] text-blue-600 font-semibold hover:text-blue-800 transition-colors border border-blue-200 rounded-lg px-3 py-1.5">
                <Download className="w-3.5 h-3.5" />
                Exportar
              </button>
            </div>
          </div>

          {/* Leyenda rápida */}
          <div className="flex items-center gap-4 mb-3">
            {(metrica === 'ventas' || metrica === 'ambos') && (
              <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                <span className="w-3 h-0.5 bg-blue-500 inline-block rounded" />Ventas
              </div>
            )}
            {(metrica === 'gastos' || metrica === 'ambos') && (
              <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                <span className="w-3 h-0.5 bg-red-500 inline-block rounded" />Gastos
              </div>
            )}
            <span className="text-[10px] text-gray-300">|</span>
            {modoFiltro === 'dia'
              ? <span className="text-[10px] text-blue-500 font-medium">{fechaDesde || '…'} → {fechaHasta || '…'} · {chartData.length} punto{chartData.length !== 1 ? 's' : ''}</span>
              : <span className="text-[10px] text-gray-400">{chartData.length} {chartData.length === 1 ? 'mes' : 'meses'}</span>
            }
          </div>

          <InteractiveChart data={chartDataWithPres} metrica={metrica} tipo={tipoGrafico} hasComp={hasComp && !isMultiLocal} localDefs={isMultiLocal ? localDefs : undefined} localName={localSel.length === 1 ? localSel[0] : undefined} showPresupuesto={presupuestoOn} />
        </div>

        {/* ── Bottom Row ── */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">

          {/* Proyección de Ventas */}
          <div className="sm:col-span-1 rounded-2xl p-5 shadow-sm" style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>Proyección de Ventas</h3>
              {proyeccionData.length > 0 && (
                <button
                  onClick={() => setProyeccionExpandida(true)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors hover:bg-gray-100"
                  title="Ver en grande" aria-label="Expandir Proyección de Ventas"
                  style={{ color: 'var(--text-3)' }}>
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <p className="text-[10px] mb-4" style={{ color: 'var(--text-3)' }}>
              (Ventas reales / días con registro) × días del mes
            </p>
            {proyeccionData.length === 0 ? (
              <div className="flex items-center justify-center h-[180px]">
                <p className="text-[11px]" style={{ color: 'var(--text-3)' }}>
                  {mesesSel.size !== 1 ? 'Elegí un solo mes para ver la proyección' : 'Sin datos para proyectar'}
                </p>
              </div>
            ) : (
              <ProyeccionBody data={proyeccionData} total={proyeccionTotal} height={200} />
            )}
          </div>

          {/* Top Proveedores (datos reales del Sheet) */}
          <div className="sm:col-span-2 rounded-2xl p-5 shadow-sm" style={{ background: 'var(--card)', border: '1px solid var(--border)' }}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>Top Proveedores</h3>
              <div className="flex items-center gap-2">
                {!filteredData.hasComp && (
                  <div className="flex items-center rounded-lg p-0.5 gap-0.5" style={{ background: 'var(--hover)' }}>
                    <button
                      onClick={() => setProveedoresVista('lista')}
                      title="Ver como lista" aria-label="Ver como lista" aria-pressed={proveedoresVista === 'lista'}
                      className="w-7 h-7 flex items-center justify-center rounded-md transition-all"
                      style={proveedoresVista === 'lista'
                        ? { background: 'var(--card)', color: 'var(--active-text)', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }
                        : { color: 'var(--text-3)' }}>
                      <ListIcon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setProveedoresVista('torta')}
                      title="Ver como gráfico de pastel" aria-label="Ver como gráfico de pastel" aria-pressed={proveedoresVista === 'torta'}
                      className="w-7 h-7 flex items-center justify-center rounded-md transition-all"
                      style={proveedoresVista === 'torta'
                        ? { background: 'var(--card)', color: 'var(--active-text)', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }
                        : { color: 'var(--text-3)' }}>
                      <PieChartIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <button
                  onClick={() => {
                    exportToCSV(filteredData.topProveedores.map((p, i) => ({
                      '#': i + 1, Proveedor: p.nombre, 'Monto CLP': p.monto,
                      '% del Total': gastosOriginales > 0 ? ((p.monto / gastosOriginales) * 100).toFixed(1) + '%' : '—',
                    })), 'top_proveedores');
                    toast('Top proveedores exportado');
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[11px] font-semibold transition-colors">
                  <Download className="w-3 h-3" />CSV
                </button>
              </div>
            </div>

            {!loadingSheet && !filteredData.hasComp && proveedoresVista === 'torta' ? (
              /* ── Vista de torta ── */
              filteredData.topProveedores.length === 0 ? (
                <p className="text-[11px] text-gray-400 py-8 text-center">Sin datos para el período seleccionado</p>
              ) : (
                <div className="min-h-[320px]">
                  <ResponsiveContainer width="100%" height={320} minWidth={280}>
                    <PieChart>
                      <Pie
                        isAnimationActive={false}
                        data={filteredData.topProveedores.map(p => ({ name: p.nombre || '(sin nombre)', value: p.monto }))}
                        dataKey="value" nameKey="name"
                        cx="38%" cy="50%" innerRadius={55} outerRadius={105}
                        paddingAngle={2}
                      >
                        {filteredData.topProveedores.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                      </Pie>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const d = payload[0];
                          const value = (d.value as number) ?? 0;
                          const pct = gastosOriginales > 0 ? ((value / gastosOriginales) * 100).toFixed(1) : '0';
                          return (
                            <div className="rounded-xl shadow-lg px-3 py-2.5 text-[11px]"
                              style={{ background: 'var(--card)', border: '1px solid var(--border-2)', color: 'var(--text)' }}>
                              <p className="font-bold mb-1">{d.name}</p>
                              <p style={{ color: 'var(--text-3)' }}>{fmtFull(value)} · {pct}%</p>
                            </div>
                          );
                        }}
                      />
                      <Legend layout="vertical" align="right" verticalAlign="middle" iconType="circle" iconSize={8}
                        wrapperStyle={{ fontSize: 11 }}
                        formatter={(value: string) => <span style={{ color: 'var(--text-2)' }}>{value}</span>} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )
            ) : filteredData.hasComp && filteredData.topProveedoresComp.length > 0 ? (
              /* ── Modo comparativo: 2 columnas ── */
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { label: localSel[0], list: filteredData.topProveedores, gastos: gastosOriginales, color: 'text-blue-600', bar: 'bg-blue-400' },
                  { label: localSel[1], list: filteredData.topProveedoresComp, gastos: gastosOriginalesComp, color: 'text-purple-600', bar: 'bg-purple-400' },
                ].map(({ label, list, gastos, color, bar }) => (
                  <div key={label}>
                    <p className={`text-[10px] font-bold uppercase tracking-wider mb-2 ${color}`}>{label}</p>
                    <div className="grid grid-cols-[1.5rem_1fr_5.5rem_3.5rem] gap-1.5 pb-1.5 border-b" style={{ borderColor: 'var(--border)' }}>
                      {['#', 'Proveedor', 'Monto', '%'].map(c => (
                        <p key={c} className="text-[9px] font-bold tracking-widest text-gray-400 uppercase">{c}</p>
                      ))}
                    </div>
                    <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                      {loadingSheet ? Array.from({ length: 5 }).map((_, i) => (
                        <div key={i} className="grid grid-cols-[1.5rem_1fr_5.5rem_3.5rem] gap-1.5 py-2 animate-pulse">
                          <div className="h-2.5 bg-gray-200 rounded w-3" />
                          <div className="h-2.5 bg-gray-200 rounded" />
                          <div className="h-2.5 bg-gray-200 rounded" />
                          <div className="h-2.5 bg-gray-200 rounded w-6" />
                        </div>
                      )) : list.length === 0 ? (
                        <p className="text-[11px] text-gray-400 py-3 text-center">Sin datos</p>
                      ) : list.map((p, i) => {
                        const pct = gastos > 0 ? ((p.monto / gastos) * 100).toFixed(1) : '0';
                        return (
                          <div
                            key={p.nombre}
                            onClick={() => setProveedorModal({ nombre: p.nombre, localFilter: label })}
                            className="grid grid-cols-[1.5rem_1fr_5.5rem_3.5rem] gap-1.5 py-2 items-center rounded cursor-pointer hover:bg-gray-50/40 transition-colors"
                          >
                            <span className="text-[10px] font-bold text-gray-400">#{i + 1}</span>
                            <p className="text-[10px] font-semibold truncate" style={{ color: 'var(--text)' }}>{p.nombre || '(sin nombre)'}</p>
                            <p className={`text-[10px] font-bold ${color}`}>{fmtFull(p.monto)}</p>
                            <div className="flex items-center gap-1">
                              <div className="flex-1 bg-gray-100 rounded-full h-1.5">
                                <div className={`h-1.5 rounded-full ${bar}`} style={{ width: `${Math.min(parseFloat(pct), 100)}%` }} />
                              </div>
                              <span className="text-[9px] text-gray-400 w-5 text-right">{pct}%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* ── Modo normal: 1 columna ── */
              <>
                <div className="grid grid-cols-[2rem_1fr_6rem_4rem] gap-2 pb-2 border-b" style={{ borderColor: 'var(--border)' }}>
                  {['#', 'Proveedor', 'Monto', '%'].map(c => (
                    <p key={c} className="text-[9px] font-bold tracking-widest text-gray-400 uppercase">{c}</p>
                  ))}
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {loadingSheet ? (
                    Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="grid grid-cols-[2rem_1fr_6rem_4rem] gap-2 py-2.5 animate-pulse">
                        <div className="h-3 bg-gray-200 rounded w-4" />
                        <div className="h-3 bg-gray-200 rounded" />
                        <div className="h-3 bg-gray-200 rounded" />
                        <div className="h-3 bg-gray-200 rounded w-8" />
                      </div>
                    ))
                  ) : filteredData.topProveedores.length === 0 ? (
                    <p className="text-[11px] text-gray-400 py-4 text-center">Sin datos para el período seleccionado</p>
                  ) : (
                    filteredData.topProveedores.map((p, i) => {
                      const pct = gastosOriginales > 0 ? ((p.monto / gastosOriginales) * 100).toFixed(1) : '0';
                      return (
                        <div
                          key={p.nombre}
                          onClick={() => setProveedorModal({ nombre: p.nombre, localFilter: null })}
                          className="grid grid-cols-[2rem_1fr_6rem_4rem] gap-2 py-2.5 items-center rounded-lg cursor-pointer hover:bg-gray-50/40 transition-colors"
                        >
                          <span className="text-[11px] font-bold text-gray-400">#{i + 1}</span>
                          <p className="text-[11px] font-semibold truncate" style={{ color: 'var(--text)' }}>{p.nombre || '(sin nombre)'}</p>
                          <p className="text-[11px] font-bold text-red-500">{fmtFull(p.monto)}</p>
                          <div className="flex items-center gap-1">
                            <div className="flex-1 bg-gray-100 rounded-full h-1.5">
                              <div className="h-1.5 rounded-full bg-red-400" style={{ width: `${Math.min(parseFloat(pct), 100)}%` }} />
                            </div>
                            <span className="text-[9px] text-gray-400 w-6 text-right">{pct}%</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </main>

      {/* Modal proveedor */}
      {proveedorModal && proveedorDetalle && (
        <ProveedorModal
          nombre={proveedorModal.nombre}
          detalle={proveedorDetalle}
          onClose={() => setProveedorModal(null)}
        />
      )}

      {/* Modal Proyección de Ventas expandida */}
      {proyeccionExpandida && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)' }}
          onClick={() => setProyeccionExpandida(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl overflow-y-auto"
            style={{ background: 'var(--card)', border: '1px solid var(--border)' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b sticky top-0" style={{ borderColor: 'var(--border)', background: 'var(--card)' }}>
              <div>
                <h2 className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>Proyección de Ventas</h2>
                <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-3)' }}>
                  (Ventas reales / días con registro) × días del mes
                </p>
              </div>
              <button
                onClick={() => setProyeccionExpandida(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors text-gray-400 text-lg leading-none"
              >✕</button>
            </div>
            <div className="px-6 py-5">
              <ProyeccionBody data={proyeccionData} total={proyeccionTotal} height={420} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

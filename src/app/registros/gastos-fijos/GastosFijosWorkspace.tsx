// src/app/registros/gastos-fijos/GastosFijosWorkspace.tsx
'use client';

import React, { useState } from 'react';
import CargaMes from './CargaMes';
import GastosFijosHistorial from './GastosFijosHistorial';

export default function GastosFijosWorkspace({ mesActual }: { mesActual: string }) {
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-4 sm:space-y-5">
      <CargaMes mesActual={mesActual} onGuardado={() => setVersion((v) => v + 1)} />
      <GastosFijosHistorial version={version} />
    </div>
  );
}

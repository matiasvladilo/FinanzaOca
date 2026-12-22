import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// El área de registros está detrás de un candado temporal: solo admin entra
// hasta que haya conexión a producción (ver localesEntranARegistros en
// src/lib/area-navigation.ts). La suite corre con el candado ABIERTO para no
// perder la cobertura del alcance por sucursal — que es justamente lo que se
// rehabilita al destrabarlo. Los tests del candado cerrado lo apagan ellos
// mismos con vi.stubEnv.
process.env.NEXT_PUBLIC_GESTION_LOCALES_ABIERTO ??= '1'

afterEach(cleanup)

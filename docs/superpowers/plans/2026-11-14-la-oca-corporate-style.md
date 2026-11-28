# La Oca Corporate Style Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar el sistema de temas light/dark/dracula por un único look fijo "La Oca corporate" (header navy sólido con wordmark de marca, contenido claro, acentos mostaza/naranja en vez de azul), y dejar una skill de proyecto con la guía de estilo.

**Architecture:** Cambio puramente visual (CSS/Tailwind/JSX de presentación) + eliminación de código muerto del sistema de theming. No se toca lógica de negocio, fetch, ni estado funcional de ninguna página.

**Tech Stack:** Next.js (App Router) + Tailwind CSS v4 (variables CSS en `src/app/globals.css`) + lucide-react + next/image.

## Global Constraints

- Alcance solo visual: cero cambios de lógica, fetch, cálculos o comportamiento funcional (spec, sección "Qué NO cambia").
- No se migra/limpia la key `localStorage["theme"]` de navegadores ya logueados — queda inerte.
- No se tocan tipografía, tamaños de fuente, ni el espaciado general más allá de lo ya vigente del refresh Apple-clean (`docs/superpowers/specs/2026-10-25-apple-clean-ui-refresh-design.md`).
- Sidebar y contenido de página se mantienen blancos/claros (sin navy) — solo el chrome de header cambia.
- Spec completa: `docs/superpowers/specs/2026-11-14-la-oca-corporate-style-design.md`.

---

### Task 1: Paleta de marca + fin de dark/dracula + acentos azules → oca — `src/app/globals.css`

**Files:**
- Modify: `src/app/globals.css` (archivo completo — se reemplaza íntegro, 232 líneas actuales)

**Interfaces:**
- Produces: tokens CSS `--header-bg`, `--header-text`, `--active-bg`, `--active-text`, `--brand-navy`, `--brand-navy-soft`, `--brand-navy-dark`, `--brand-mustard`, `--brand-orange` en `:root`, consumidos por Tasks 3 y 5.
- Produces: override global (sin prefijo de clase de tema) de las clases Tailwind `bg-blue-*`/`text-blue-*`/`border-blue-*`/`ring-blue-*` (base, hover, focus) usadas en decenas de componentes existentes (Dashboard, Ventas, Merma, Factor Índice, Informes, AsistenteChat, KPICard, PeriodSelect, MonthMultiSelect, DateRangeCalendar, etc.) — ningún otro archivo de componente se toca para este recoloreo.

- [ ] **Step 1: Reemplazar el contenido completo de `globals.css`**

```css
@import "tailwindcss";

/* El selector dark: de Tailwind se deja apuntando a una clase que ya no
   se agrega nunca a <html> (el sistema de theming se eliminó — ver Task 3).
   Esto neutraliza para siempre cualquier clase dark: suelta que haya
   quedado en componentes, sin tener que salir a borrarlas una por una. */
@variant dark (&:where(.dark, .dark *));

/* ══════════════════════════════════════════════════════════════════════════
   TEMA ÚNICO: "La Oca corporate"
══════════════════════════════════════════════════════════════════════════ */
:root {
  --bg:             #f5f6fa;
  --card:           #ffffff;
  --border:         #f3f4f6;
  --border-2:       #e5e7eb;
  --text:           #111827;
  --text-2:         #6b7280;
  --text-3:         #9ca3af;
  --sidebar-bg:     #ffffff;
  --sidebar-border: #f3f4f6;
  --header-bg:      #053b84;
  --header-text:    #ffffff;
  --hover:          #f9fafb;
  --active-bg:      #fff7e0;
  --active-text:    #053b84;
  --divider:        #f9fafb;
  --skeleton:       #f3f4f6;
  --chart-grid:     #e9ecef;
  --chart-axis:     #9CA3AF;
  --card-shadow:    0 1px 2px 0 rgba(0,0,0,0.04);

  --brand-navy:       #053b84;
  --brand-navy-soft:  #4d77b8;
  --brand-navy-dark:  #03285c;
  --brand-mustard:    #f9c404;
  --brand-orange:     #e28b29;
}

/* ══════════════════════════════════════════════════════════════════════════
   BASE
══════════════════════════════════════════════════════════════════════════ */
body {
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

* { box-sizing: border-box; }

/* ══════════════════════════════════════════════════════════════════════════
   ACENTOS DE MARCA — clases Tailwind "duras" en azul usadas en toda la app
   (filtros, botones, KPI cards, chat del asistente, etc.) pasan a la paleta
   La Oca. Mismo mecanismo que antes usaban los overrides de .dark/.dracula,
   pero sin prefijo de clase de tema porque ahora solo hay un look.
══════════════════════════════════════════════════════════════════════════ */

.bg-blue-50  { background-color: var(--active-bg); }
.bg-blue-100 { background-color: var(--active-bg); }
.bg-blue-300 { background-color: var(--brand-navy-soft); }
.bg-blue-500 { background-color: var(--brand-navy); }
.bg-blue-600 { background-color: var(--brand-navy); }
.bg-blue-700 { background-color: var(--brand-navy-dark); }

.text-blue-200 { color: var(--brand-navy-soft); }
.text-blue-300 { color: var(--brand-navy-soft); }
.text-blue-400 { color: var(--brand-navy-soft); }
.text-blue-500 { color: var(--active-text); }
.text-blue-600 { color: var(--active-text); }
.text-blue-700 { color: var(--brand-navy-dark); }
.text-blue-800 { color: var(--brand-navy-dark); }

.border-blue-200 { border-color: var(--brand-navy-soft); }
.border-blue-400 { border-color: var(--brand-navy-soft); }
.border-blue-600 { border-color: var(--brand-navy); }

.ring-blue-200 { --tw-ring-color: var(--brand-navy-soft); }
.ring-blue-300 { --tw-ring-color: var(--brand-navy-soft); }
.ring-blue-400 { --tw-ring-color: var(--brand-navy-soft); }
.ring-blue-500 { --tw-ring-color: var(--brand-navy); }
.ring-blue-700 { --tw-ring-color: var(--brand-navy-dark); }

.hover\:bg-blue-300:hover      { background-color: var(--brand-navy-soft); }
.hover\:bg-blue-700:hover      { background-color: var(--brand-navy-dark); }
.hover\:border-blue-400:hover  { border-color: var(--brand-navy); }
.hover\:text-blue-300:hover    { color: var(--brand-navy-soft); }
.hover\:text-blue-400:hover    { color: var(--brand-navy-soft); }
.hover\:text-blue-600:hover    { color: var(--brand-navy); }
.hover\:text-blue-800:hover    { color: var(--brand-navy-dark); }

.focus\:border-blue-400:focus                 { border-color: var(--brand-navy); }
.focus-visible\:border-blue-400:focus-visible { border-color: var(--brand-navy); }
.focus-visible\:ring-blue-400:focus-visible   { --tw-ring-color: var(--brand-navy-soft); }
.focus-visible\:ring-blue-500:focus-visible   { --tw-ring-color: var(--brand-navy); }

/* Selects de "comparar locales" (A/B, Dashboard/Ventas) */
select.bg-blue-50 {
  background-color: var(--active-bg);
  color: var(--active-text);
  border-color: transparent;
}

/* ══════════════════════════════════════════════════════════════════════════
   OTROS OVERRIDES GLOBALES (sin relación con el theming, se mantienen)
══════════════════════════════════════════════════════════════════════════ */

/* Recharts — fondo transparente siempre */
.recharts-wrapper,
.recharts-surface,
.recharts-wrapper svg {
  background: transparent !important;
}

/* Recharts pone tabIndex=0 en el <svg> raíz de cada gráfico (accesibilidad
   de sus tooltips) — un click adentro le da foco y el navegador dibuja su
   outline default (naranja/dorado grueso en este entorno), un rectángulo
   feo alrededor de TODO el gráfico que no tiene nada que ver con el diseño
   de la app. Se saca acá, global, para que no vuelva a aparecer en ningún
   gráfico nuevo. */
.recharts-wrapper svg:focus,
.recharts-surface:focus {
  outline: none;
}

/* Barra de carga sutil (KPIs) — franja que recorre el track, estilo LATAM */
@keyframes topbar-slide {
  0%   { transform: translateX(-100%); }
  100% { transform: translateX(350%); }
}

/* Scrollbar */
::-webkit-scrollbar { width: 4px; height: 4px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 999px; }
::-webkit-scrollbar-thumb:hover { background: #9ca3af; }
```

- [ ] **Step 2: Verificar que el proyecto compila**

Run: `npm run build`
Expected: build exitoso, sin errores de CSS/Tailwind (clases con `:` escapado como `.hover\:bg-blue-300:hover` son sintaxis CSS válida, no de Tailwind — no pasan por el compilador de Tailwind, son selectores CSS planos).

- [ ] **Step 3: Commit**

```bash
git add src/app/globals.css
git commit -m "feat: paleta de marca La Oca + fin de theming dark/dracula en globals.css"
```

---

### Task 2: Asset del wordmark — `public/brand/la-oca-wordmark.png`

**Files:**
- Create: `public/brand/la-oca-wordmark.png`

**Interfaces:**
- Produces: archivo estático servido en `/brand/la-oca-wordmark.png` (1536×364px, fondo transparente), consumido por Task 3.

- [ ] **Step 1: Copiar el asset ya generado y verificado durante el brainstorming**

```bash
mkdir -p public/brand
cp "/private/tmp/claude-501/-Users-matiasvladilo-Desktop-MASTER-FinanzaOca/7b12700a-681c-4e61-ae47-99f8ec85c04e/scratchpad/oca-icon/oca-text-transparent.png" public/brand/la-oca-wordmark.png
```

- [ ] **Step 2: Verificar dimensiones**

Run: `file public/brand/la-oca-wordmark.png`
Expected: `PNG image data, 1536 x 364, 8-bit/color RGBA, non-interlaced` (o dimensiones equivalentes con canal alfa).

- [ ] **Step 3: Commit**

```bash
git add public/brand/la-oca-wordmark.png
git commit -m "feat: agrega wordmark de marca La Oca (recorte del logo oficial)"
```

---

### Task 3: Eliminar el sistema de temas y rediseñar el Header

**Files:**
- Delete: `src/providers/ThemeProvider.tsx`
- Modify: `src/app/layout.tsx`
- Modify: `src/components/layout/Header.tsx`
- Modify: `src/app/page.tsx:599-604`
- Modify: `src/app/factor-indice/page.tsx:429-434`

**Interfaces:**
- Consumes: `--header-bg`, `--header-text` de Task 1; `public/brand/la-oca-wordmark.png` de Task 2.
- Produces: `Header` ya no acepta la prop `title` (se elimina de `HeaderProps`) — ningún otro archivo del repo pasa `title` a `Header` fuera de los dos modificados acá.

- [ ] **Step 1: Borrar `src/providers/ThemeProvider.tsx`**

```bash
rm src/providers/ThemeProvider.tsx
```

- [ ] **Step 2: Reescribir `src/app/layout.tsx`**

```tsx
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import Sidebar from '@/components/layout/Sidebar';
import LayoutShell from '@/components/layout/LayoutShell';
import { ToastContainer } from '@/components/ui/Toast';
import AsistenteBubble from '@/components/asistente/AsistenteBubble';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'FinanzasOca — Dashboard Analítico',
  description: 'Dashboard de analítica empresarial para sucursales de panadería',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className={`${inter.className} min-h-screen`} style={{ background: 'var(--bg)', color: 'var(--text)' }}>
        <Sidebar />
        <LayoutShell>
          {children}
        </LayoutShell>
        <ToastContainer />
        <AsistenteBubble />
      </body>
    </html>
  );
}
```

Nota: se saca `suppressHydrationWarning` de `<html>` — solo estaba para silenciar el mismatch que generaba el script anti-flash (ya no existe) modificando el DOM antes de que React hidrate.

- [ ] **Step 3: Reescribir `src/components/layout/Header.tsx`**

```tsx
'use client';

import Image from 'next/image';
import type { DashboardFilters } from '@/types';

interface HeaderProps {
  filters: DashboardFilters;
  onFiltersChange: (filters: DashboardFilters) => void;
}

export default function Header({}: HeaderProps) {
  return (
    <header className="flex items-center px-3 sm:px-6 py-4 sm:py-5 sticky top-0 z-30"
      style={{ background: 'var(--header-bg)' }}>
      <Image
        src="/brand/la-oca-wordmark.png"
        alt="La Oca"
        width={1536}
        height={364}
        priority
        className="h-7 sm:h-8 w-auto select-none"
      />
    </header>
  );
}
```

- [ ] **Step 4: Quitar `title="Data Analytics Desk"` en `src/app/page.tsx:599-604`**

Antes:
```tsx
      <Header
        filters={filters}
        onFiltersChange={setFilters}
        title="Data Analytics Desk"
      />
```

Después:
```tsx
      <Header
        filters={filters}
        onFiltersChange={setFilters}
      />
```

- [ ] **Step 5: Quitar `title="Factor Índice"` en `src/app/factor-indice/page.tsx:429-434`**

Antes:
```tsx
      <Header
        filters={headerFiltersStub}
        onFiltersChange={() => {}}
        title="Factor Índice"
      />
```

Después:
```tsx
      <Header
        filters={headerFiltersStub}
        onFiltersChange={() => {}}
      />
```

- [ ] **Step 6: Verificar que el proyecto compila**

Run: `npm run build`
Expected: build exitoso. Si queda algún otro archivo pasando `title` a `Header`, TypeScript falla acá con "Object literal may only specify known properties" — en ese caso buscar `grep -rn "<Header" src/app` y sacarle el `title` también.

- [ ] **Step 7: Verificación visual — Dashboard**

Levantar el dev server (`npm run dev` o el preview configurado), abrir `/`, confirmar:
- Header con fondo navy sólido (`#053b84`).
- Wordmark "La Oca" visible arriba a la izquierda, legible, sin distorsión de aspecto.
- No aparece ningún botón de ciclado de tema.

- [ ] **Step 8: Verificación visual — Factor Índice**

Abrir `/factor-indice`, confirmar el mismo header navy + wordmark (sin el texto "Factor Índice", que ya no se muestra).

- [ ] **Step 9: Commit**

```bash
git add -A src/providers/ThemeProvider.tsx src/app/layout.tsx src/components/layout/Header.tsx src/app/page.tsx src/app/factor-indice/page.tsx
git commit -m "feat: elimina sistema de temas, header pasa a navy con wordmark La Oca"
```

---

### Task 4: Limpiar lógica muerta de modo oscuro en `AsistenteBubble`

**Files:**
- Modify: `src/components/asistente/AsistenteBubble.tsx`

**Interfaces:**
- Consumes: ninguna (componente autocontenido).
- Produces: sin cambios de interfaz pública (sigue siendo `export default function AsistenteBubble()`, sin props).

Con el sistema de temas eliminado (Task 3), `<html>` nunca más tiene las clases `dark`/`dracula`, así que el estado `esOscuro` de este componente queda permanentemente en `false` y todo el `MutationObserver` que lo actualiza es código muerto.

- [ ] **Step 1: Sacar el estado y el observer de tema**

En `src/components/asistente/AsistenteBubble.tsx`, cambiar:

```tsx
  const [esAdmin, setEsAdmin] = useState(false);
  const [vista, setVista] = useState<ChatView>('closed');
  const [esOscuro, setEsOscuro] = useState(false);
  const [pos, setPos] = useState<Pos | null>(null);
```

por:

```tsx
  const [esAdmin, setEsAdmin] = useState(false);
  const [vista, setVista] = useState<ChatView>('closed');
  const [pos, setPos] = useState<Pos | null>(null);
```

- [ ] **Step 2: Sacar el bloque del observer dentro del `useEffect`**

Cambiar:

```tsx
  useEffect(() => {
    setEsAdmin(getClientSession()?.role === 'admin');

    // El tema real de la app no es el de preferencia del SO — el usuario lo
    // puede fijar a mano (claro/oscuro/dracula) vía el toggle del header,
    // guardado en localStorage y aplicado como clase en <html> (ver
    // ThemeProvider). Leer matchMedia acá quedaría desincronizado del tema
    // que el usuario realmente eligió, y nunca detectaría "dracula" (que
    // globals.css trata igual que "dark"). Nos fijamos directo en la clase
    // real de <html>, con un observer para que la burbuja siga el cambio de
    // tema sin necesitar recargar la página.
    const root = document.documentElement;
    const actualizarTema = () => setEsOscuro(root.classList.contains('dark') || root.classList.contains('dracula'));
    actualizarTema();
    const observer = new MutationObserver(actualizarTema);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });

    // Posición inicial: la última que el usuario dejó, re-clampeada por si
    // la guardó en una pantalla más grande y ahora es más chica (o al revés).
    let inicial: Pos;
    try {
      const guardada = localStorage.getItem(STORAGE_KEY);
      inicial = guardada ? clamp(JSON.parse(guardada) as Pos) : posicionPorDefecto();
    } catch {
      inicial = posicionPorDefecto();
    }
    setPos(inicial);

    const onResize = () => setPos(p => (p ? clamp(p) : p));
    window.addEventListener('resize', onResize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);
```

por:

```tsx
  useEffect(() => {
    setEsAdmin(getClientSession()?.role === 'admin');

    // Posición inicial: la última que el usuario dejó, re-clampeada por si
    // la guardó en una pantalla más grande y ahora es más chica (o al revés).
    let inicial: Pos;
    try {
      const guardada = localStorage.getItem(STORAGE_KEY);
      inicial = guardada ? clamp(JSON.parse(guardada) as Pos) : posicionPorDefecto();
    } catch {
      inicial = posicionPorDefecto();
    }
    setPos(inicial);

    const onResize = () => setPos(p => (p ? clamp(p) : p));
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);
```

- [ ] **Step 3: Fijar el avatar a la versión clara**

Cambiar:

```tsx
        <Image
          src={esOscuro ? '/assistant/agente-oscuro.png' : '/assistant/agente-claro.png'}
          alt="Asistente"
```

por:

```tsx
        <Image
          src="/assistant/agente-claro.png"
          alt="Asistente"
```

- [ ] **Step 4: Verificar que el proyecto compila**

Run: `npm run build`
Expected: build exitoso, sin warnings de variable `esOscuro`/`observer` declarada y no usada.

- [ ] **Step 5: Commit**

```bash
git add src/components/asistente/AsistenteBubble.tsx
git commit -m "chore: saca lógica muerta de modo oscuro en AsistenteBubble"
```

---

### Task 5: Header de Merma pasa a usar las variables de tema (hoy hardcodeado en blanco)

**Files:**
- Modify: `src/app/merma/page.tsx:508-526`

**Interfaces:**
- Consumes: `--header-bg`, `--header-text`, `--border` de Task 1.

Es el único header de la app que no usa `var(--header-bg)` (está hardcodeado a `bg-white`/`border-gray-100`/`text-gray-900`), así que hoy se queda blanco aunque el resto del chrome ya pasó a navy. El resto de la página (tabla, filtros) no se toca — hay cambios sin commitear en este archivo más abajo (zona de tabla, líneas 1100+), este Step solo toca el bloque de header.

- [ ] **Step 1: Reemplazar el `<header>` de Merma**

Antes (`src/app/merma/page.tsx:508-526`):

```tsx
      <header className="flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 bg-white border-b border-gray-100 sticky top-0 z-30">
        <h1 className="text-[18px] font-bold text-gray-900">Dashboard de Merma</h1>
        <div className="hidden sm:flex items-center gap-2 flex-1 max-w-xs mx-3 sm:mx-6">
          <div className="flex items-center gap-2 w-full bg-gray-100 rounded-full px-3 py-2">
            <Search className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar producto o registro..."
              className="bg-transparent text-[12px] text-gray-600 outline-none w-full placeholder-gray-400"
            />
          </div>
        </div>
        <button className="relative p-2 text-gray-400 hover:text-gray-600 transition-colors">
          <Bell className="w-4 h-4" />
          <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full" />
        </button>
      </header>
```

Después:

```tsx
      <header className="flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 sticky top-0 z-30"
        style={{ background: 'var(--header-bg)' }}>
        <h1 className="text-[18px] font-bold" style={{ color: 'var(--header-text)' }}>Dashboard de Merma</h1>
        <div className="hidden sm:flex items-center gap-2 flex-1 max-w-xs mx-3 sm:mx-6">
          <div className="flex items-center gap-2 w-full bg-white/10 rounded-full px-3 py-2">
            <Search className="w-3.5 h-3.5 text-white/60 flex-shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar producto o registro..."
              className="bg-transparent text-[12px] text-white outline-none w-full placeholder-white/50"
            />
          </div>
        </div>
        <button className="relative p-2 text-white/70 hover:text-white transition-colors">
          <Bell className="w-4 h-4" />
          <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full" />
        </button>
      </header>
```

- [ ] **Step 2: Verificar que el proyecto compila**

Run: `npm run build`
Expected: build exitoso.

- [ ] **Step 3: Verificación visual — Merma**

Abrir `/merma`, confirmar header navy, título "Dashboard de Merma" en blanco legible, buscador y campana con contraste correcto sobre navy.

- [ ] **Step 4: Commit**

```bash
git add src/app/merma/page.tsx
git commit -m "fix: header de Merma usa las variables de tema en vez de blanco hardcodeado"
```

---

### Task 6: Skill de proyecto — guía de estilo "La Oca"

**Files:**
- Create: `.claude/skills/la-oca-style/SKILL.md`

**Interfaces:**
- Produces: skill `la-oca-style` invocable por nombre en futuras conversaciones de Claude Code sobre este repo.

- [ ] **Step 1: Crear el directorio y el archivo de la skill**

```bash
mkdir -p .claude/skills/la-oca-style
```

Contenido de `.claude/skills/la-oca-style/SKILL.md`:

```markdown
---
name: la-oca-style
description: Guía de marca visual "La Oca" para este proyecto — paleta de colores, uso del wordmark, y reglas de estilo corporate (header navy + contenido claro + acentos mostaza/naranja). Usar antes de cualquier cambio visual/CSS/componente de UI en este repo.
---

# Estilo "La Oca"

Guía de marca de FinanzasOca. Definida en `docs/superpowers/specs/2026-11-14-la-oca-corporate-style-design.md` a partir del logo oficial "La Oca" (cabeza de pato/ganso mostaza, pico naranja, fondo/contorno navy) y de una referencia de estilo "corporate" — header sólido de marca + contenido claro + acento de marca puntual — inspirada en LATAM Airlines.

## Paleta de marca

| Token CSS | Hex | Uso |
|---|---|---|
| `--brand-navy` | `#053b84` | Header de la app, texto de acento sobre fondo claro, botones sólidos |
| `--brand-navy-soft` | `#4d77b8` | Bordes/rings/texto de acento en peso intermedio |
| `--brand-navy-dark` | `#03285c` | Estados hover/focus de elementos navy sólidos |
| `--brand-mustard` | `#f9c404` | Acento primario puntual: chips activos, fondo pálido de estado activo (`--active-bg`) |
| `--brand-orange` | `#e28b29` | Acento secundario puntual |

Todas definidas en `src/app/globals.css`, bloque `:root`.

## Principio de layout

**Header navy sólido + contenido claro + acento mostaza/naranja puntual — nunca mostaza/naranja como fondo de áreas grandes.** El sidebar y el contenido de página se mantienen blancos/grises claros (`--bg`, `--card`, `--sidebar-bg`). El mostaza/naranja se usa solo en chips, botones, barras de gráfico, estados activos — igual que LATAM usa su rojo de marca solo en CTAs puntuales, nunca como fondo general.

## Wordmark

`public/brand/la-oca-wordmark.png` — PNG transparente, recorte del wordmark oficial del logo (1536×364px, relación de aspecto ≈ 4.22:1). Se usa en `src/components/layout/Header.tsx` vía `next/image`. Al redimensionar, escalar solo por altura (`h-* w-auto`) para no distorsionar la proporción.

## Clases Tailwind de azul → marca

Gran parte de la UI existente usa `bg-blue-600`/`text-blue-600`/etc. de Tailwind como su acento de marca (botones, chips activos, KPI cards, chat del asistente). En vez de tocar cada componente uno por uno, `src/app/globals.css` tiene un bloque de overrides globales (sin prefijo de clase de tema) que pisa esas clases exactas por los tokens de arriba. Si agregás un componente nuevo: seguí usando las clases Tailwind `bg-blue-*`/`text-blue-*`/`border-blue-*`/`ring-blue-*` normales (base, `hover:`, `focus:`, `focus-visible:`) — el override las recolorea automáticamente a la paleta La Oca. Solo usar `var(--brand-navy)`/`var(--brand-mustard)`/`var(--brand-orange)` a mano para casos que no entren en ese patrón (ej. SVGs inline, gráficos).

## Qué NO hacer

- No reintroducir un sistema de temas light/dark/dracula sin discutirlo antes — se eliminó deliberadamente (spec del 2026-11-14) a favor de un único look fijo.
- No usar `--brand-mustard`/`--brand-orange` como color de fondo de áreas grandes (sidebar, contenido, cards) — son acentos puntuales, no fondos.
- No usar mostaza como color de texto sobre fondo claro — el contraste es insuficiente. Para texto de acento sobre fondo claro usar `--brand-navy`/`--active-text`.
```

- [ ] **Step 2: Commit**

```bash
git add .claude/skills/la-oca-style/SKILL.md
git commit -m "docs: agrega skill de proyecto con la guía de estilo La Oca"
```

---

### Task 7: Verificación final cruzada

**Files:** ninguno (solo verificación manual, sin cambios de código)

- [ ] **Step 1: Recorrer todas las páginas con el dev server**

Levantar el dev server, visitar en orden: `/` (Dashboard), `/factor-indice`, `/ventas`, `/merma`, `/produccion`, `/informes`. En cada una confirmar:
- Donde haya un header de chrome sticky (Dashboard, Factor Índice, Ventas, Merma), se ve navy.
- Los chips/botones/estados "activos" que antes eran azules (filtros de sucursal, toggles, botones "Aplicar"/CSV/etc.) ahora se ven mostaza/navy en vez de azul Tailwind puro.
- Ningún botón de ciclado de tema visible en ningún header.
- No quedan errores en la consola del navegador relacionados a `ThemeProvider`/`useTheme` (import roto).

- [ ] **Step 2: Confirmar que no quedan referencias muertas**

Run: `grep -rn "ThemeProvider\|useTheme" src --include="*.tsx" --include="*.ts"`
Expected: sin resultados (o solo comentarios de texto si alguno quedó, a revisar y limpiar si aparece).

- [ ] **Step 3: Build final**

Run: `npm run build`
Expected: build exitoso sin errores ni warnings nuevos.

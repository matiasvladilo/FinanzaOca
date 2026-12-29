import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

// Vista previa que muestran WhatsApp, iMessage, etc. al pegar el link.
// Se genera en el build; el pato va a su tamaño original (256 px) para que
// no se pixele.
export const alt = 'FinanzasOca';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpengraphImage() {
  const icon = await readFile(join(process.cwd(), 'public/brand/la-oca-icon-256.png'));
  const src = `data:image/png;base64,${icon.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex', alignItems: 'center',
          justifyContent: 'center', gap: 56, background: '#000000',
        }}
      >
        <img src={src} width={256} height={256} alt="" />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 88, fontWeight: 700, color: '#FFC107' }}>FinanzasOca</div>
          <div style={{ fontSize: 36, color: '#FFFFFF', marginTop: 8 }}>Dashboard de La Oca</div>
        </div>
      </div>
    ),
    size,
  );
}

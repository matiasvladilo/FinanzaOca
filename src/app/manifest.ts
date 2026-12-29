import type { MetadataRoute } from 'next';

// Lo leen Android y Chrome al "Agregar a la pantalla de inicio": de acá salen
// el nombre y el ícono del acceso directo. iPhone usa apple-icon.png.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'FinanzasOca',
    short_name: 'FinanzasOca',
    start_url: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/icon.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/la-oca-icon-256.png', sizes: '256x256', type: 'image/png' },
    ],
  };
}

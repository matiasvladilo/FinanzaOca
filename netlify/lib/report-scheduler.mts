export async function runScheduledReport(type: 'weekly' | 'monthly'): Promise<Response> {
  const tag = `[report-${type}]`;
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  const secret = process.env.CRON_SECRET;
  if (!baseUrl || !secret) {
    console.error(tag, 'Faltan NEXT_PUBLIC_BASE_URL o CRON_SECRET');
    return new Response('Missing env vars', { status: 500 });
  }

  try {
    const url = new URL(baseUrl.replace(/\/+$/u, '') + '/api/informes/cron');
    url.searchParams.set('type', type);
    const response = await fetch(url.toString(), {
      method: 'GET', redirect: 'error', headers: { 'x-cron-secret': secret },
    });
    const result = await response.json() as {
      ok?: boolean; skipped?: boolean; vistaPrevia?: boolean; partial?: boolean;
    } | null;
    if (!response.ok || result?.ok !== true) {
      console.error(tag, 'Falló el cron', response.status);
      return new Response(`${type} report failed`, { status: 500 });
    }
    if (result.skipped || result.vistaPrevia) {
      console.log(tag, 'Informe omitido');
      return new Response(`${type} report skipped`);
    }
    if (result.partial) {
      console.warn(tag, 'Entrega parcial del informe');
      return new Response(`${type} report partially sent`);
    }
    console.log(tag, 'Informe enviado');
    return new Response(`${type} report sent`);
  } catch {
    console.error(tag, 'No se pudo confirmar el resultado del cron');
    return new Response('Request failed', { status: 500 });
  }
}

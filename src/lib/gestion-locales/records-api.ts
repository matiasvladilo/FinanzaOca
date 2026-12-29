import { NextRequest, NextResponse } from 'next/server';

const MAX_BODY_BYTES = 24 * 1024;
export const recordsUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function recordsReply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function readRecordsFields(req: NextRequest, invalidMessage: string) {
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return recordsReply({ message: 'Envía los datos en formato JSON.' }, 415);
  }
  const decoded = await readRecordsBody(req);
  if (decoded.tooLarge) return recordsReply({ message: 'El envío excede el tamaño permitido.' }, 413);
  const body = decoded.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return recordsReply({ message: invalidMessage }, 400);
  }
  return body as Record<string, unknown>;
}

async function readRecordsBody(req: NextRequest): Promise<{ value: unknown; tooLarge?: false } | { tooLarge: true }> {
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) return { tooLarge: true };
  if (!req.body) return { value: null };

  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return { value: JSON.parse(text + decoder.decode()) };
  } catch {
    return { value: null };
  } finally {
    reader.releaseLock();
  }
}

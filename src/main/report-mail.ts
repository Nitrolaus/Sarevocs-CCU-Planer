import type { Delivery } from '../diagnostics/session-report';
import { formEndpoint, reportForm, reportPage } from '../diagnostics/report-form';

export async function sendSessionMail(text: string, deliver: typeof fetch = fetch): Promise<Delivery> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const { bytes, contentType } = await reportForm(text);
    const response = await deliver(formEndpoint, {
      method: 'POST', redirect: 'manual', credentials: 'omit',
      headers: { 'content-type': contentType, accept: 'text/html' },
      body: bytes, signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 429) return 'throttled';
    if (response.status !== 200 || !response.body) return 'failed';
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 256 * 1024) return 'failed';
      chunks.push(chunk.value);
    }
    const html = Buffer.concat(chunks).toString('utf8');
    const heading = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(html)?.[1] ?? '';
    const plain = (value: string) => value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return reportPage(plain(heading), plain(html));
  } catch { return 'failed'; }
  finally { await reader?.cancel().catch(() => {}); }
}

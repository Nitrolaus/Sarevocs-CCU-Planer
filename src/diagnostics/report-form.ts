import { reportRecipient, reportSubject, type Delivery } from './session-report';

export const formEndpoint = 'https://formsubmit.co/' + reportRecipient;
const projectUrl = 'https://github.com/Nitrolaus/Sarevocs-CCU-Planer';

export async function reportForm(text: string) {
  if (!text.trim() || Buffer.byteLength(text, 'utf8') > 32768) throw Error('Invalid report length');
  const form = new FormData();
  form.set('Bugreport', text);
  form.set('_subject', reportSubject);
  form.set('_url', projectUrl);
  form.set('_captcha', 'false');
  form.set('attachment', new Blob([text], { type: 'text/plain;charset=utf-8' }), 'Bugreport.txt');
  const body = new Response(form);
  return { bytes: Buffer.from(await body.arrayBuffer()), contentType: body.headers.get('content-type')! };
}

export function reportPage(heading: string, text: string): Delivery {
  if (/^check your email$/i.test(heading.trim()) && /needs activation/i.test(text)) return 'activation';
  if (/^thanks!?$/i.test(heading.trim()) && /form was submitted successfully/i.test(text)) return 'submitted';
  return 'failed';
}

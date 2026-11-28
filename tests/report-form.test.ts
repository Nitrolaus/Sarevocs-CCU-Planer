import test from 'node:test';
import assert from 'node:assert/strict';
import { formEndpoint, reportForm, reportPage } from '../src/diagnostics/report-form';
import { sendSessionMail } from '../src/main/report-mail';

test('the approved text is sent once as a multipart message and matching attachment with CAPTCHA disabled', async () => {
  const text = 'CCU-Planer · Bugreport\r\nPrüfung für Grüße 🚀';
  const { bytes, contentType } = await reportForm(text);
  const form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } }).formData();
  assert.deepEqual([...form.keys()].sort(), ['Bugreport', '_captcha', '_subject', '_url', 'attachment']);
  assert.equal(form.get('Bugreport'), text);
  assert.equal(form.get('_captcha'), 'false');
  assert.equal(form.get('_subject'), 'CCU-Planer - Bugreport');
  const file = form.get('attachment') as File;
  assert.equal(file.name, 'Bugreport.txt');
  assert.equal(await file.text(), text);
  assert.equal(formEndpoint, 'https://formsubmit.co/ccubot@pm.me');
  await assert.rejects(reportForm(' '));
  await assert.rejects(reportForm('ä'.repeat(16385)));
});

test('the sender fixes the destination and submits without credentials or following redirects', async () => {
  let calls = 0;
  const deliver: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(url, formEndpoint);
    assert.equal(options?.method, 'POST');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'manual');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('cookie'), null);
    assert.equal(headers.get('authorization'), null);
    const form = await new Response(options?.body, { headers }).formData();
    assert.equal(form.get('_captcha'), 'false');
    return new Response('<h1>Thanks!</h1><p>The form was submitted successfully.</p>');
  };
  assert.equal(await sendSessionMail('Erfundener Bericht', deliver), 'submitted');
  assert.equal(calls, 1);
});

test('activation, rate limiting, redirects, CAPTCHA, network errors and oversized replies never claim delivery', async () => {
  assert.equal(reportPage('Check Your Email', 'This form needs Activation.'), 'activation');
  assert.equal(reportPage('Thanks!', 'The form was submitted successfully.'), 'submitted');
  for (const [body, status, expected] of [
    ['<h1>Check Your Email</h1>This form needs Activation.', 200, 'activation'],
    ['<h1>Almost There</h1><div class="g-recaptcha"></div>', 200, 'failed'],
    ['<h1>Thanks!</h1>The form was submitted successfully.', 302, 'failed'],
    ['', 429, 'throttled'],
    ['', 503, 'failed'],
    ['x'.repeat(256 * 1024 + 1), 200, 'failed'],
    ['', 200, 'failed'],
  ] as const) {
    assert.equal(await sendSessionMail('Erfundener Bericht', async () => new Response(body, { status })), expected);
  }
  assert.equal(await sendSessionMail('Erfundener Bericht', async () => { throw Error('offline'); }), 'failed');
});

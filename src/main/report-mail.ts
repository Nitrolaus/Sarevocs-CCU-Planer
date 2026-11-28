import { app } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Delivery } from '../diagnostics/session-report';
import { protectSessionDirectory } from '../security/directory';

declare const CCU_REPORT_MAIL_SHA256: string;
export async function sendSessionMail(directory: string, text: string): Promise<Delivery> {
  if (process.platform !== 'win32' || typeof CCU_REPORT_MAIL_SHA256 !== 'string') return 'unavailable';
  const file = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked/build/report-mail.exe')
    : path.join(__dirname, 'report-mail.exe');
  let working: string | undefined;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 2*1024*1024 ||
        createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== CCU_REPORT_MAIL_SHA256) return 'unavailable';
    const body = Buffer.from(text, 'utf8');
    if (!body.length || body.length > 32768) return 'failed';
    working = fs.mkdtempSync(path.join(directory, 'Mailversand-'));
    await protectSessionDirectory(working);
    return await new Promise<Delivery>(resolve => {
      const child = spawn(file, [], { cwd:working, stdio:['pipe','ignore','ignore'], windowsHide:true, timeout:120_000 });
      child.once('error', () => resolve('unavailable'));
      child.once('close', code => resolve(code === 0 ? 'submitted' : code === 10 ? 'cancelled' : code === 11 ? 'unavailable' : 'failed'));
      child.stdin.on('error', () => { /* The child's close event reports transport or input failure. */ });
      child.stdin.end(body);
    });
  } catch { return 'unavailable'; }
  finally {
    if (working) {
      try {
        if (fs.lstatSync(working).isDirectory()) fs.unlinkSync(path.join(working, 'Bugreport.txt'));
      } catch { /* The sender normally removes the temporary file itself. */ }
      try { fs.rmdirSync(working); } catch { /* Only remove our empty working directory. */ }
    }
  }
}

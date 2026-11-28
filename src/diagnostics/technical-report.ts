import os from 'node:os';
import type { ConnectionDiagnostics } from './connection';

export function runtimeVersions() {
  const numericVersion = (v: string | undefined) => v && /^\d{1,6}(\.\d{1,6}){1,3}$/.test(v) ? v : 'unbekannt';
  const arch = ['x64','arm64','ia32'].includes(process.arch) ? process.arch : 'unbekannt';
  return [
    'Windows-Version: ' + numericVersion(os.release()) + ' (' + arch + ')',
    'Electron: ' + numericVersion(process.versions.electron) + ' · Chromium: ' + numericVersion(process.versions.chrome),
  ];
}

export function connectionLines(diagnostics: ConnectionDiagnostics, now = Date.now()): string[] {
  const lines: string[] = [];
  const recent = diagnostics.entries().filter(row => {
    const age = now - Date.parse(row.at);
    return age >= 0 && age <= 14 * 86_400_000;
  }).slice(-48);
  for (const row of recent) {
    // ConnectionDiagnostics.entries reconstructs only known event types, categories and bounded numeric codes.
    const details = [row.event, row.target, row.resource, row.networkError, row.httpStatus && 'HTTP ' + row.httpStatus,
      row.code && 'Code ' + row.code, row.reason, row.blockDetail, row.observation, row.hangarFailure,
      row.hangarPage && 'Seite ' + row.hangarPage].filter(Boolean);
    lines.push(row.at + (row.appVersion ? '  [' + row.appVersion + ']' : '') + '  ' + details.join(' · '));
  }
  return lines;
}

import React, { useEffect, useRef, useState } from 'react';
import type { SessionReports } from '../diagnostics/session-report';
import { useText } from './i18n';
import './session-report.css';

type Preview = ReturnType<SessionReports['preview']>;
type SendStatus = Awaited<ReturnType<SessionReports['send']>>['status'];

const messages: Record<SendStatus, string> = {
  submitted: 'FormSubmit hat den Bugreport zum Versand an ccubot@pm.me angenommen.',
  activation: 'Die Supportadresse wartet auf Freischaltung durch den Empfänger.',
  throttled: 'FormSubmit begrenzt gerade die Anzahl der Nachrichten. Versuche es später erneut.',
  cancelled: 'Der Versand wurde abgebrochen.',
  unavailable: 'Der Versand ist gerade nicht verfügbar. Du kannst den Bericht kopieren.',
  failed: 'Es liegt keine Versandbestätigung vor. Du kannst den Bericht kopieren.',
  'invalid-pin': 'Die PIN stimmt nicht. Bitte gib die vier Ziffern erneut ein.',
  'pin-limited': 'Die PIN wurde zu oft falsch eingegeben. Öffne den Bericht in zehn Minuten erneut.',
  expired: 'Diese Vorschau ist abgelaufen. Öffne den Bericht erneut.',
  busy: 'Es läuft bereits ein Versand. Bitte warte einen Moment.',
};

export function SessionReportButton({ restoredFromSavedSession }: { restoredFromSavedSession: boolean }) {
  const t = useText();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={trigger} type="button" className="secondary session-diagnostics" disabled={restoredFromSavedSession}
      title={restoredFromSavedSession ? t('Dieses Profil wurde mit der gespeicherten Sitzung verbunden.') : undefined}
      onClick={() => setOpen(true)}>{t('Bugreport senden')}</button>
    {open && <SessionReportDialog onClose={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}

function SessionReportDialog({ onClose }: { onClose: () => void }) {
  const t = useText();
  const dialog = useRef<HTMLDialogElement>(null);
  const pinInput = useRef<HTMLInputElement>(null);
  const reportField = useRef<HTMLTextAreaElement>(null);
  const sending = useRef(false);
  const [preview, setPreview] = useState<Preview>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<SendStatus>();
  const [copyMessage, setCopyMessage] = useState('');

  useEffect(() => {
    const element = dialog.current;
    let active = true;
    element?.showModal();
    async function load() {
      try {
        const result = await window.ccu.request({ action: 'sessionReport.preview' });
        if (!result.ok) throw new Error();
        if (active) setPreview(result.data as Preview);
      } catch { if (active) setLoadFailed(true); }
    }
    void load();
    return () => { active = false; element?.close(); };
  }, []);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!preview || sending.current || !/^\d{4}$/.test(pin)) return;
    sending.current = true;
    setBusy(true);
    setCopyMessage('');
    try {
      const result = await window.ccu.request({ action: 'sessionReport.send', id: preview.id, pin });
      setStatus(result.ok ? (result.data as { status: SendStatus }).status : 'failed');
    } catch { setStatus('failed'); }
    finally { setPin(''); sending.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (status === 'invalid-pin' && !busy) pinInput.current?.focus();
  }, [status, busy]);

  function copyReport() {
    const field = reportField.current;
    if (!field) return;
    field.focus();
    field.select();
    // The user's click authorizes copying the selected text. No clipboard-read permission is needed.
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { /* Selection stays available for Ctrl+C. */ }
    setCopyMessage(copied ? 'Bericht kopiert.' : 'Der Text ist markiert. Drücke Strg+C zum Kopieren.');
  }

  function close() {
    if (sending.current) return;
    dialog.current?.close();
    onClose();
  }
  const canTry = status === undefined || status === 'invalid-pin' || status === 'busy';
  return <dialog ref={dialog} className="session-report-dialog" aria-labelledby="session-report-title"
    onCancel={event => { event.preventDefault(); close(); }}>
    <form onSubmit={send}>
      <header className="session-report-title"><span aria-hidden="true"><svg viewBox="0 0 24 24">
        <path d="M5 2.8h10l4 4V21H5z M14.8 2.8v4.5h4.3 M7.5 14h2l1.4-4 2.2 7 1.6-4h1.8"/></svg></span>
        <h2 id="session-report-title">{t('Bugreport')}</h2></header>
      <p className="session-report-intro">{t('Hier siehst du den vollständigen Bericht. Er enthält nur technische Angaben zum Speichern und Wiederherstellen der Sitzung.')}</p>
      {preview ? <>
        <div className="session-report-label">{t('Betreff')} · {preview.subject}</div>
        <textarea ref={reportField} className="session-report-text" readOnly aria-label={t('Bugreport')}
          spellCheck={false} rows={10} value={preview.text} />
        <div className="session-report-fields"><div><span className="session-report-label">{t('Empfänger')}</span>
          <div className="session-report-recipient">{preview.recipient}</div></div>
          <label className="session-report-label" htmlFor="session-report-pin">{t('Support-PIN')}
            <input ref={pinInput} id="session-report-pin" type="password" inputMode="numeric" pattern="[0-9]{4}"
              autoComplete="off" maxLength={4} placeholder={t('4 Ziffern')} disabled={busy || !canTry}
              value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label></div>
        <p className="session-report-hint">{t('Beim Senden erhält FormSubmit diesen Text für eine E-Mail mit Bugreport.txt an ccubot@pm.me. FormSubmit speichert den Text 30 Tage.')}</p>
      </> : <p role="status">{t(loadFailed ? 'Die Vorschau konnte nicht geladen werden. Öffne den Bericht erneut.' : 'Bericht wird geladen …')}</p>}
      {status && <p role="status" className="session-report-feedback">{t(messages[status])}</p>}
      {copyMessage && <p role="status" className="session-report-feedback">{t(copyMessage)}</p>}
      <footer><button type="button" disabled={busy} onClick={close}>{t('Schließen')}</button>
        {status === 'unavailable' || status === 'failed' || status === 'throttled' || status === 'activation'
          ? <button type="button" onClick={copyReport}>{t('Bericht kopieren')}</button>
          : canTry && <button className="primary" type="submit" disabled={!preview || busy || pin.length !== 4}>
            {t(busy ? 'Wird gesendet …' : 'Bugreport senden')}</button>}
      </footer>
    </form></dialog>;
}

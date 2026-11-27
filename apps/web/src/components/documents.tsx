/**
 * Dokumente (Entscheidung Punkt 4): Vergleichsangebote am Nachunternehmer-Auftrag, Originale der Eingangsrechnungen.
 * PDF oder Bild bis 10 MB, gespeichert in der Datenbank; Originale freigegebener Rechnungen sind gesperrt (GoBD).
 */
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { FileTextIcon, LockIcon, PaperclipIcon, Trash2Icon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import type { DocumentMeta } from '@/lib/subcontracts';

const MAX = 10 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    r.readAsDataURL(file);
  });
}

const size = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export async function uploadDocument(ownerType: 'subcontract_order' | 'incoming_invoice' | 'travel_item', ownerId: string, file: File) {
  if (!TYPES.includes(file.type)) throw new Error('Nur PDF oder Bilder (PNG, JPEG, WebP).');
  if (file.size > MAX) throw new Error('Dateien bis 10 MB.');
  return api('/documents', { method: 'POST', body: { ownerType, ownerId, fileName: file.name, mimeType: file.type, data: await toBase64(file) } });
}

export function Documents({
  ownerType,
  ownerId,
  docs,
  canEdit,
  invalidate,
  label = 'Dokument anhängen',
  empty = 'Keine Dokumente.',
  capture = false,
}: {
  ownerType: 'subcontract_order' | 'incoming_invoice' | 'travel_item';
  ownerId: string;
  docs: DocumentMeta[];
  canEdit: boolean;
  invalidate: QueryKey[];
  label?: string;
  empty?: string;
  /** Smartphone: Kamera anbieten (6.4 Belege) */
  capture?: boolean;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => Promise.all(invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      {docs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border border-b border-border text-sm">
          {docs.map((d) => (
            <li key={d.id} className="group flex h-8 items-center gap-2 px-1 transition-colors duration-[var(--motion-fast)] hover:bg-accent/60">
              <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
              <a href={`/api/v1/documents/${d.id}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">{d.fileName}</a>
              <span className="num text-xs text-muted-foreground">{size(d.sizeBytes)}</span>
              <span className="num text-xs text-muted-foreground">{fmtDate(d.createdAt.slice(0, 10))}</span>
              {d.lockedAt ? (
                <span title="archiviert (GoBD), nicht löschbar"><LockIcon className="size-3.5 text-muted-foreground" aria-label="archiviert" /></span>
              ) : (
                canEdit && (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`${d.fileName} löschen`}
                    disabled={busy}
                    onClick={() => void run(() => api(`/documents/${d.id}`, { method: 'DELETE' }))}
                    className="opacity-0 transition-opacity duration-[var(--motion-fast)] focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    <Trash2Icon />
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <>
          <input
            ref={input}
            type="file"
            accept={TYPES.join(',')}
            capture={capture ? 'environment' : undefined}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(() => uploadDocument(ownerType, ownerId, file));
            }}
          />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}><PaperclipIcon /> {busy ? 'Lädt …' : label}</Button>
        </>
      )}
      <FormError error={error} />
    </div>
  );
}

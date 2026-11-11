'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileText, Loader2, PhoneCall, Play } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';

interface VoiceCall {
  id: string;
  agent_name: string | null;
  disposition: string | null;
  tags: string[];
  duration_seconds: number;
  recording_url: string | null;
  transcript_url: string | null;
  results: Record<string, string>;
  called_at: string;
}

const label = (value: string) => {
  const spaced = value.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

export function ContactCalls({ contactId }: { contactId: string }) {
  const t = useTranslations('Contacts.detailView.callsTab');
  const supabase = useMemo(() => createClient(), []);
  // Keyed by contact, so switching contacts shows the spinner without resetting state in the effect.
  const [loaded, setLoaded] = useState<{ contactId: string; calls: VoiceCall[]; failed: boolean } | null>(null);
  const calls = loaded?.contactId === contactId ? loaded.calls : null;
  const failed = loaded?.contactId === contactId && loaded.failed;

  useEffect(() => {
    let current = true;
    supabase
      .from('voice_calls')
      .select(
        'id, agent_name, disposition, tags, duration_seconds, recording_url, transcript_url, results, called_at',
      )
      .eq('contact_id', contactId)
      .order('called_at', { ascending: false })
      .then(({ data, error }) => {
        if (!current) return;
        setLoaded({ contactId, calls: (data ?? []) as VoiceCall[], failed: Boolean(error) });
      });
    return () => {
      current = false;
    };
  }, [contactId, supabase]);

  if (failed) return <p className="text-xs text-red-400">{t('loadFailed')}</p>;
  if (!calls) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="size-5 animate-spin text-primary" />
      </div>
    );
  }
  if (calls.length === 0) return <p className="text-xs text-muted-foreground">{t('noCalls')}</p>;

  return (
    <div className="space-y-2">
      {calls.map((call) => {
        const { summary, ...answers } = call.results;
        return (
        <div key={call.id} className="rounded-lg border border-border bg-muted/50 p-3">
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <PhoneCall className="size-3.5 text-primary" />
              {label(call.disposition ?? t('noOutcome'))}
            </p>
            <span className="shrink-0 text-xs text-muted-foreground">
              {duration(call.duration_seconds)}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {new Date(call.called_at).toLocaleString()}
            {call.agent_name ? ` · ${call.agent_name}` : ''}
          </p>

          {call.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {call.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                >
                  {label(tag)}
                </span>
              ))}
            </div>
          )}

          {summary && <p className="mt-2 text-xs text-foreground">{summary}</p>}

          {Object.keys(answers).length > 0 && (
            <dl className="mt-2 space-y-1 text-xs">
              {Object.entries(answers).map(([key, value]) => (
                <div key={key} className="flex gap-2">
                  <dt className="shrink-0 text-muted-foreground">{label(key)}:</dt>
                  <dd className="break-words text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {(call.recording_url || call.transcript_url) && (
            <div className="mt-2 flex gap-3 text-xs">
              {call.recording_url && (
                <a
                  href={call.recording_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-primary hover:underline"
                >
                  <Play className="size-3" />
                  {t('recording')}
                </a>
              )}
              {call.transcript_url && (
                <a
                  href={call.transcript_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 text-primary hover:underline"
                >
                  <FileText className="size-3" />
                  {t('transcript')}
                </a>
              )}
            </div>
          )}
        </div>
        );
      })}
    </div>
  );
}

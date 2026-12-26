import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Bot, Check, Loader2, Minus, Pencil, Plus, RotateCcw, Send, Settings2, Sparkles, Undo2, X } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { configDiff } from '@/lib/diff';
import { DiffList } from '@/components/changes-dialog';
import { useConfirm } from '@/components/confirm';
import { useStore } from '@/lib/store';
import { TAB_EVENT, TAB_KEY } from '@/views/general-view';
import type { Module, Page, Values } from '@/lib/shared';

type Change = { kind: 'add' | 'update' | 'remove'; what: 'page' | 'module' | 'settings'; name: string };
type Turn = {
  role: 'user' | 'assistant';
  text: string;
  changes?: Change[];
  error?: boolean;
  /** what this answer cost (USD, approximate) */
  cost?: number;
  /** pages, modules and general settings before the proposal was applied – for "Undo" */
  before?: string;
  /** the same right after applying – anything else since then was changed by hand or a later proposal */
  after?: string;
  /** saved since it was applied */
  kept?: boolean;
  /** what the assistant proposes (pages, modules, the general settings it may change) */
  proposal?: Proposal;
  /** the working copy the proposal was made for (JSON) – the diff is shown against it */
  base?: string;
  status?: 'pending' | 'applied' | 'discarded' | 'superseded';
};
type Proposal = { pages: Page[]; modules: Module[]; general: Values };

const EXAMPLES = [
  'A morning page with the weather, my calendar and the next departures from my stop',
  'An evening page with a large clock and tomorrow\'s weather',
  'Add the waste collection to every page, bottom right',
  'Make the calendar on the first page use the full height',
  'Make the mirror darker at night and the text a little larger',
  'Make a copy of my first page for the weekend, without the departures',
];

const ICONS = { add: Plus, update: Pencil, remove: Minus };

// Approximate API cost in US dollars ("< $0.01" for tiny amounts).
function money(usd: number, lang: string) {
  const f = (n: number) => new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
  return usd < 0.005 ? `< ${f(0.01)}` : f(usd);
}

/** AI assistant: describe pages in plain words, Claude sets them up as unsaved changes. */
export function AssistantButton() {
  const { t } = useStore();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setOpen(true)} title={t('AI assistant')}>
        <Bot />
        <span className="max-lg:sr-only">{t('Assistant')}</span>
      </Button>
      {open && <AssistantPanel onClose={() => setOpen(false)} />}
    </>
  );
}

function AssistantPanel({ onClose }: { onClose: () => void }) {
  const { cfg, touch, t, lang, setView, dirty } = useStore();
  const confirm = useConfirm();
  const [turns, setTurns] = useState<Turn[]>(() => saved.turns);
  const [steps, setSteps] = useState<Change[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef<string | null>(saved.sessionId);
  const listRef = useRef<HTMLDivElement>(null);
  const hasKey = !!cfg.general.assistantApiKey;
  const total = turns.reduce((sum, x) => sum + (x.cost || 0), 0);

  // the conversation survives closing the panel (not a reload)
  useEffect(() => {
    saved.turns = turns;
  }, [turns]);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, steps]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const snapshot = () => JSON.stringify({ pages: cfg.pages, modules: cfg.modules, general: cfg.general });
  // the working copy with a proposal on top
  const withProposal = (p: Proposal) => ({ ...cfg, pages: p.pages, modules: p.modules, general: { ...cfg.general, ...p.general } });
  const pending = [...turns].reverse().find((x) => x.status === 'pending');
  const restore = (json: string) => {
    const s = JSON.parse(json) as { pages: Page[]; modules: Module[]; general: Values };
    cfg.pages = s.pages;
    cfg.modules = s.modules;
    Object.assign(cfg.general, s.general);
    touch();
  };

  const send = async (message = text) => {
    const msg = message.trim();
    if (!msg || busy) return;
    setText('');
    setTurns((x) => [...x, { role: 'user', text: msg }]);
    setSteps([]);
    setBusy(true);
    // a proposal not applied yet: the assistant goes on from it (and its new proposal replaces it)
    const open = pending?.proposal;
    const base = open ? pending!.base! : snapshot();
    try {
      const res = await fetch('/api/admin/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: msg, sessionId: sessionRef.current, config: open ? withProposal(open) : cfg, lang }),
      });
      if (res.status === 401) {
        location.href = '/admin/';
        return;
      }
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      // NDJSON: progress lines, then "done" or "error"
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let final: any = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === 'step') setSteps((x) => [...x, ev.change]);
          else final = ev;
        }
      }
      if (!final) throw new Error('The connection was interrupted.');
      if (final.type === 'error') throw Object.assign(new Error(final.error), { cost: final.cost });
      sessionRef.current = saved.sessionId = final.sessionId;
      // nothing changes yet: the proposal is shown with its differences, the user applies it
      const proposal: Proposal | undefined = final.config ? { ...final.config, general: final.config.general || {} } : undefined;
      setTurns((x) => [
        ...x.map((y) => (proposal && y.status === 'pending' ? { ...y, status: 'superseded' as const } : y)),
        { role: 'assistant', text: final.reply || t('Done.'), changes: final.changes, cost: final.cost, ...(proposal ? { proposal, base, status: 'pending' as const } : {}) },
      ]);
    } catch (err) {
      setTurns((x) => [...x, { role: 'assistant', text: t(errorMessage(err)), error: true, cost: (err as { cost?: number }).cost }]);
    } finally {
      setSteps([]);
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!dirty) setTurns((all) => (all.some((y) => y.status === 'applied' && !y.kept) ? all.map((y) => (y.status === 'applied' ? { ...y, kept: true } : y)) : all));
  }, [dirty]);

  const setStatus = (turn: Turn, patch: Partial<Turn>) => setTurns((all) => all.map((y) => (y === turn ? { ...y, ...patch } : y)));
  const apply = async (turn: Turn) => {
    // changed by hand since the proposal was made: those edits would be replaced
    if (snapshot() !== turn.base && !(await confirm({ title: t('Apply the proposal?'), description: t('You changed something yourself since the assistant made this proposal. Applying it replaces pages, modules and the settings it touches with the proposal.'), action: t('Apply') }))) return;
    const before = snapshot();
    const p = turn.proposal!;
    cfg.pages = p.pages;
    cfg.modules = p.modules;
    Object.assign(cfg.general, p.general);
    touch();
    setStatus(turn, { status: 'applied', before, after: snapshot() });
    toast.success(t('Changes applied – check them and save.'));
  };

  const undo = async (turn: Turn) => {
    if (snapshot() !== turn.after && !(await confirm({ title: t('Undo the proposal?'), description: t('Pages, modules or settings were changed since the proposal was applied. Undoing goes back to the state before it – those later changes are lost as well.'), action: t('Undo'), destructive: true }))) return;
    restore(turn.before!);
    // proposals applied after it are gone, too
    setTurns((all) => all.map((y, i) => (y.status === 'applied' && i >= all.indexOf(turn) ? { ...y, status: 'discarded', before: undefined, after: undefined } : y)));
  };

  const openSettings = () => {
    try {
      localStorage.setItem(TAB_KEY, 'assistant');
    } catch {
      /* storage unavailable */
    }
    onClose();
    setView('general');
    window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: 'assistant' }));
  };

  const reset = () => {
    if (sessionRef.current) fetch(`/api/admin/assistant/${encodeURIComponent(sessionRef.current)}`, { method: 'DELETE' }).catch(() => {});
    sessionRef.current = saved.sessionId = null;
    setTurns([]);
  };

  // portal: the header's backdrop blur would otherwise be the frame of "fixed"
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-label={t('AI assistant')} className="flex h-full w-full max-w-md flex-col border-l bg-popover shadow-2xl">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <Bot className="size-5 text-primary" />
          <h2 className="flex-1 font-semibold">{t('AI assistant')}</h2>
          {total > 0 && <span className="text-xs text-muted-foreground" title={t('Cost of this conversation (approximate)')}>{money(total, lang)}</span>}
          {turns.length > 0 && (
            <Button variant="ghost" size="sm" onClick={reset} disabled={busy} title={t('New conversation')}>
              <RotateCcw />
              <span className="max-sm:sr-only">{t('New')}</span>
            </Button>
          )}
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} disabled={busy} title={t('Close')}>
            <X />
          </Button>
        </div>

        <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {!hasKey && (
            <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <p>{t('The assistant uses Claude by Anthropic with your own API key.')}</p>
              <Button size="sm" variant="outline" onClick={openSettings}>
                <Settings2 />
                {t('Enter the API key under General → AI assistant')}
              </Button>
            </div>
          )}
          {turns.length === 0 && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {t('Describe what the mirror should show – the assistant proposes pages, modules and settings, shows you exactly what would change, and you decide.')}
              </p>
              <div className="flex flex-col gap-1.5">
                {EXAMPLES.map((x) => (
                  <button key={x} type="button" disabled={busy || !hasKey} onClick={() => send(t(x))}
                    className="flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-accent/60 disabled:opacity-50">
                    <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                    {t(x)}
                  </button>
                ))}
              </div>
            </div>
          )}
          {turns.map((x, i) => (
            <div key={i} className={cn('flex', x.role === 'user' && 'justify-end')}>
              <div className={cn('max-w-[90%] rounded-xl px-3 py-2 text-sm',
                x.role === 'user' ? 'bg-primary text-primary-foreground' : x.error ? 'border border-destructive/40 bg-destructive/10' : 'bg-muted')}>
                <p className="whitespace-pre-wrap">{x.text}</p>
                {!!x.changes?.length && <ChangeList changes={x.changes} />}
                {!!x.cost && <p className="mt-1.5 text-[11px] text-muted-foreground">{t('Cost of this answer: about {amount}', { amount: money(x.cost, lang) })}</p>}
                {x.proposal && x.status === 'pending' && (
                  <ProposalView base={x.base!} next={withProposal(x.proposal)}>
                    <Button size="sm" onClick={() => apply(x)} disabled={busy}>
                      <Check />
                      {t('Apply')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setStatus(x, { status: 'discarded' })} disabled={busy}>
                      <X />
                      {t('Discard')}
                    </Button>
                  </ProposalView>
                )}
                {x.status === 'superseded' && <p className="mt-2 text-xs text-muted-foreground">{t('Replaced by the next proposal.')}</p>}
                {x.status === 'discarded' && <p className="mt-2 text-xs text-muted-foreground">{t('Discarded – nothing was changed.')}</p>}
                {x.status === 'applied' && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Check className="size-3.5 text-success" />{x.kept ? t('Applied') : t('Applied – not saved yet')}</span>
                    {x.before && (
                      <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={busy}
                        onClick={() => undo(x)}>
                        <Undo2 />
                        {t('Undo')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <div className="rounded-xl bg-muted px-3 py-2 text-sm">
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {t('The assistant is working …')}
              </p>
              {steps.length > 0 && <ChangeList changes={steps} />}
            </div>
          )}
        </div>

        <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={t('e.g. a page for the evening with …')}
            className="max-h-40 min-h-10"
            disabled={busy || !hasKey}
            aria-label={t('Message to the assistant')}
          />
          <Button type="submit" size="icon" disabled={busy || !hasKey || !text.trim()} title={t('Send')}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />}
          </Button>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/** What a proposal would change, field by field (old → new), with the buttons to decide. */
function ProposalView({ base, next, children }: { base: string; next: Values; children: ReactNode }) {
  const { t } = useStore();
  const entries = useMemo(() => configDiff(base, next, t), [base, next, t]);
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-foreground/10 pt-2">
      <p className="text-xs font-medium">{entries.length ? t('Proposed changes – nothing is changed until you apply them:') : t('This proposal changes nothing.')}</p>
      {entries.length > 0 && (
        <div className="max-h-72 overflow-y-auto rounded-lg bg-background/60 p-2">
          <DiffList entries={entries} compact />
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function ChangeList({ changes }: { changes: Change[] }) {
  const { t } = useStore();
  const label = (c: Change) =>
    t(`${{ add: 'Added', update: 'Changed', remove: 'Removed' }[c.kind]} ${c.what}: {name}`, { name: c.name });
  return (
    <ul className="mt-2 space-y-0.5 border-t border-foreground/10 pt-2 text-xs">
      {changes.map((c, i) => {
        const Icon = ICONS[c.kind] || Check;
        return (
          <li key={i} className="flex items-center gap-1.5">
            <Icon className={cn('size-3.5 shrink-0', c.kind === 'remove' ? 'text-destructive' : 'text-primary')} />
            <span className="truncate">{label(c)}</span>
          </li>
        );
      })}
    </ul>
  );
}

// conversation kept while the admin is open (the panel itself unmounts when closed)
const saved: { turns: Turn[]; sessionId: string | null } = { turns: [], sessionId: null };

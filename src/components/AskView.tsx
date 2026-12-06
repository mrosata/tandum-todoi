import { Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { appendDictation, MicButton } from './Mic';
import { callAi, compactTask, type Task } from '../lib/data';

interface Msg {
  role: 'user' | 'ai';
  text: string;
}

const SUGGESTIONS = [
  'What should I focus on today?',
  "What's overdue?",
  'Who is doing what this week?',
  'Which tasks could I knock out in 15 minutes?',
];

export function AskView({ tasks, onError }: { tasks: Task[]; onError: (m: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const base = useRef('');

  async function ask(question: string) {
    if (!question.trim()) return;
    setMsgs((m) => [...m, { role: 'user', text: question }]);
    setQ('');
    setBusy(true);
    try {
      // Open tasks plus the last 30 completed ones keeps the prompt small.
      const open = tasks.filter((t) => !t.done);
      const recentDone = tasks
        .filter((t) => t.done)
        .sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''))
        .slice(0, 30);
      const r = await callAi<{ answer?: string }>('ask', {
        question,
        tasks: [...open.slice(0, 200), ...recentDone].map(compactTask),
      });
      setMsgs((m) => [...m, { role: 'ai', text: r.answer ?? '(no answer)' }]);
    } catch (e) {
      onError(`AI failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ask">
      <p className="muted">Ask questions about your shared list. Each question is one small AI call.</p>
      <div className="msgs">
        {msgs.length === 0 && (
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => void ask(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.text}
          </div>
        ))}
        {busy && <div className="msg ai muted">Thinking…</div>}
      </div>
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about your tasks…" />
        <MicButton onStart={() => (base.current = q)} onText={(t) => setQ(appendDictation(base.current, t))} onError={onError} />
        <button className="ai" disabled={busy || !q.trim()}>
          <Sparkles size={14} /> Ask
        </button>
      </form>
    </section>
  );
}

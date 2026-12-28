import { useEffect, useRef, useState } from 'react';
import { quickParse } from '../lib/quickParse';
import { callAi, createTask, type Space } from '../lib/data';
import { listen, speechSupported, type Listening } from '../lib/speech';
import { friendlyDue } from '../lib/dates';
import { forEachItem } from '../lib/bulk';
import { extractTags, uniqueTags } from '../lib/tags';
import { DEFAULT_PRIORITY, type PriorityLevel } from '../lib/priority';
import { defaultDue, resolveDue } from '../lib/due';
import { CalendarClock, Mic, Plus, Sparkles, Square } from 'lucide-react';
import { PriorityIcon, PriorityMenu } from './Priority';
import { TagChip } from './Tags';

interface Parsed {
  title: string;
  due?: string;
  priority?: number;
  durationMin?: number;
  notes?: string;
  assignee?: string;
  tags?: string[];
  someday?: boolean;
  keep: boolean;
}

const notAdded = (n: number) => `${n === 1 ? 'A task' : `${n} tasks`} couldn't be added. Check your connection and try again.`;

export function Capture({ space, onError }: { space: Space; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  // Opened from "Add a task" on the app icon or a widget (/?add=1): start with the cursor in the box.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('add')) return;
    box.current?.focus();
    history.replaceState(null, '', location.pathname);
  }, []);
  const [listening, setListening] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [preview, setPreview] = useState<Parsed[] | null>(null);
  const [priority, setPriority] = useState<PriorityLevel>(DEFAULT_PRIORITY);
  const rec = useRef<Listening | null>(null);
  const multiline = text.includes('\n') || text.length > 80;
  const live = !multiline && text.trim() ? quickParse(text) : null;
  const liveDue = live ? resolveDue(live.due, live.someday) : undefined;

  async function addPlain() {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setText('');
    const fallback = priority;
    setPriority(DEFAULT_PRIORITY);
    const failed = await forEachItem(lines, async (line) => {
      const { someday, ...q } = quickParse(line);
      if (q.title) await createTask(space, { priority: fallback, ...q, due: resolveDue(q.due, someday) });
    });
    if (!failed.length) return;
    // Put back what didn't save, so nothing has to be typed again.
    setText((cur) => [...failed, cur].filter(Boolean).join('\n'));
    onError(notAdded(failed.length));
  }

  async function aiParse() {
    if (!text.trim()) return;
    setAiBusy(true);
    try {
      const r = await callAi<{ tasks?: Omit<Parsed, 'keep'>[] }>('parse', {
        text,
        members: (space.memberEmails ?? []).filter(Boolean),
      });
      const tasks = (r.tasks ?? [])
        .filter((t) => t?.title)
        .map((t) => {
          // Belt and braces: if the model left #hashtags in a title, move them to tags.
          const { text: title, tags } = extractTags(String(t.title));
          // Like quick add: a task with no date gets the default one, unless the text said there's no deadline.
          const due = t.due || (t.someday ? undefined : defaultDue());
          return { ...t, title: title || String(t.title), due, tags: uniqueTags([...(t.tags ?? []), ...tags]), keep: true };
        });
      if (!tasks.length) onError('The AI found no tasks in that text.');
      else setPreview(tasks);
    } catch (e) {
      onError(`AI capture failed: ${(e as Error).message}`);
    } finally {
      setAiBusy(false);
    }
  }

  async function acceptPreview() {
    if (!preview) return;
    const keep = preview.filter((p) => p.keep);
    setPreview(null);
    setText('');
    setPriority(DEFAULT_PRIORITY);
    const failed = await forEachItem(keep, (p) =>
      createTask(space, {
        title: p.title,
        due: p.due || undefined,
        priority: p.priority || priority,
        tags: p.tags?.length ? p.tags : undefined,
        durationMin: p.durationMin || undefined,
        notes: p.notes || undefined,
        assignee: p.assignee || undefined,
      }),
    );
    if (!failed.length) return;
    setPreview((cur) => [...failed, ...(cur ?? [])]);
    onError(notAdded(failed.length));
  }

  function toggleMic() {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const base = text ? text.trimEnd() + '\n' : '';
    rec.current = listen(
      (t) => setText(base + t),
      () => setListening(false),
      (m) => {
        onError(m);
        setListening(false);
      },
    );
    if (rec.current) setListening(true);
  }

  return (
    <div className="capture card">
      <div className="capture-row">
        <span className="capture-plus" aria-hidden>
          <Plus size={18} />
        </span>
        <textarea
          ref={box}
          rows={multiline ? 4 : 1}
          value={text}
          placeholder={listening ? 'Listening… just talk' : 'Add a task…'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !multiline) {
              e.preventDefault();
              void addPlain();
            }
          }}
        />
        <PriorityMenu value={live?.priority ?? priority} onChange={setPriority} />
        {speechSupported() && (
          <button
            className={`icon ${listening ? 'recording' : ''}`}
            title={listening ? 'Stop' : 'Dictate'}
            aria-label={listening ? 'Stop dictation' : 'Dictate'}
            onClick={toggleMic}
          >
            {listening ? <Square size={14} fill="currentColor" /> : <Mic size={17} />}
          </button>
        )}
      </div>
      {live && (
        <div className="meta capture-live">
          {liveDue ? (
            <span
              className="chip"
              title={live.due ? undefined : 'New tasks are due in a week unless you pick a date. Type "someday" for no date.'}
            >
              <CalendarClock size={12} />
              {friendlyDue(liveDue)}
              {!live.due && <span className="chip-note">default</span>}
            </span>
          ) : (
            <span className="chip">
              <CalendarClock size={12} />
              No due date
            </span>
          )}
          {live.durationMin && <span className="chip">{live.durationMin}m</span>}
          {live.tags?.map((t) => <TagChip key={t} tag={t} />)}
        </div>
      )}
      {text.trim() && (
        <div className="capture-actions">
          <button className="primary" onClick={() => void addPlain()}>
            Add {text.includes('\n') ? 'each line' : 'task'}
          </button>
          <button className="ai" disabled={aiBusy} onClick={() => void aiParse()}>
            <Sparkles size={14} /> {aiBusy ? 'Thinking…' : 'Turn into tasks'}
          </button>
        </div>
      )}
      {preview && (
        <div className="preview">
          <p className="muted">The AI suggests these tasks. Untick any you don't want.</p>
          {preview.map((p, i) => (
            <label key={i} className="preview-item">
              <input
                type="checkbox"
                className="check"
                checked={p.keep}
                onChange={() => setPreview(preview.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))}
              />
              <PriorityIcon level={p.priority || priority} />
              <span>{p.title}</span>
              <span className="meta">
                {p.due && <span className="chip">{friendlyDue(p.due)}</span>}
                {p.tags?.map((t) => <TagChip key={t} tag={t} />)}
                {p.durationMin && <span className="chip">{p.durationMin}m</span>}
                {p.assignee && <span className="chip">{p.assignee.split('@')[0]}</span>}
              </span>
            </label>
          ))}
          <div className="capture-actions">
            <button className="primary" onClick={() => void acceptPreview()}>
              Add {preview.filter((p) => p.keep).length}
            </button>
            <button onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

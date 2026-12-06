import { useRef, useState } from 'react';
import { quickParse } from '../lib/quickParse';
import { callAi, createTask, type Space } from '../lib/data';
import { listen, speechSupported, type Listening } from '../lib/speech';
import { friendlyDue } from '../lib/dates';
import { extractTags, uniqueTags } from '../lib/tags';
import { DEFAULT_PRIORITY, type PriorityLevel } from '../lib/priority';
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
  keep: boolean;
}

export function Capture({ space, onError }: { space: Space; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [preview, setPreview] = useState<Parsed[] | null>(null);
  const [priority, setPriority] = useState<PriorityLevel>(DEFAULT_PRIORITY);
  const rec = useRef<Listening | null>(null);
  const multiline = text.includes('\n') || text.length > 80;
  const live = !multiline && text.trim() ? quickParse(text) : null;

  async function addPlain() {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setText('');
    const fallback = priority;
    setPriority(DEFAULT_PRIORITY);
    try {
      for (const line of lines) {
        const q = quickParse(line);
        if (q.title) await createTask(space, { priority: fallback, ...q });
      }
    } catch (e) {
      onError((e as Error).message);
    }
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
          return { ...t, title: title || String(t.title), tags: uniqueTags([...(t.tags ?? []), ...tags]), keep: true };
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
    try {
      for (const p of keep) {
        await createTask(space, {
          title: p.title,
          due: p.due || undefined,
          priority: p.priority || priority,
          tags: p.tags?.length ? p.tags : undefined,
          durationMin: p.durationMin || undefined,
          notes: p.notes || undefined,
          assignee: p.assignee || undefined,
        });
      }
    } catch (e) {
      onError((e as Error).message);
    }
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
          rows={multiline ? 4 : 1}
          value={text}
          placeholder={listening ? 'Listening… just talk' : 'Add a task, e.g. "plumber tmrw #home"'}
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
      {live && (live.due || live.durationMin || live.tags?.length) && (
        <div className="meta capture-live">
          {live.due && (
            <span className="chip">
              <CalendarClock size={12} />
              {friendlyDue(live.due)}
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

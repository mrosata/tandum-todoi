import { useRef, useState } from 'react';
import { quickParse } from '../lib/quickParse';
import { callAi, createTask, type Space } from '../lib/data';
import { listen, speechSupported, type Listening } from '../lib/speech';
import { friendlyDue } from '../lib/dates';

interface Parsed {
  title: string;
  due?: string;
  priority?: number;
  durationMin?: number;
  notes?: string;
  assignee?: string;
  keep: boolean;
}

export function Capture({ space, onError }: { space: Space; onError: (m: string) => void }) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [preview, setPreview] = useState<Parsed[] | null>(null);
  const rec = useRef<Listening | null>(null);
  const multiline = text.includes('\n') || text.length > 80;

  async function addPlain() {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return;
    setText('');
    try {
      for (const line of lines) {
        const q = quickParse(line);
        if (q.title) await createTask(space, q);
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
      const tasks = (r.tasks ?? []).filter((t) => t?.title).map((t) => ({ ...t, keep: true }));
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
    try {
      for (const p of keep) {
        await createTask(space, {
          title: p.title,
          due: p.due || undefined,
          priority: p.priority || undefined,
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
        <textarea
          rows={multiline ? 4 : 1}
          value={text}
          placeholder={listening ? 'Listening… just talk' : 'Add a task… (try "plumber tmrw p1 30m")'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !multiline) {
              e.preventDefault();
              void addPlain();
            }
          }}
        />
        {speechSupported() && (
          <button
            className={`icon ${listening ? 'recording' : ''}`}
            title={listening ? 'Stop' : 'Dictate'}
            onClick={toggleMic}
          >
            {listening ? '■' : '🎙'}
          </button>
        )}
      </div>
      {text.trim() && (
        <div className="capture-actions">
          <button onClick={() => void addPlain()}>
            Add {text.includes('\n') ? 'each line' : 'task'}
          </button>
          <button className="ai" disabled={aiBusy} onClick={() => void aiParse()}>
            {aiBusy ? 'Thinking…' : '✨ Turn into tasks'}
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
                checked={p.keep}
                onChange={() => setPreview(preview.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))}
              />
              <span>{p.title}</span>
              <span className="meta">
                {p.due && <span className="chip">{friendlyDue(p.due)}</span>}
                {p.priority && p.priority < 4 && <span className={`chip p${p.priority}`}>P{p.priority}</span>}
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

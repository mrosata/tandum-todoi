import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { createTask, deleteTask, updateTask, type Space, type Task } from '../lib/data';

/**
 * Checklist of little to-dos inside a task. Subtasks never appear in the main list;
 * the parent row only shows a "2/5" count.
 */
export function Subtasks({
  parent,
  subtasks,
  space,
  email,
  onDone,
  onError,
}: {
  parent: Task;
  subtasks: Task[];
  space: Space;
  /** The signed-in person's email, recorded on anything they delete. */
  email: string;
  /** Finished adding: Enter was pressed with nothing typed. */
  onDone: () => void;
  onError: (m: string) => void;
}) {
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // Each new subtask pushes the box down, so keep it in view while adding several.
  useEffect(() => {
    if (document.activeElement === input.current) input.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [subtasks.length]);
  const done = subtasks.filter((s) => s.done).length;
  const fail = (e: unknown) => onError((e as Error).message);

  async function add() {
    const title = draft.trim();
    if (!title) return;
    setDraft('');
    await createTask(space, {
      title,
      parentId: parent.id,
      priority: parent.priority,
      assignee: parent.assignee,
    }).catch((e) => {
      setDraft((cur) => cur || title);
      fail(e);
    });
  }

  return (
    <div className="subtask-box">
      <div className="section-label">
        Subtasks{subtasks.length > 0 && ` · ${done}/${subtasks.length}`}
        {subtasks.length > 0 && (
          <span className="progress" aria-hidden>
            <span style={{ width: `${(done / subtasks.length) * 100}%` }} />
          </span>
        )}
      </div>
      <ul className="subtask-list">
        {subtasks.map((s) => (
          <li key={s.id} className={s.done ? 'done' : ''}>
            <input
              type="checkbox"
              className="check small"
              checked={!!s.done}
              aria-label={s.done ? 'Mark not done' : 'Mark done'}
              onChange={() =>
                void updateTask(s.id, { done: !s.done, doneAt: s.done ? null : new Date().toISOString() }).catch(fail)
              }
            />
            <input
              className="subtask-title"
              defaultValue={s.title}
              aria-label="Subtask"
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              onBlur={(e) => {
                const v = e.currentTarget.value.trim();
                if (!v) e.currentTarget.value = s.title;
                else if (v !== s.title) void updateTask(s.id, { title: v }).catch(fail);
              }}
            />
            {s.durationMin ? <span className="chip">{s.durationMin}m</span> : null}
            <button className="subtask-del" aria-label={`Delete ${s.title}`} onClick={() => void deleteTask(s.id, email).catch(fail)}>
              <X size={14} />
            </button>
          </li>
        ))}
        <li className="subtask-new">
          <Plus size={15} className="subtask-plus" />
          <input
            ref={input}
            value={draft}
            // Phones otherwise show a "Next" key here, which moves to the notes without sending an Enter.
            enterKeyHint="enter"
            placeholder="Add a subtask"
            aria-label="New subtask"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (draft.trim()) void add(); // the cursor stays here, ready for the next one
              else onDone();
            }}
            onBlur={() => void add()}
          />
        </li>
      </ul>
    </div>
  );
}

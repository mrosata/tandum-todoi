import { useState } from 'react';
import { callAi, createTask, deleteTask, updateTask, type Space, type Task } from '../lib/data';
import { friendlyDue, timeLabel, daysUntil } from '../lib/dates';

interface Props {
  task: Task;
  subtasks: Task[];
  space: Space;
  showAiReason: boolean;
  onError: (m: string) => void;
}

export function TaskItem({ task, subtasks, space, showAiReason, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<{ title: string; durationMin?: number; keep: boolean }[] | null>(null);
  const members = (space.memberEmails ?? []).filter((m): m is string => !!m);
  const overdue = task.due && !task.done && daysUntil(task.due) < 0;
  const doneSubs = subtasks.filter((s) => s.done).length;

  const save = (patch: Parameters<typeof updateTask>[1]) => updateTask(task.id, patch).catch((e) => onError(e.message));

  async function breakdown() {
    setBusy(true);
    try {
      const r = await callAi<{ subtasks?: { title: string; durationMin?: number }[] }>('breakdown', {
        task: task.title,
        notes: task.notes ?? '',
      });
      setSuggested((r.subtasks ?? []).filter((s) => s?.title).map((s) => ({ ...s, keep: true })));
    } catch (e) {
      onError(`AI breakdown failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function acceptSubtasks() {
    if (!suggested) return;
    const keep = suggested.filter((s) => s.keep);
    setSuggested(null);
    try {
      for (const s of keep) {
        await createTask(space, {
          title: s.title,
          parentId: task.id,
          durationMin: s.durationMin,
          assignee: task.assignee,
          due: task.due,
          priority: task.priority,
        });
      }
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return (
    <li className={`task ${task.done ? 'done' : ''}`}>
      <div className="task-row">
        <input
          type="checkbox"
          checked={!!task.done}
          onChange={() => void save({ done: !task.done, doneAt: task.done ? null : new Date().toISOString() })}
        />
        <button className="task-title" onClick={() => setOpen(!open)}>
          <span>{task.title}</span>
          <span className="meta">
            {task.priority && task.priority < 4 && <span className={`chip p${task.priority}`}>P{task.priority}</span>}
            {task.due && <span className={`chip ${overdue ? 'overdue' : ''}`}>{friendlyDue(task.due)}</span>}
            {task.scheduledStart && (
              <span className="chip sched">
                📅 {new Date(task.scheduledStart).toLocaleDateString(undefined, { weekday: 'short' })}{' '}
                {timeLabel(task.scheduledStart)}
              </span>
            )}
            {task.durationMin && <span className="chip">{task.durationMin}m</span>}
            {task.assignee && <span className="chip who">{task.assignee.split('@')[0]}</span>}
            {subtasks.length > 0 && <span className="chip">{doneSubs}/{subtasks.length}</span>}
          </span>
          {showAiReason && task.aiReason && !task.done && <span className="ai-reason">✨ {task.aiReason}</span>}
        </button>
      </div>

      {open && (
        <div className="task-edit">
          <input
            defaultValue={task.title}
            onBlur={(e) => e.target.value.trim() && e.target.value !== task.title && void save({ title: e.target.value.trim() })}
          />
          <textarea
            rows={2}
            placeholder="Notes"
            defaultValue={task.notes ?? ''}
            onBlur={(e) => e.target.value !== (task.notes ?? '') && void save({ notes: e.target.value })}
          />
          <div className="fields">
            <label>
              Due
              <input type="date" value={task.due ?? ''} onChange={(e) => void save({ due: e.target.value || null })} />
            </label>
            <label>
              Priority
              <select value={task.priority ?? 4} onChange={(e) => void save({ priority: Number(e.target.value) })}>
                <option value={1}>P1 urgent</option>
                <option value={2}>P2 high</option>
                <option value={3}>P3 medium</option>
                <option value={4}>None</option>
              </select>
            </label>
            <label>
              Minutes
              <input
                type="number"
                min={5}
                step={5}
                defaultValue={task.durationMin ?? ''}
                onBlur={(e) => void save({ durationMin: e.target.value ? Number(e.target.value) : null })}
              />
            </label>
            <label>
              Who
              <select value={task.assignee ?? ''} onChange={(e) => void save({ assignee: e.target.value || null })}>
                <option value="">Anyone</option>
                {members.map((m) => (
                  <option key={m} value={m}>
                    {m.split('@')[0]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="task-actions">
            {!task.parentId && (
              <button className="ai" disabled={busy} onClick={() => void breakdown()}>
                {busy ? 'Thinking…' : '✨ Break down'}
              </button>
            )}
            <button
              className="danger"
              onClick={() => {
                if (confirm(`Delete "${task.title}"${subtasks.length ? ' and its subtasks' : ''}?`)) {
                  void Promise.all([...subtasks.map((s) => deleteTask(s.id)), deleteTask(task.id)]).catch((e) =>
                    onError(e.message),
                  );
                }
              }}
            >
              Delete
            </button>
          </div>
          {suggested && (
            <div className="preview">
              <p className="muted">Suggested steps:</p>
              {suggested.map((s, i) => (
                <label key={i} className="preview-item">
                  <input
                    type="checkbox"
                    checked={s.keep}
                    onChange={() => setSuggested(suggested.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))}
                  />
                  <span>{s.title}</span>
                  {s.durationMin && <span className="chip">{s.durationMin}m</span>}
                </label>
              ))}
              <div className="task-actions">
                <button className="primary" onClick={() => void acceptSubtasks()}>
                  Add {suggested.filter((s) => s.keep).length} subtasks
                </button>
                <button onClick={() => setSuggested(null)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {subtasks.length > 0 && (
        <ul className="subtasks">
          {subtasks.map((s) => (
            <TaskItem key={s.id} task={s} subtasks={[]} space={space} showAiReason={false} onError={onError} />
          ))}
        </ul>
      )}
    </li>
  );
}

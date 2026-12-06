import { lazy, Suspense, useState } from 'react';
import { CalendarClock, ChevronRight, Clock, ListTree, Sparkles, Trash2, User } from 'lucide-react';
import { callAi, createTask, deleteTask, updateTask, type Space, type Task } from '../lib/data';
import { friendlyDue, timeLabel, daysUntil } from '../lib/dates';
import { extractTags, findTags, sameTags, uniqueTags } from '../lib/tags';
import { htmlToText } from '../lib/richtext';
import { PriorityMenu, PriorityPicker } from './Priority';
import { TagChip, TagEditor } from './Tags';

// The rich-text editor is loaded on demand, the first time a task is opened.
const NotesEditor = lazy(() => import('./NotesEditor'));

interface Props {
  task: Task;
  subtasks: Task[];
  space: Space;
  showAiReason: boolean;
  allTags: string[];
  activeTag: string | null;
  onTagClick: (tag: string) => void;
  onError: (m: string) => void;
}

export function TaskItem({ task, subtasks, space, showAiReason, allTags, activeTag, onTagClick, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<{ title: string; durationMin?: number; keep: boolean }[] | null>(null);
  const members = (space.memberEmails ?? []).filter((m): m is string => !!m);
  const overdue = task.due && !task.done && daysUntil(task.due) < 0;
  const doneSubs = subtasks.filter((s) => s.done).length;
  const tags = uniqueTags(task.tags ?? []);
  const notesPreview = !open && task.notes ? htmlToText(task.notes).split('\n')[0] : '';

  const save = (patch: Parameters<typeof updateTask>[1]) => updateTask(task.id, patch).catch((e) => onError(e.message));

  function saveTitle(raw: string) {
    const { text, tags: found } = extractTags(raw);
    const nextTags = uniqueTags([...tags, ...found]);
    const patch: Parameters<typeof updateTask>[1] = {};
    if (text && text !== task.title) patch.title = text;
    if (!sameTags(task.tags, nextTags)) patch.tags = nextTags;
    if (Object.keys(patch).length) void save(patch);
    return text || task.title;
  }

  function saveNotes(html: string) {
    // Hashtags newly typed in the notes are added as tags (removing a tag chip later sticks).
    const before = findTags(htmlToText(task.notes));
    const added = findTags(htmlToText(html)).filter((t) => !before.includes(t));
    const nextTags = uniqueTags([...tags, ...added]);
    void save(sameTags(task.tags, nextTags) ? { notes: html || null } : { notes: html || null, tags: nextTags });
  }

  async function breakdown() {
    setBusy(true);
    try {
      const r = await callAi<{ subtasks?: { title: string; durationMin?: number }[] }>('breakdown', {
        task: task.title,
        notes: htmlToText(task.notes).slice(0, 1000),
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
          tags,
        });
      }
    } catch (e) {
      onError((e as Error).message);
    }
  }

  return (
    <li className={`task ${task.done ? 'done' : ''} ${open ? 'open' : ''}`}>
      <div className="task-row">
        <input
          type="checkbox"
          className="check"
          aria-label={task.done ? 'Mark not done' : 'Mark done'}
          checked={!!task.done}
          onChange={() => void save({ done: !task.done, doneAt: task.done ? null : new Date().toISOString() })}
        />
        <PriorityMenu value={task.priority} onChange={(p) => void save({ priority: p })} />
        <div
          className="task-main"
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              setOpen(!open);
            }
          }}
        >
          <span className="task-title">{task.title}</span>
          {notesPreview && <span className="task-notes-preview">{notesPreview}</span>}
          <span className="meta">
            {task.due && (
              <span className={`chip ${overdue ? 'overdue' : ''}`}>
                <CalendarClock size={12} />
                {friendlyDue(task.due)}
              </span>
            )}
            {task.scheduledStart && (
              <span className="chip sched">
                <Clock size={12} />
                {new Date(task.scheduledStart).toLocaleDateString(undefined, { weekday: 'short' })}{' '}
                {timeLabel(task.scheduledStart)}
              </span>
            )}
            {task.durationMin && <span className="chip">{task.durationMin}m</span>}
            {task.assignee && (
              <span className="chip who">
                <User size={12} />
                {task.assignee.split('@')[0]}
              </span>
            )}
            {subtasks.length > 0 && (
              <span className="chip">
                <ListTree size={12} />
                {doneSubs}/{subtasks.length}
              </span>
            )}
            {tags.map((t) => (
              <TagChip key={t} tag={t} active={activeTag === t} onClick={() => onTagClick(t)} />
            ))}
          </span>
          {showAiReason && task.aiReason && !task.done && (
            <span className="ai-reason">
              <Sparkles size={12} /> {task.aiReason}
            </span>
          )}
        </div>
        <ChevronRight size={16} className="task-chevron" aria-hidden />
      </div>

      {open && (
        <div className="task-edit">
          <input
            className="title-input"
            defaultValue={task.title}
            aria-label="Title"
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => {
              e.currentTarget.value = saveTitle(e.currentTarget.value);
            }}
          />
          <PriorityPicker value={task.priority} onChange={(p) => void save({ priority: p })} />
          <TagEditor tags={tags} suggestions={allTags} onChange={(next) => void save({ tags: next })} />
          <Suspense fallback={<div className="notes notes-loading" />}>
            <NotesEditor value={task.notes} onSave={saveNotes} />
          </Suspense>
          <div className="fields">
            <label>
              Due
              <input type="date" value={task.due ?? ''} onChange={(e) => void save({ due: e.target.value || null })} />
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
                <Sparkles size={14} /> {busy ? 'Thinking…' : 'Break down'}
              </button>
            )}
            <button
              className="danger ghost"
              onClick={() => {
                if (confirm(`Delete "${task.title}"${subtasks.length ? ' and its subtasks' : ''}?`)) {
                  void Promise.all([...subtasks.map((s) => deleteTask(s.id)), deleteTask(task.id)]).catch((e) =>
                    onError(e.message),
                  );
                }
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>
          {suggested && (
            <div className="preview">
              <p className="muted">Suggested steps:</p>
              {suggested.map((s, i) => (
                <label key={i} className="preview-item">
                  <input
                    type="checkbox"
                    className="check"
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
            <TaskItem
              key={s.id}
              task={s}
              subtasks={[]}
              space={space}
              showAiReason={false}
              allTags={allTags}
              activeTag={activeTag}
              onTagClick={onTagClick}
              onError={onError}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

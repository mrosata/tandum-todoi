import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronRight, Clock, Hourglass, ListTree, MessageSquare, Sparkles, Trash2, User } from 'lucide-react';
import { callAi, createTask, deleteTask, updateTask, type Comment, type Me, type Space, type Task } from '../lib/data';
import { forEachItem } from '../lib/bulk';
import { markTaskSeen } from '../lib/seen';
import { Subtasks } from './Subtasks';
import { CommentThread } from './Comments';
import { friendlyDue, timeLabel, daysUntil } from '../lib/dates';
import { ageLabel, lingeringDays } from '../lib/due';
import { extractTags, findTags, sameTags, uniqueTags } from '../lib/tags';
import { htmlToText } from '../lib/richtext';
import { useLongPress } from '../lib/longPress';
import { PriorityIcon, PriorityMenu, PriorityPicker } from './Priority';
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
  me: Me;
  comments: Comment[];
  unreadIds: Set<string>;
  /** Whether it's selected for a bulk change, or null when not selecting. */
  selected: boolean | null;
  onPick: (id: string, range?: boolean) => void;
  focused: boolean;
  onFocusHandled: () => void;
  onError: (m: string) => void;
}

export function TaskItem(props: Props) {
  const { task, subtasks, space, showAiReason, allTags, activeTag, onTagClick, me, comments, unreadIds, selected, onPick, focused, onFocusHandled, onError } = props;
  const [expanded, setOpen] = useState(false);
  const selecting = selected != null;
  const open = expanded && !selecting;
  const press = useLongPress(() => !selecting && onPick(task.id));
  const focusNotes = useRef<(() => void) | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const unread = comments.filter((c) => unreadIds.has(c.id)).length;

  // Opened from the Feed: expand and scroll into view.
  useEffect(() => {
    if (!focused) return;
    setOpen(true);
    onFocusHandled();
    requestAnimationFrame(() => rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [focused, onFocusHandled]);

  // Reading a task marks its comments read, including ones that arrive while it's open.
  useEffect(() => {
    if (open) markTaskSeen(task.id);
  }, [open, task.id, comments.length]);
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<{ title: string; durationMin?: number; keep: boolean }[] | null>(null);
  const members = (space.memberEmails ?? []).filter((m): m is string => !!m);
  const overdue = task.due && !task.done && daysUntil(task.due) < 0;
  const lingering = lingeringDays(task);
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
    const failed = await forEachItem(keep, (s) =>
      createTask(space, {
        title: s.title,
        parentId: task.id,
        durationMin: s.durationMin,
        assignee: task.assignee,
        due: task.due,
        priority: task.priority,
        tags,
      }),
    );
    if (!failed.length) return;
    setSuggested(failed);
    onError("Some subtasks couldn't be added. Check your connection and try again.");
  }

  return (
    <li ref={rowRef} className={`task ${task.done ? 'done' : ''} ${open ? 'open' : ''} ${selected ? 'selected' : ''}`}>
      <div
        className={`task-row ${selecting ? 'selecting' : ''}`}
        {...press}
        onClick={(e) => {
          if (selecting) onPick(task.id, e.shiftKey);
        }}
      >
        {selecting ? (
          <input
            type="checkbox"
            className="check pick"
            aria-label={`Select ${task.title}`}
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onPick(task.id, (e.nativeEvent as MouseEvent).shiftKey)}
          />
        ) : (
          <input
            type="checkbox"
            className="check"
            aria-label={task.done ? 'Mark not done' : 'Mark done'}
            checked={!!task.done}
            onChange={() => void save({ done: !task.done, doneAt: task.done ? null : new Date().toISOString() })}
          />
        )}
        {selecting ? (
          <span className="prio-static">
            <PriorityIcon level={task.priority} />
          </span>
        ) : (
          <PriorityMenu value={task.priority} onChange={(p) => void save({ priority: p })} />
        )}
        <div
          className="task-main"
          role={selecting ? undefined : 'button'}
          tabIndex={selecting ? undefined : 0}
          aria-expanded={selecting ? undefined : open}
          onClick={(e) => {
            if (selecting) return; // the row handles it
            if (e.ctrlKey || e.metaKey) onPick(task.id);
            else setOpen(!open);
          }}
          onKeyDown={(e) => {
            if (!selecting && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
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
            {lingering != null && (
              <span className="chip lingering" title={`No due date, waiting ${lingering} days`}>
                <Hourglass size={12} />
                {ageLabel(lingering)}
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
            {comments.length > 0 && (
              <span className={`chip comments ${unread ? 'unread' : ''}`} title={unread ? `${unread} new` : undefined}>
                <MessageSquare size={12} />
                {comments.length}
                {unread > 0 && <span className="dot" aria-label={`${unread} new`} />}
              </span>
            )}
            {tags.map((t) => (
              <TagChip key={t} tag={t} active={activeTag === t} onClick={selecting ? undefined : () => onTagClick(t)} />
            ))}
          </span>
          {showAiReason && task.aiReason && !task.done && (
            <span className="ai-reason">
              <Sparkles size={12} /> {task.aiReason}
            </span>
          )}
        </div>
        {!selecting && <ChevronRight size={16} className="task-chevron" aria-hidden />}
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
          <Subtasks parent={task} subtasks={subtasks} space={space} email={me.email} onDone={() => focusNotes.current?.()} onError={onError} />
          <Suspense fallback={<div className="notes notes-loading" />}>
            <NotesEditor value={task.notes} onSave={saveNotes} onError={onError} focusRef={focusNotes} />
          </Suspense>
          <div className="fields">
            <label>
              Due
              <span className="due-input">
                <input type="date" value={task.due ?? ''} onChange={(e) => void save({ due: e.target.value || null })} />
                {task.due && (
                  <button type="button" className="ghost due-clear" title="Remove the due date" onClick={() => void save({ due: null })}>
                    No date
                  </button>
                )}
              </span>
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
          {lingering != null && (
            <p className="linger-hint">
              <Hourglass size={13} /> This has waited {lingering} days with no due date. Give it a date, or finish or delete it.
            </p>
          )}
          <div className="task-actions">
            <button className="ai" disabled={busy} onClick={() => void breakdown()}>
              <Sparkles size={14} /> {busy ? 'Thinking…' : 'Break into subtasks'}
            </button>
            <button
              className="danger ghost"
              onClick={() => {
                if (confirm(`Delete "${task.title}"${subtasks.length ? ' and its subtasks' : ''}?`)) {
                  // Its subtasks and comments go to the trash with it.
                  void deleteTask(task.id, me.email).catch((e) => onError(e.message));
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
          <CommentThread space={space} taskId={task.id} comments={comments} unreadIds={unreadIds} me={me} onError={onError} />
        </div>
      )}
    </li>
  );
}

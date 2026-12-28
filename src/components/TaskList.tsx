import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callAi, compactTask, updateTask, type Comment, type Me, type Space, type Task } from '../lib/data';
import { isUnread, useSeen } from '../lib/seen';
import { localScore } from '../lib/priority';
import { daysUntil, isoDate } from '../lib/dates';
import type { Settings, TaskView } from '../lib/settings';
import { TaskItem } from './TaskItem';
import { BulkBar } from './BulkBar';
import { TagChip } from './Tags';
import { ListChecks, Sparkles } from 'lucide-react';
import { uniqueTags } from '../lib/tags';

interface Props {
  tasks: Task[];
  comments: Comment[];
  space: Space;
  me: Me;
  defaultView: Settings['defaultView'];
  focusId: string | null;
  onFocusHandled: () => void;
  onError: (m: string) => void;
}

const NO_COMMENTS: Comment[] = [];

export function TaskList({ tasks, comments, space, me, defaultView, focusId, onFocusHandled, onError }: Props) {
  const [filter, setFilter] = useState<TaskView>(defaultView);
  const [order, setOrder] = useState<'smart' | 'ai'>('smart');
  const [aiBusy, setAiBusy] = useState(false);
  const [tag, setTag] = useState<string | null>(null);

  // Selected task ids while selecting several to change at once, or null when not selecting.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const lastPicked = useRef<string | null>(null);
  const stopSelecting = useCallback(() => setSelected(null), []);
  useEffect(() => setSelected(null), [space.id]);
  // Changing the view starts the selection over, so a bulk change never touches tasks you can't see.
  const clearSelection = () => setSelected((cur) => cur && new Set());

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) if (!t.done) for (const g of uniqueTags(t.tags ?? [])) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
  }, [tasks]);
  const toggleTag = (g: string) => {
    setTag((cur) => (cur === g ? null : g));
    clearSelection();
  };

  const seen = useSeen();
  const { commentsByTask, unreadIds } = useMemo(() => {
    const commentsByTask = new Map<string, Comment[]>();
    const unreadIds = new Set<string>();
    for (const c of comments) {
      commentsByTask.set(c.taskId, [...(commentsByTask.get(c.taskId) ?? []), c]);
      if (isUnread(c, seen, me.email)) unreadIds.add(c.id);
    }
    return { commentsByTask, unreadIds };
  }, [comments, seen, me.email]);

  // Opening a task from the Feed: make sure it's in the current view.
  useEffect(() => {
    const t = focusId ? tasks.find((x) => x.id === focusId) : undefined;
    if (!t) return;
    setTag(null);
    setSelected(null);
    setFilter(t.done ? 'done' : 'all');
  }, [focusId, tasks]);

  const { top, subsByParent } = useMemo(() => {
    const subsByParent = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.parentId) subsByParent.set(t.parentId, [...(subsByParent.get(t.parentId) ?? []), t]);
    }
    for (const list of subsByParent.values()) list.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    const today = isoDate(new Date());
    const top = tasks
      .filter((t) => !t.parentId)
      .filter((t) => selected?.has(t.id) || !tag || uniqueTags(t.tags ?? []).includes(tag) || (subsByParent.get(t.id) ?? []).some((s) => s.tags?.includes(tag)))
      .filter((t) => {
        // Selected tasks stay put after a change that would move them out of this view.
        if (selected?.has(t.id)) return true;
        if (filter === 'done') return !!t.done;
        if (t.done) return false;
        if (filter === 'mine') return !t.assignee || t.assignee === me.email;
        if (filter === 'today') {
          const dueSoon = t.due && daysUntil(t.due) <= 0;
          const schedToday = t.scheduledStart && isoDate(new Date(t.scheduledStart)) === today;
          return dueSoon || schedToday || t.priority === 1;
        }
        return true;
      })
      .sort((a, b) => {
        if (filter === 'done') return (b.doneAt ?? '').localeCompare(a.doneAt ?? '');
        if (order === 'ai' && (a.aiScore != null || b.aiScore != null)) return (b.aiScore ?? -1) - (a.aiScore ?? -1);
        return localScore(b) - localScore(a);
      });
    return { top, subsByParent };
  }, [tasks, filter, order, me.email, tag, selected]);

  const picked = selected ? top.filter((t) => selected.has(t.id)) : [];
  const allPicked = top.length > 0 && picked.length === top.length;

  /** Select or unselect a task (starting a selection if needed). With `range`, select everything from the last one to it. */
  function pick(id: string, range = false) {
    const next = new Set(selected);
    const from = range ? top.findIndex((t) => t.id === lastPicked.current) : -1;
    const to = top.findIndex((t) => t.id === id);
    if (from >= 0) for (const t of top.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(t.id);
    else if (!next.delete(id)) next.add(id);
    lastPicked.current = id;
    setSelected(next);
  }

  async function aiPrioritize() {
    const open = tasks.filter((t) => !t.done && !t.parentId);
    if (!open.length) return;
    setAiBusy(true);
    try {
      const r = await callAi<{ ranking?: { id: string; score: number; reason?: string }[] }>('prioritize', {
        tasks: open.slice(0, 120).map(compactTask),
      });
      const ids = new Set(open.map((t) => t.id));
      await Promise.all(
        (r.ranking ?? [])
          .filter((x) => ids.has(x.id))
          .map((x) => updateTask(x.id, { aiScore: Number(x.score) || 0, aiReason: x.reason?.slice(0, 140) ?? null })),
      );
      setOrder('ai');
    } catch (e) {
      onError(`AI prioritize failed: ${(e as Error).message}`);
    } finally {
      setAiBusy(false);
    }
  }

  const counts = {
    today: tasks.filter((t) => !t.parentId && !t.done && ((t.due && daysUntil(t.due) <= 0) || t.priority === 1)).length,
  };

  return (
    <section>
      <div className="toolbar">
        <div className="segmented">
          {(['today', 'mine', 'all', 'done'] as TaskView[]).map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => {
                setFilter(f);
                clearSelection();
              }}>
              {f === 'today' ? `Today${counts.today ? ` ${counts.today}` : ''}` : f === 'mine' ? 'Mine' : f === 'all' ? 'All' : 'Done'}
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <button
            className={`select-btn ${selected ? 'on' : ''}`}
            aria-pressed={!!selected}
            title="Select several tasks to change at once"
            onClick={() => setSelected(selected ? null : new Set())}
          >
            <ListChecks size={15} /> Select
          </button>
          {filter !== 'done' && (
            <>
              <select value={order} onChange={(e) => setOrder(e.target.value as 'smart' | 'ai')} title="Sort order">
                <option value="smart">Sort: urgency</option>
                <option value="ai">Sort: AI rank</option>
              </select>
              <button className="ai" disabled={aiBusy} onClick={() => void aiPrioritize()}>
                <Sparkles size={14} /> {aiBusy ? 'Ranking…' : 'Prioritize'}
              </button>
            </>
          )}
        </div>
      </div>
      {allTags.length > 0 && (
        <div className="tag-bar" aria-label="Filter by tag">
          {allTags.map((g) => (
            <TagChip key={g} tag={g} active={tag === g} onClick={() => toggleTag(g)} />
          ))}
          {tag && (
            <button className="link small" onClick={() => tag && toggleTag(tag)}>
              Clear
            </button>
          )}
        </div>
      )}
      {top.length === 0 ? (
        <p className="empty">
          {tag ? `Nothing tagged #${tag} in this view.` : filter === 'today' ? 'Nothing due today. Enjoy it.' : 'No tasks here.'}
        </p>
      ) : (
        <ul className="tasks">
          {top.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              subtasks={subsByParent.get(t.id) ?? []}
              space={space}
              showAiReason={order === 'ai'}
              allTags={allTags}
              activeTag={tag}
              onTagClick={toggleTag}
              me={me}
              comments={commentsByTask.get(t.id) ?? NO_COMMENTS}
              unreadIds={unreadIds}
              selected={selected ? selected.has(t.id) : null}
              onPick={pick}
              focused={focusId === t.id}
              onFocusHandled={onFocusHandled}
              onError={onError}
            />
          ))}
        </ul>
      )}
      {selected && (
        <BulkBar
          picked={picked}
          allPicked={allPicked}
          onPickAll={() => setSelected(new Set(allPicked ? [] : top.map((t) => t.id)))}
          onClose={stopSelecting}
          space={space}
          me={me}
          onError={onError}
        />
      )}
    </section>
  );
}

import { useMemo, useState } from 'react';
import { callAi, compactTask, updateTask, type Me, type Space, type Task } from '../lib/data';
import { localScore } from '../lib/priority';
import { daysUntil, isoDate } from '../lib/dates';
import { TaskItem } from './TaskItem';

type Filter = 'today' | 'mine' | 'all' | 'done';

export function TaskList({ tasks, space, me, onError }: { tasks: Task[]; space: Space; me: Me; onError: (m: string) => void }) {
  const [filter, setFilter] = useState<Filter>('today');
  const [order, setOrder] = useState<'smart' | 'ai'>('smart');
  const [aiBusy, setAiBusy] = useState(false);

  const { top, subsByParent } = useMemo(() => {
    const subsByParent = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.parentId) subsByParent.set(t.parentId, [...(subsByParent.get(t.parentId) ?? []), t]);
    }
    for (const list of subsByParent.values()) list.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    const today = isoDate(new Date());
    const top = tasks
      .filter((t) => !t.parentId)
      .filter((t) => {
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
  }, [tasks, filter, order, me.email]);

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
          {(['today', 'mine', 'all', 'done'] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f === 'today' ? `Today${counts.today ? ` ${counts.today}` : ''}` : f === 'mine' ? 'Mine' : f === 'all' ? 'All' : 'Done'}
            </button>
          ))}
        </div>
        {filter !== 'done' && (
          <div className="toolbar-right">
            <select value={order} onChange={(e) => setOrder(e.target.value as 'smart' | 'ai')} title="Sort order">
              <option value="smart">Sort: urgency</option>
              <option value="ai">Sort: AI rank</option>
            </select>
            <button className="ai" disabled={aiBusy} onClick={() => void aiPrioritize()}>
              {aiBusy ? 'Ranking…' : '✨ Prioritize'}
            </button>
          </div>
        )}
      </div>
      {top.length === 0 ? (
        <p className="empty">{filter === 'today' ? 'Nothing due today. 🎉' : 'No tasks here.'}</p>
      ) : (
        <ul className="tasks">
          {top.map((t) => (
            <TaskItem
              key={t.id}
              task={t}
              subtasks={subsByParent.get(t.id) ?? []}
              space={space}
              showAiReason={order === 'ai'}
              onError={onError}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

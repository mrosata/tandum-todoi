import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownRight, MessageSquare } from 'lucide-react';
import type { Comment, Me, Space, Task } from '../lib/data';
import { isUnread, markFeedSeen, useSeen } from '../lib/seen';
import { CommentComposer, CommentItem } from './Comments';
import { NotificationPrompt } from './Notifications';
import type { usePush } from '../lib/push';

/** Every comment in the space, oldest at the top, newest at the bottom, like a chat. */
export function FeedView({
  space,
  tasks,
  comments,
  me,
  onOpenTask,
  push,
  onError,
}: {
  space: Space;
  tasks: Task[];
  comments: Comment[];
  me: Me;
  onOpenTask: (taskId: string) => void;
  push: ReturnType<typeof usePush>;
  onError: (m: string) => void;
}) {
  const seen = useSeen();
  // What was unread when the feed was opened stays highlighted while you read it.
  const [snapshot] = useState(seen);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  useEffect(() => {
    markFeedSeen(space.id);
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [space.id, comments.length]);

  const days: { label: string; items: Comment[] }[] = [];
  for (const c of comments) {
    const d = new Date(c.createdAt ?? Date.now());
    const label = d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    if (days.at(-1)?.label !== label) days.push({ label, items: [] });
    days.at(-1)!.items.push(c);
  }

  if (!comments.length) {
    return (
      <section className="feed">
        <NotificationPrompt push={push} onError={onError} />
        <div className="empty feed-empty">
          <MessageSquare size={28} strokeWidth={1.6} />
          <p>No comments yet.</p>
          <p className="muted">Open any task and add a comment. It shows up here for everyone in {space.name}.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="feed">
      <NotificationPrompt push={push} onError={onError} />
      {days.map((day) => (
        <div key={day.label}>
          <div className="feed-day">{day.label}</div>
          {day.items.map((c) => {
            const task = byId.get(c.taskId);
            const target = task?.parentId ? byId.get(task.parentId) ?? task : task;
            return (
              <div key={c.id} className="feed-item">
                {target ? (
                  <button className="feed-task" onClick={() => onOpenTask(target.id)}>
                    <CornerDownRight size={12} />
                    <span className={target.done ? 'struck' : ''}>{target.title}</span>
                  </button>
                ) : (
                  <span className="feed-task gone">Deleted task</span>
                )}
                <CommentItem c={c} space={space} me={me} unread={isUnread(c, snapshot, me.email)} onError={onError} />
                {target && (
                  <div className="feed-reply">
                    {replyTo === c.id ? (
                      <CommentComposer
                        space={space}
                        taskId={c.taskId}
                        me={me}
                        onError={onError}
                        autoFocus
                        placeholder={`Reply on "${target.title}"…`}
                        onSent={() => setReplyTo(null)}
                      />
                    ) : (
                      <button className="link small" onClick={() => setReplyTo(c.id)}>
                        Reply
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <div ref={bottom} />
    </section>
  );
}

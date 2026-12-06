import { useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { addComment, deleteComment, displayName, type Comment, type Me, type Space } from '../lib/data';
import { tagHue } from '../lib/tags';

/** "just now", "5m", "3h", "Yesterday 4:10 PM", "Tue 9:00 AM", "Nov 12" */
export function shortTime(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const mins = Math.round((now.getTime() - d.getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function Avatar({ email, size = 26 }: { email: string | null | undefined; size?: number }) {
  const name = displayName(email);
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.42, background: `hsl(${tagHue(email ?? '')} 55% 50%)` }}
      aria-hidden
    >
      {name.charAt(0)}
    </span>
  );
}

/** Text box that posts a comment. Enter sends, Shift+Enter adds a line. */
export function CommentComposer({
  space,
  taskId,
  me,
  onError,
  autoFocus,
  placeholder = 'Write a comment…',
  onSent,
}: {
  space: Space;
  taskId: string;
  me: Me;
  onError: (m: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  onSent?: () => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await addComment(space, taskId, body, me.email);
      setText('');
      onSent?.();
    } catch (e) {
      onError(`Couldn't post comment: ${(e as Error).message}`);
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <textarea
        rows={1}
        value={text}
        autoFocus={autoFocus}
        maxLength={2000}
        placeholder={placeholder}
        aria-label="Comment"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <button className="send" disabled={!text.trim() || sending} aria-label="Send comment">
        <ArrowUp size={16} strokeWidth={2.4} />
      </button>
    </form>
  );
}

export function CommentItem({
  c,
  me,
  unread,
  onError,
}: {
  c: Comment;
  me: Me;
  unread?: boolean;
  onError: (m: string) => void;
}) {
  const mine = (c.authorEmail ?? '').toLowerCase() === me.email;
  return (
    <div className={`comment ${unread ? 'unread' : ''}`}>
      <Avatar email={c.authorEmail} />
      <div className="comment-body">
        <div className="comment-head">
          <strong>{mine ? 'You' : displayName(c.authorEmail)}</strong>
          <span className="comment-time">{shortTime(c.createdAt)}</span>
          {unread && <span className="new-pill">New</span>}
          {mine && (
            <button
              className="comment-del"
              aria-label="Delete comment"
              title="Delete"
              onClick={() => confirm('Delete this comment?') && void deleteComment(c.id).catch((e) => onError(e.message))}
            >
              <X size={13} />
            </button>
          )}
        </div>
        <div className="comment-text">{c.body}</div>
      </div>
    </div>
  );
}

/** The conversation inside an opened task. */
export function CommentThread({
  space,
  taskId,
  comments,
  unreadIds,
  me,
  onError,
}: {
  space: Space;
  taskId: string;
  comments: Comment[];
  unreadIds: Set<string>;
  me: Me;
  onError: (m: string) => void;
}) {
  return (
    <div className="thread">
      <div className="section-label">Comments{comments.length > 0 && ` · ${comments.length}`}</div>
      {comments.map((c) => (
        <CommentItem key={c.id} c={c} me={me} unread={unreadIds.has(c.id)} onError={onError} />
      ))}
      <CommentComposer space={space} taskId={taskId} me={me} onError={onError} />
    </div>
  );
}

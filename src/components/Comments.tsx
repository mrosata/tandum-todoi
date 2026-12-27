import { useMemo, useRef, useState } from 'react';
import { ArrowUp, X } from 'lucide-react';
import { addComment, deleteComment, type Comment, type Me, type Space } from '../lib/data';
import { familyMembers, findMentions, matchMembers, memberName, mentionQuery, splitMentions, type Member } from '../lib/people';
import { tagHue } from '../lib/tags';
import { appendDictation, MicButton } from './Mic';

/** "just now", "5m ago", "3:10 PM", "Yesterday 4:10 PM", "Tue 9:00 AM", "Nov 12" */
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

export function Avatar({ email, name, size = 26 }: { email: string | null | undefined; name: string; size?: number }) {
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: size * 0.42, color: '#fff', background: `hsl(${tagHue(email ?? '')} 55% 50%)` }}
      aria-hidden
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * Text box that posts a comment. Enter sends, Shift+Enter adds a line.
 * Typing "@" suggests family members; picking one inserts a mention.
 */
export function CommentComposer({
  space,
  taskId,
  me,
  onError,
  autoFocus,
  placeholder = 'Write a comment… type @ to mention',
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
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [closed, setClosed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const dictationBase = useRef('');
  const members = useMemo(() => familyMembers(space), [space]);

  const q = mentionQuery(text.slice(0, caret));
  const suggestions = q && !closed ? matchMembers(members, q.query, me.email) : [];
  const showMenu = suggestions.length > 0;

  function choose(m: Member) {
    if (!q) return;
    const before = text.slice(0, q.start);
    const after = text.slice(caret).replace(/^\S*/, '');
    const insert = `@${m.handle} `;
    const next = before + insert + after.replace(/^\s/, '');
    setText(next);
    const pos = before.length + insert.length;
    setCaret(pos);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(pos, pos);
    });
  }

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    // The comment shows in the thread right away, so empty the box; put the text back if it can't be sent.
    setText('');
    setCaret(0);
    try {
      await addComment(space, taskId, body, me.email, findMentions(body, members).filter((e) => e !== me.email));
      onSent?.();
    } catch (e) {
      setText((cur) => cur || body);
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
      {showMenu && (
        <div className="mention-menu" role="listbox" aria-label="Mention someone">
          {suggestions.map((m, i) => (
            <button
              key={m.email}
              type="button"
              role="option"
              aria-selected={i === pick % suggestions.length}
              className={i === pick % suggestions.length ? 'on' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(m)}
            >
              <Avatar email={m.email} name={m.name} size={22} />
              <span className="mention-name">{m.name}</span>
              <span className="mention-email">{m.email}</span>
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={box}
        rows={1}
        value={text}
        autoFocus={autoFocus}
        maxLength={2000}
        placeholder={placeholder}
        aria-label="Comment"
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
          setClosed(false);
          setPick(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (showMenu) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              choose(suggestions[pick % suggestions.length]);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setClosed(true);
              return;
            }
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <MicButton
        className="composer-mic"
        onStart={() => (dictationBase.current = text)}
        onText={(t) => {
          const next = appendDictation(dictationBase.current, t);
          setText(next);
          setCaret(next.length);
        }}
        onError={onError}
      />
      <button className="send" disabled={!text.trim() || sending} aria-label="Send comment">
        <ArrowUp size={16} strokeWidth={2.4} />
      </button>
    </form>
  );
}

/** Comment text with @mentions shown as chips (yours stand out). */
export function CommentText({ body, space, me }: { body: string; space: Space; me: Me }) {
  const members = useMemo(() => familyMembers(space), [space]);
  return (
    <div className="comment-text">
      {splitMentions(body, members).map((part, i) =>
        part.member ? (
          <span key={i} className={`mention ${part.member.email === me.email ? 'me' : ''}`} title={part.member.email}>
            {part.text}
          </span>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </div>
  );
}

export function CommentItem({
  c,
  space,
  me,
  unread,
  onError,
}: {
  c: Comment;
  space: Space;
  me: Me;
  unread?: boolean;
  onError: (m: string) => void;
}) {
  const mine = (c.authorEmail ?? '').toLowerCase() === me.email;
  const name = memberName(space, c.authorEmail);
  const mentionsMe = (c.mentions ?? []).some((m) => m?.toLowerCase() === me.email);
  return (
    <div className={`comment ${unread ? 'unread' : ''}`}>
      <Avatar email={c.authorEmail} name={name} />
      <div className="comment-body">
        <div className="comment-head">
          <strong>{mine ? 'You' : name}</strong>
          <span className="comment-time">{shortTime(c.createdAt)}</span>
          {mentionsMe && <span className="new-pill mention-pill">@you</span>}
          {unread && <span className="new-pill">New</span>}
          {mine && (
            <button
              className="comment-del"
              aria-label="Delete comment"
              title="Delete"
              onClick={() => confirm('Delete this comment?') && void deleteComment(c.id, me.email).catch((e) => onError(e.message))}
            >
              <X size={13} />
            </button>
          )}
        </div>
        <CommentText body={c.body} space={space} me={me} />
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
        <CommentItem key={c.id} c={c} space={space} me={me} unread={unreadIds.has(c.id)} onError={onError} />
      ))}
      <CommentComposer space={space} taskId={taskId} me={me} onError={onError} />
    </div>
  );
}

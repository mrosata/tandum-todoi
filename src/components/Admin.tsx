import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchUserAttributes } from 'aws-amplify/auth';
import { ArrowLeft, ArrowRightLeft, ChevronRight, RefreshCw, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react';
import { client, type Comment, type Moment, type Space, type Task } from '../lib/data';
import { ADMIN_GROUP, checkAdmin, useIsAdmin, type AdminCheck } from '../lib/admin';
import { memberName } from '../lib/people';
import { htmlToText } from '../lib/richtext';
import { friendlyDue } from '../lib/dates';
import { kindLabel, longDate, personName } from '../lib/moments';
import { planMove } from '../lib/move';

/**
 * Admin console at /admin. Admins (the "admins" Cognito group) can read every family, task,
 * comment and moment, including deleted ones. The server enforces this; the page just shows it.
 *
 * Data is loaded once (and on Refresh) rather than live: it's a small app and a handful of admins.
 */
type View = 'families' | 'deleted';
type TaskFilter = 'open' | 'done' | 'deleted' | 'all' | 'moments';

interface Page<T> {
  data: T[];
  nextToken?: string | null;
  errors?: { message: string }[];
}

async function listAll<T>(page: (nextToken: string | null | undefined) => Promise<Page<T>>): Promise<T[]> {
  const out: T[] = [];
  let token: string | null | undefined;
  do {
    const r = await page(token);
    if (r.errors?.length) throw new Error(r.errors[0].message);
    out.push(...r.data);
    token = r.nextToken;
  } while (token);
  return out;
}

function when(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AdminConsole() {
  const admin = useIsAdmin();
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [myEmail, setMyEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('families');
  const [spaceId, setSpaceId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, t, c, m] = await Promise.all([
        listAll<Space>((nextToken) => client.models.Space.list({ limit: 1000, nextToken })),
        listAll<Task>((nextToken) => client.models.Task.list({ limit: 1000, nextToken })),
        listAll<Comment>((nextToken) => client.models.Comment.list({ limit: 1000, nextToken })),
        listAll<Moment>((nextToken) => client.models.Moment.list({ limit: 1000, nextToken })),
      ]);
      setSpaces(s.sort((a, b) => a.name.localeCompare(b.name)));
      setTasks(t);
      setComments(c);
      setMoments(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!admin) return;
    void load();
    void fetchUserAttributes().then((a) => setMyEmail((a.email ?? '').toLowerCase()));
  }, [admin, load]);

  // Every change reloads, so what's shown is always what's stored.
  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      setError(null);
      try {
        await fn();
      } catch (e) {
        setError((e as Error).message);
      }
      await load();
    },
    [load],
  );

  const actions: Actions = useMemo(
    () => ({
      trash: (kind, id) =>
        act(async () => {
          const { errors } = await client.mutations.softDelete({ kind, id, email: myEmail });
          if (errors?.length) throw new Error(errors[0].message);
        }),
      restore: (kind, id) =>
        act(async () => {
          const { errors } = await client.mutations.restore({ kind, id });
          if (errors?.length) throw new Error(errors[0].message);
        }),
      purgeTask: (task) => {
        const subs = tasks.filter((t) => t.parentId === task.id);
        const ids = new Set([task.id, ...subs.map((s) => s.id)]);
        const coms = comments.filter((c) => ids.has(c.taskId));
        const what = `"${task.title}"${subs.length ? `, its ${subs.length} subtask(s)` : ''}${coms.length ? ` and ${coms.length} comment(s)` : ''}`;
        if (!confirm(`Permanently delete ${what}? This can't be undone.`)) return Promise.resolve();
        return act(async () => {
          await Promise.all(coms.map((c) => client.models.Comment.delete({ id: c.id })));
          await Promise.all(subs.map((s) => client.models.Task.delete({ id: s.id })));
          await client.models.Task.delete({ id: task.id });
        });
      },
      moveTask: (task, target) => {
        const subs = tasks.filter((t) => t.parentId === task.id);
        const ids = new Set([task.id, ...subs.map((s) => s.id)]);
        const coms = comments.filter((c) => ids.has(c.taskId));
        const from = spaces.find((s) => s.id === task.spaceId);
        const plan = planMove(task, subs, coms, target);
        const parts = [
          subs.length ? `${subs.length} subtask(s)` : '',
          coms.length ? `${coms.length} comment(s)` : '',
        ].filter(Boolean);
        const lines = [
          `Move "${task.title}"${parts.length ? ` with its ${parts.join(' and ')}` : ''} from "${from?.name ?? 'its family'}" to "${target.name}"?`,
          `Only members of "${target.name}" will see it after this.`,
          plan.unassigned.length
            ? `It will be unassigned from ${plan.unassigned.map((e) => memberName(from, e)).join(', ')}, who ${plan.unassigned.length === 1 ? "isn't" : "aren't"} in that family.`
            : '',
        ].filter(Boolean);
        if (!confirm(lines.join('\n\n'))) return Promise.resolve();
        return act(async () => {
          for (const c of plan.comments) {
            const { errors } = await client.models.Comment.update(c);
            if (errors?.length) throw new Error(errors[0].message);
          }
          // Children first, the task last: if something fails part-way, moving again finishes the job.
          for (const t of plan.tasks) {
            const { errors } = await client.models.Task.update(t);
            if (errors?.length) throw new Error(errors[0].message);
          }
        });
      },
      purgeSpace: (space) => {
        const own = tasks.filter((t) => t.spaceId === space.id);
        const coms = comments.filter((c) => c.spaceId === space.id);
        const moms = moments.filter((m) => m.spaceId === space.id);
        const what =
          own.length || coms.length || moms.length
            ? ` with its ${own.length} task(s), ${coms.length} comment(s) and ${moms.length} moment(s)`
            : '';
        if (!confirm(`Permanently delete the family "${space.name}"${what}? This can't be undone.`)) return Promise.resolve(false);
        return act(async () => {
          await Promise.all(coms.map((c) => client.models.Comment.delete({ id: c.id })));
          await Promise.all(moms.map((m) => client.models.Moment.delete({ id: m.id })));
          await Promise.all(own.map((t) => client.models.Task.delete({ id: t.id })));
          const { errors } = await client.models.Space.delete({ id: space.id });
          if (errors?.length) throw new Error(errors[0].message);
        }).then(() => true);
      },
      purgeComment: (c) => {
        if (!confirm("Permanently delete this comment? This can't be undone.")) return Promise.resolve();
        return act(async () => {
          await client.models.Comment.delete({ id: c.id });
        });
      },
      purgeMoment: (m) => {
        if (!confirm(`Permanently delete "${m.title}"? This can't be undone.`)) return Promise.resolve();
        return act(async () => {
          const { errors } = await client.models.Moment.delete({ id: m.id });
          if (errors?.length) throw new Error(errors[0].message);
        });
      },
    }),
    [act, myEmail, tasks, comments, moments, spaces],
  );

  if (admin === null) return <div className="loading">Checking access…</div>;
  if (!admin) {
    return (
      <div className="admin">
        <BackLink />
        <NotAdmin />
      </div>
    );
  }

  const space = spaces.find((s) => s.id === spaceId) ?? null;
  const deletedCount = [...tasks, ...comments, ...moments].filter((x) => x.deletedAt).length;

  return (
    <div className="admin">
      <BackLink />
      <div className="admin-head">
        <h1>
          <ShieldCheck size={22} /> Admin console
        </h1>
        <button className="ghost" disabled={loading} onClick={() => void load()}>
          <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      <p className="muted">
        {spaces.length} families · {tasks.filter((t) => !t.deletedAt).length} tasks · {comments.filter((c) => !c.deletedAt).length} comments ·{' '}
        {moments.filter((m) => !m.deletedAt).length} moments ·{' '}
        {deletedCount} in the trash
      </p>
      {error && <div className="admin-error">{error}</div>}

      <div className="segmented admin-tabs">
        <button className={view === 'families' ? 'on' : ''} onClick={() => setView('families')}>
          Families
        </button>
        <button className={view === 'deleted' ? 'on' : ''} onClick={() => setView('deleted')}>
          Deleted {deletedCount ? deletedCount : ''}
        </button>
      </div>

      {view === 'deleted' ? (
        <DeletedList spaces={spaces} tasks={tasks} comments={comments} moments={moments} actions={actions} />
      ) : space ? (
        <FamilyDetail
          space={space}
          families={spaces}
          tasks={tasks.filter((t) => t.spaceId === space.id)}
          comments={comments.filter((c) => c.spaceId === space.id)}
          moments={moments.filter((m) => m.spaceId === space.id)}
          actions={actions}
          onBack={() => setSpaceId(null)}
          onPurge={() => void actions.purgeSpace(space).then((done) => done && setSpaceId(null))}
        />
      ) : (
        <ul className="admin-list">
          {spaces.map((s) => {
            const own = tasks.filter((t) => t.spaceId === s.id && !t.parentId);
            return (
              <li key={s.id}>
                <button className="admin-row" onClick={() => setSpaceId(s.id)}>
                  <span className="admin-row-main">
                    <strong>{s.name}</strong>
                    <span className="muted">
                      {(s.memberEmails ?? []).filter(Boolean).map((e) => memberName(s, e)).join(', ') || 'No members'}
                    </span>
                  </span>
                  <span className="meta">
                    <span className="chip">{own.filter((t) => !t.done && !t.deletedAt).length} open</span>
                    <span className="chip">{own.filter((t) => t.done && !t.deletedAt).length} done</span>
                    {own.some((t) => t.deletedAt) && (
                      <span className="chip deleted">{own.filter((t) => t.deletedAt).length} deleted</span>
                    )}
                  </span>
                  <ChevronRight size={16} />
                </button>
              </li>
            );
          })}
          {!spaces.length && !loading && <li className="muted">No families yet.</li>}
        </ul>
      )}
    </div>
  );
}

/** Explains why this account isn't an admin (yet), and lets it fetch fresh tokens. */
function NotAdmin() {
  const [check, setCheck] = useState<AdminCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = useCallback(async (refresh: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      const c = await checkAdmin(refresh);
      setCheck(c);
      if (c.accessGroups.includes(ADMIN_GROUP)) location.reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void run(false);
  }, [run]);

  const inIdOnly = !!check && check.idGroups.includes(ADMIN_GROUP) && !check.accessGroups.includes(ADMIN_GROUP);
  return (
    <div className="card">
      <h3>Admins only</h3>
      <p className="muted">
        {inIdOnly
          ? "You've been added as an admin. Refresh access once more to finish."
          : "This account doesn't have admin access yet. If it should, refresh access. It may take two refreshes."}
      </p>
      {check && (
        <ul className="admin-members">
          <li>
            Signed in as <strong>{check.email || 'unknown'}</strong> ({check.emailVerified ? 'verified' : 'not verified'})
          </li>
          <li>Groups in access token: {check.accessGroups.join(', ') || 'none'}</li>
          <li>Groups in ID token: {check.idGroups.join(', ') || 'none'}</li>
        </ul>
      )}
      {err && <div className="admin-error">{err}</div>}
      <span className="admin-actions">
        <button className="primary" disabled={busy} onClick={() => void run(true)}>
          <RefreshCw size={14} /> {busy ? 'Refreshing…' : 'Refresh access'}
        </button>
      </span>
      {check && !check.idGroups.includes(ADMIN_GROUP) && (
        <p className="muted">
          If the groups stay empty after two refreshes, check that this email is in the ADMIN_EMAILS secret, and look at the
          admin-claims function's logs in CloudWatch.
        </p>
      )}
    </div>
  );
}

interface Actions {
  trash: (kind: 'task' | 'comment' | 'moment', id: string) => Promise<void>;
  restore: (kind: 'task' | 'comment' | 'moment', id: string) => Promise<void>;
  purgeTask: (t: Task) => Promise<void>;
  /** Moves a top-level task, its subtasks and their comments to another family. */
  moveTask: (t: Task, to: Space) => Promise<void>;
  purgeComment: (c: Comment) => Promise<void>;
  purgeMoment: (m: Moment) => Promise<void>;
  /** Resolves true if it went ahead (the person confirmed). */
  purgeSpace: (s: Space) => Promise<boolean>;
}

function BackLink() {
  return (
    <a className="admin-back" href="/">
      <ArrowLeft size={14} /> Back to Tandem
    </a>
  );
}

function FamilyDetail({
  space,
  families,
  tasks,
  comments,
  moments,
  actions,
  onBack,
  onPurge,
}: {
  space: Space;
  /** Every family, for moving tasks between them. */
  families: Space[];
  tasks: Task[];
  comments: Comment[];
  moments: Moment[];
  actions: Actions;
  onBack: () => void;
  onPurge: () => void;
}) {
  const [filter, setFilter] = useState<TaskFilter>('open');
  const top = tasks
    .filter((t) => !t.parentId)
    .filter((t) =>
      filter === 'all' ? true : filter === 'deleted' ? !!t.deletedAt : !t.deletedAt && (filter === 'done' ? !!t.done : !t.done),
    )
    .sort((a, b) => (b.deletedAt ?? b.createdAt ?? '').localeCompare(a.deletedAt ?? a.createdAt ?? ''));

  return (
    <div>
      <button className="ghost admin-back" onClick={onBack}>
        <ArrowLeft size={14} /> All families
      </button>
      <div className="card">
        <h3>{space.name}</h3>
        <p className="muted">
          Created {when(space.createdAt)}
          {space.inviteCode ? ` · invite code ${space.inviteCode}` : ''}
        </p>
        <ul className="admin-members">
          {(space.memberEmails ?? []).filter(Boolean).map((e) => (
            <li key={e}>
              {memberName(space, e)} <span className="muted">{e}</span>
            </li>
          ))}
        </ul>
        <span className="admin-actions">
          <button className="ghost danger" onClick={onPurge}>
            <X size={13} /> Delete family forever
          </button>
        </span>
      </div>
      <div className="segmented admin-tabs">
        {(['open', 'done', 'deleted', 'all', 'moments'] as TaskFilter[]).map((f) => (
          <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      {filter === 'moments' ? (
        <ul className="admin-list">
          {[...moments]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((m) => (
              <AdminMoment key={m.id} space={space} moment={m} actions={actions} />
            ))}
          {!moments.length && <li className="muted">Nothing here.</li>}
        </ul>
      ) : (
        <ul className="admin-list">
          {top.map((t) => (
            <AdminTask
              key={t.id}
              space={space}
              otherFamilies={families.filter((f) => f.id !== space.id)}
              task={t}
              subtasks={tasks.filter((s) => s.parentId === t.id)}
              comments={comments.filter((c) => c.taskId === t.id)}
              actions={actions}
            />
          ))}
          {!top.length && <li className="muted">Nothing here.</li>}
        </ul>
      )}
    </div>
  );
}

function DeletedBadge({ space, at, by }: { space: Space | undefined; at: string; by?: string | null }) {
  return (
    <span className="chip deleted" title={when(at)}>
      Deleted {when(at)}
      {by ? ` by ${by.includes('@') ? memberName(space, by) : 'unknown'}` : ''}
    </span>
  );
}

function RowActions({
  deleted,
  onTrash,
  onRestore,
  onPurge,
}: {
  deleted: boolean;
  onTrash: () => void;
  onRestore: () => void;
  onPurge: () => void;
}) {
  return (
    <span className="admin-actions">
      {deleted ? (
        <button className="ghost" onClick={onRestore}>
          <RotateCcw size={13} /> Restore
        </button>
      ) : (
        <button className="ghost" onClick={onTrash}>
          <Trash2 size={13} /> Trash
        </button>
      )}
      <button className="ghost danger" onClick={onPurge}>
        <X size={13} /> Delete forever
      </button>
    </span>
  );
}

function AdminTask({
  space,
  otherFamilies,
  task,
  subtasks,
  comments,
  actions,
}: {
  space: Space;
  otherFamilies: Space[];
  task: Task;
  subtasks: Task[];
  comments: Comment[];
  actions: Actions;
}) {
  const [open, setOpen] = useState(false);
  const notes = htmlToText(task.notes);
  return (
    <li className={`admin-task ${task.deletedAt ? 'is-deleted' : ''}`}>
      <button className="admin-row" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="admin-row-main">
          <strong className={task.done ? 'struck' : ''}>{task.title}</strong>
          <span className="meta">
            {task.deletedAt && <DeletedBadge space={space} at={task.deletedAt} by={task.deletedBy} />}
            {task.done && <span className="chip">Done {when(task.doneAt)}</span>}
            {task.due && <span className="chip">{friendlyDue(task.due)}</span>}
            {task.assignee && <span className="chip">{memberName(space, task.assignee)}</span>}
            {subtasks.length > 0 && <span className="chip">{subtasks.length} subtasks</span>}
            {comments.length > 0 && <span className="chip">{comments.length} comments</span>}
          </span>
        </span>
        <ChevronRight size={16} className={open ? 'rot' : ''} />
      </button>
      {open && (
        <div className="admin-task-body">
          <p className="muted">
            Created {when(task.createdAt)} · last changed {when(task.updatedAt)}
          </p>
          {notes && <p className="admin-notes">{notes}</p>}
          <RowActions
            deleted={!!task.deletedAt}
            onTrash={() => void actions.trash('task', task.id)}
            onRestore={() => void actions.restore('task', task.id)}
            onPurge={() => void actions.purgeTask(task)}
          />
          {otherFamilies.length > 0 && <MoveToFamily task={task} families={otherFamilies} actions={actions} />}
          {subtasks.length > 0 && (
            <>
              <h4>Subtasks</h4>
              <ul className="admin-sublist">
                {subtasks.map((s) => (
                  <li key={s.id}>
                    <span className={s.done ? 'struck' : ''}>{s.title}</span>{' '}
                    {s.deletedAt && <DeletedBadge space={space} at={s.deletedAt} by={s.deletedBy} />}
                    {s.deletedAt && !task.deletedAt && (
                      <button className="ghost" onClick={() => void actions.restore('task', s.id)}>
                        <RotateCcw size={13} /> Restore
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {comments.length > 0 && (
            <>
              <h4>Comments</h4>
              <ul className="admin-sublist">
                {comments
                  .slice()
                  .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
                  .map((c) => (
                    <li key={c.id} className={c.deletedAt ? 'is-deleted' : ''}>
                      <strong>{memberName(space, c.authorEmail)}</strong> <span className="muted">{when(c.createdAt)}</span>
                      <div>{c.body}</div>
                      {c.deletedAt && <DeletedBadge space={space} at={c.deletedAt} by={c.deletedBy} />}
                      {!task.deletedAt && (
                        <RowActions
                          deleted={!!c.deletedAt}
                          onTrash={() => void actions.trash('comment', c.id)}
                          onRestore={() => void actions.restore('comment', c.id)}
                          onPurge={() => void actions.purgeComment(c)}
                        />
                      )}
                    </li>
                  ))}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function AdminMoment({ space, moment, actions, showFamily }: { space: Space | undefined; moment: Moment; actions: Actions; showFamily?: boolean }) {
  const people = (moment.people ?? []).filter((p): p is string => !!p).map((p) => personName(space, p));
  return (
    <li className="admin-deleted">
      <span className="muted">
        {showFamily ? `${space?.name ?? 'Unknown family'} · ` : ''}
        {kindLabel(moment.kind).toLowerCase()} · {longDate(moment.date)}
        {people.length ? ` · ${people.join(', ')}` : ''}
      </span>
      <strong>{moment.title}</strong>
      {moment.details && <span className="admin-notes">{moment.details}</span>}
      {moment.deletedAt && <DeletedBadge space={space} at={moment.deletedAt} by={moment.deletedBy} />}
      <RowActions
        deleted={!!moment.deletedAt}
        onTrash={() => void actions.trash('moment', moment.id)}
        onRestore={() => void actions.restore('moment', moment.id)}
        onPurge={() => void actions.purgeMoment(moment)}
      />
    </li>
  );
}

function MoveToFamily({ task, families, actions }: { task: Task; families: Space[]; actions: Actions }) {
  const [to, setTo] = useState('');
  const target = families.find((f) => f.id === to);
  return (
    <span className="admin-move">
      <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Family to move this task to">
        <option value="">Move to family…</option>
        {families.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name} ({(f.memberEmails ?? []).filter(Boolean).length} members)
          </option>
        ))}
      </select>
      <button className="ghost" disabled={!target} onClick={() => target && void actions.moveTask(task, target).then(() => setTo(''))}>
        <ArrowRightLeft size={13} /> Move
      </button>
    </span>
  );
}

/** Everything in the trash, across all families, most recently deleted first. */
function DeletedList({
  spaces,
  tasks,
  comments,
  moments,
  actions,
}: {
  spaces: Space[];
  tasks: Task[];
  comments: Comment[];
  moments: Moment[];
  actions: Actions;
}) {
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  // A task deleted with its parent is listed under the parent, not on its own.
  const deletedTasks = tasks.filter((t) => t.deletedAt && !(t.parentId && taskById.get(t.parentId)?.deletedAt === t.deletedAt));
  const deletedComments = comments.filter((c) => c.deletedAt && taskById.get(c.taskId)?.deletedAt !== c.deletedAt);
  const rows = [
    ...deletedTasks.map((t) => ({ kind: 'task' as const, at: t.deletedAt!, task: t })),
    ...deletedComments.map((c) => ({ kind: 'comment' as const, at: c.deletedAt!, comment: c })),
    ...moments.filter((m) => m.deletedAt).map((m) => ({ kind: 'moment' as const, at: m.deletedAt!, moment: m })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  if (!rows.length) return <p className="muted">The trash is empty.</p>;
  return (
    <ul className="admin-list">
      {rows.map((r) => {
        if (r.kind === 'task') {
          const space = byId.get(r.task.spaceId);
          return (
            <li key={r.task.id} className="admin-deleted">
              <span className="muted">
                {space?.name ?? 'Unknown family'} · {r.task.parentId ? 'subtask' : 'task'}
              </span>
              <strong>{r.task.title}</strong>
              <DeletedBadge space={space} at={r.at} by={r.task.deletedBy} />
              <RowActions
                deleted
                onTrash={() => {}}
                onRestore={() => void actions.restore('task', r.task.id)}
                onPurge={() => void actions.purgeTask(r.task)}
              />
            </li>
          );
        }
        if (r.kind === 'moment') {
          return <AdminMoment key={r.moment.id} space={byId.get(r.moment.spaceId)} moment={r.moment} actions={actions} showFamily />;
        }
        const c = r.comment;
        const space = byId.get(c.spaceId);
        return (
          <li key={c.id} className="admin-deleted">
            <span className="muted">
              {space?.name ?? 'Unknown family'} · comment on “{taskById.get(c.taskId)?.title ?? 'a removed task'}”
            </span>
            <span>
              <strong>{memberName(space, c.authorEmail)}:</strong> {c.body}
            </span>
            <DeletedBadge space={space} at={r.at} by={c.deletedBy} />
            <RowActions
              deleted
              onTrash={() => {}}
              onRestore={() => void actions.restore('comment', c.id)}
              onPurge={() => void actions.purgeComment(c)}
            />
          </li>
        );
      })}
    </ul>
  );
}

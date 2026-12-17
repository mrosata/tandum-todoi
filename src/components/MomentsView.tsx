import { useCallback, useMemo, useState } from 'react';
import { BookHeart, Flag, Plus, Repeat, Search, StickyNote, Trash2, Trophy, User, type LucideIcon } from 'lucide-react';
import { createMoment, deleteMoment, updateMoment, useMoments, type Me, type Moment, type MomentFields, type Space } from '../lib/data';
import { fromIsoDate, isoDate } from '../lib/dates';
import {
  byYear,
  comingUp,
  inDays,
  KINDS,
  kindLabel,
  knownPeople,
  matchesSearch,
  personName,
  resolvePerson,
  uniquePeople,
  type MomentKind,
} from '../lib/moments';
import { extractTags, uniqueTags } from '../lib/tags';
import { Dialog } from './Family';
import { TagChip, TagEditor } from './Tags';

const ICONS: Record<MomentKind, LucideIcon> = { milestone: Flag, achievement: Trophy, note: StickyNote };
const FIELD_MAX = { title: 200, details: 4000 };

function KindIcon({ kind, size = 16 }: { kind: string; size?: number }) {
  const k = KINDS.some((x) => x.id === kind) ? (kind as MomentKind) : 'note';
  const Icon = ICONS[k];
  return (
    <span className={`moment-icon ${k}`} title={kindLabel(k)}>
      <Icon size={size} strokeWidth={2} aria-label={kindLabel(k)} />
    </span>
  );
}

const monthDay = (date: string) => fromIsoDate(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Things worth remembering, by date: milestones, achievements, notes, and yearly ones like birthdays. */
export function MomentsView({ space, me }: { space: Space; me: Me }) {
  const { moments, loaded } = useMoments(space.id);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState(''); // a kind, "yearly", or empty for all
  const [person, setPerson] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [editing, setEditing] = useState<Moment | 'new' | null>(null);
  const close = useCallback(() => setEditing(null), []);

  const people = useMemo(() => knownPeople(space, moments), [space, moments]);
  const usedPeople = useMemo(() => {
    const used = new Set(moments.flatMap((m) => m.people ?? []));
    return people.filter((p) => used.has(p) || p === person);
  }, [people, moments, person]);
  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of moments) for (const g of uniqueTags(m.tags ?? [])) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g);
  }, [moments]);

  const filtering = !!(query.trim() || kind || person || tag);
  const shown = moments.filter(
    (m) =>
      (!kind || (kind === 'yearly' ? m.repeats === 'yearly' : m.kind === kind)) &&
      (!person || (m.people ?? []).includes(person)) &&
      (!tag || uniqueTags(m.tags ?? []).includes(tag)) &&
      matchesSearch(m, query, space),
  );
  const soon = filtering ? [] : comingUp(moments);
  const toggleTag = (g: string) => setTag((cur) => (cur === g ? null : g));
  const clear = () => {
    setQuery('');
    setKind('');
    setPerson('');
    setTag(null);
  };

  const dialog = editing && (
    <MomentDialog
      key={editing === 'new' ? 'new' : editing.id}
      moment={editing === 'new' ? null : editing}
      space={space}
      me={me}
      people={people}
      allTags={allTags}
      onClose={close}
    />
  );

  if (!loaded) return <div className="loading">Loading moments…</div>;
  if (!moments.length) {
    return (
      <section>
        {dialog}
        <div className="empty feed-empty">
          <BookHeart size={28} strokeWidth={1.6} />
          <p>Nothing here yet.</p>
          <p className="muted">Keep the things worth remembering: a first day of school, a proud moment, the dog's weight, a birthday.</p>
          <button className="primary moments-first" onClick={() => setEditing('new')}>
            <Plus size={15} /> Add a moment
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="moments">
      {dialog}
      <div className="moments-top">
        <div className="docs-search moments-search">
          <Search size={15} />
          <input type="search" value={query} placeholder="Search moments" aria-label="Search moments" onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button className="primary" onClick={() => setEditing('new')}>
          <Plus size={15} /> Add
        </button>
      </div>
      <div className="moments-filters">
        <select value={kind} aria-label="Type" onChange={(e) => setKind(e.target.value)}>
          <option value="">All types</option>
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}s
            </option>
          ))}
          <option value="yearly">Every year</option>
        </select>
        {usedPeople.length > 0 && (
          <select value={person} aria-label="Person" onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {usedPeople.map((p) => (
              <option key={p} value={p}>
                {personName(space, p)}
              </option>
            ))}
          </select>
        )}
      </div>
      {(allTags.length > 0 || filtering) && (
        <div className="tag-bar" aria-label="Filter by tag">
          {allTags.map((g) => (
            <TagChip key={g} tag={g} active={tag === g} onClick={() => toggleTag(g)} />
          ))}
          {filtering && (
            <button className="link small" onClick={clear}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {soon.length > 0 && (
        <>
          <h4>Coming up</h4>
          <ul className="tasks">
            {soon.map(({ moment: m, date, years }) => (
              <li key={m.id} className="task">
                <button className="soon-row" onClick={() => setEditing(m)}>
                  <span className="moment-date">{monthDay(date)}</span>
                  <KindIcon kind={m.kind} />
                  <span className="soon-title">{m.title}</span>
                  <span className="meta">
                    {years > 0 && (
                      <span className="chip">
                        {years} year{years === 1 ? '' : 's'}
                      </span>
                    )}
                    <span className="chip sched">{inDays(date)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {shown.length === 0 && <p className="empty">No moments match.</p>}
      {byYear(shown).map(({ year, items }) => (
        <div key={year}>
          <h4>{year}</h4>
          <ul className="tasks">
            {items.map((m) => (
              <MomentRow key={m.id} moment={m} space={space} activeTag={tag} onTagClick={toggleTag} onOpen={() => setEditing(m)} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function MomentRow({
  moment: m,
  space,
  activeTag,
  onTagClick,
  onOpen,
}: {
  moment: Moment;
  space: Space;
  activeTag: string | null;
  onTagClick: (tag: string) => void;
  onOpen: () => void;
}) {
  return (
    <li className="task">
      <div className="task-row">
        <span className="moment-date">{monthDay(m.date)}</span>
        <KindIcon kind={m.kind} />
        <div
          className="task-main"
          role="button"
          tabIndex={0}
          onClick={onOpen}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onOpen();
            }
          }}
        >
          <span className="task-title">{m.title}</span>
          {m.details && <span className="moment-details">{m.details}</span>}
          <span className="meta">
            {m.repeats === 'yearly' && (
              <span className="chip">
                <Repeat size={12} /> Every year
              </span>
            )}
            {uniquePeople(m.people ?? []).map((p) => (
              <span key={p} className="chip who">
                <User size={12} />
                {personName(space, p)}
              </span>
            ))}
            {uniqueTags(m.tags ?? []).map((t) => (
              <TagChip key={t} tag={t} active={activeTag === t} onClick={() => onTagClick(t)} />
            ))}
          </span>
        </div>
      </div>
    </li>
  );
}

function MomentDialog({
  moment,
  space,
  me,
  people: known,
  allTags,
  onClose,
}: {
  moment: Moment | null;
  space: Space;
  me: Me;
  people: string[];
  allTags: string[];
  onClose: () => void;
}) {
  const [initial] = useState<MomentFields>(() => ({
    title: moment?.title ?? '',
    date: moment?.date ?? isoDate(new Date()),
    kind: moment?.kind ?? 'milestone',
    repeats: moment?.repeats ?? null,
    details: moment?.details ?? null,
    people: uniquePeople(moment?.people ?? []),
    tags: uniqueTags(moment?.tags ?? []),
  }));
  const [f, setF] = useState(initial);
  const [newPerson, setNewPerson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<MomentFields>) => setF((cur) => ({ ...cur, ...patch }));

  const dirty = !!newPerson.trim() || JSON.stringify(f) !== JSON.stringify(initial);
  const close = useCallback(() => {
    if (!dirty || confirm('Discard your changes?')) onClose();
  }, [dirty, onClose]);

  const withTyped = () => (newPerson.trim() ? uniquePeople([...f.people, resolvePerson(space, newPerson, choices)]) : f.people);
  const choices = uniquePeople([...known, ...f.people]);
  const addTyped = () => {
    set({ people: withTyped() });
    setNewPerson('');
  };

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  function save() {
    const { text, tags } = extractTags(f.title);
    const title = text || f.title.trim();
    if (!title || !f.date) return;
    const fields: MomentFields = {
      ...f,
      title,
      details: f.details?.trim() || null,
      people: withTyped(),
      tags: uniqueTags([...f.tags, ...tags]),
    };
    void run(() => (moment ? updateMoment(moment.id, fields) : createMoment(space, fields, me.email)));
  }

  return (
    <Dialog title={moment ? 'Edit moment' : 'New moment'} onClose={close}>
      <form
        className="dialog-form moment-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="prio-picker kind-picker" role="group" aria-label="Type">
          {KINDS.map(({ id, label }) => {
            const Icon = ICONS[id];
            return (
              <button key={id} type="button" className={f.kind === id ? 'on' : ''} aria-pressed={f.kind === id} onClick={() => set({ kind: id })}>
                <Icon size={14} /> {label}
              </button>
            );
          })}
        </div>
        <label>
          What happened
          <input
            autoFocus={!moment}
            required
            value={f.title}
            maxLength={FIELD_MAX.title}
            placeholder="e.g. Lost first tooth, or Weighs 42 lb #vet"
            onChange={(e) => set({ title: e.target.value })}
          />
        </label>
        <label>
          Date
          <input type="date" required min="1800-01-01" max="2199-12-31" value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="inline">
          <input type="checkbox" checked={f.repeats === 'yearly'} onChange={(e) => set({ repeats: e.target.checked ? 'yearly' : null })} />
          Repeats every year (birthday, anniversary)
        </label>
        <div className="moment-field" role="group" aria-label="Who it's about">
          <span className="moment-label">Who it's about</span>
          <div className="people-picker">
            {choices.map((p) => {
              const on = f.people.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  className={`person ${on ? 'on' : ''}`}
                  aria-pressed={on}
                  onClick={() => set({ people: on ? f.people.filter((x) => x !== p) : [...f.people, p] })}
                >
                  {personName(space, p)}
                </button>
              );
            })}
            <span className="person-new">
              <input
                value={newPerson}
                maxLength={60}
                placeholder="Add a name"
                aria-label="Add a person or pet"
                onChange={(e) => setNewPerson(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newPerson.trim()) {
                    e.preventDefault();
                    addTyped();
                  }
                }}
              />
              {newPerson.trim() && (
                <button type="button" aria-label={`Add ${newPerson.trim()}`} onClick={addTyped}>
                  <Plus size={14} />
                </button>
              )}
            </span>
          </div>
        </div>
        <div className="moment-field">
          <span className="moment-label">Tags</span>
          <TagEditor tags={f.tags} suggestions={allTags} onChange={(tags) => set({ tags })} />
        </div>
        <label>
          Details
          <textarea
            rows={3}
            value={f.details ?? ''}
            maxLength={FIELD_MAX.details}
            placeholder="Anything you'll want to remember"
            onChange={(e) => set({ details: e.target.value || null })}
          />
        </label>
        {error && (
          <p className="moment-error" role="alert">
            {error}
          </p>
        )}
        <div className="task-actions">
          <button className="primary" disabled={busy || !f.title.trim() || !f.date}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={close}>
            Cancel
          </button>
          {moment && (
            <button
              type="button"
              className="danger ghost moment-delete"
              disabled={busy}
              onClick={() => {
                if (confirm(`Delete "${moment.title}"?`)) void run(() => deleteMoment(moment.id, me.email));
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

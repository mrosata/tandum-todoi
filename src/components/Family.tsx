import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Check, ChevronDown, Copy, LogOut, Plus, RefreshCw, Settings, Share2, ShieldCheck, Ticket, UserPlus, X } from 'lucide-react';
import { useIsAdmin } from '../lib/admin';
import { hasUnseenChanges } from '../docs/seen';
import { client, createFamily, inviteLink, joinFamily, newInviteCode, type Me, type Space } from '../lib/data';
import { familyMembers } from '../lib/people';
import { Avatar } from './Comments';

export type FamilyDialog = 'invite' | 'create' | 'join' | null;

/** Avatar button in the header: switch families, invite, create, join, sign out. */
export function FamilySwitcher({
  me,
  space,
  spaces,
  onSwitch,
  onDialog,
  onSettings,
  onSignOut,
}: {
  me: Me;
  space: Space;
  spaces: Space[];
  onSwitch: (id: string) => void;
  onDialog: (d: FamilyDialog) => void;
  onSettings: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const admin = useIsAdmin();

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  // A long family list scrolls on its own; start it at the family you're in.
  useEffect(() => {
    if (open) listRef.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  const act = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const sorted = [...spaces].sort((a, b) => a.name.localeCompare(b.name));
  const whatsNew = hasUnseenChanges();

  return (
    <div className="switcher" ref={ref}>
      <button
        className="switcher-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${space.name}. Switch family or account`}
        onClick={() => setOpen(!open)}
      >
        <span className="switcher-family">{space.name}</span>
        <ChevronDown size={14} className="switcher-chev" />
        <span className="switcher-avatar">
          <Avatar email={me.email} name={me.name || me.email} size={30} />
          {whatsNew && <span className="switcher-dot" aria-label="What's new" />}
        </span>
      </button>
      {open && (
        <div className="menu switcher-menu" role="menu">
          <div className="switcher-me">
            <Avatar email={me.email} name={me.name || me.email} size={36} />
            <div>
              <strong>{me.name || me.email.split('@')[0]}</strong>
              <span>{me.email}</span>
            </div>
          </div>
          <div className="menu-label">Families</div>
          <div className="family-list" ref={listRef}>
            {sorted.map((s) => {
              const count = (s.memberEmails ?? []).filter(Boolean).length;
              return (
                <button key={s.id} role="menuitemradio" aria-checked={s.id === space.id} onClick={act(() => onSwitch(s.id))}>
                  <span className="family-dot" aria-hidden>
                    {s.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="family-name">
                    {s.name}
                    <small>
                      {count} member{count === 1 ? '' : 's'}
                    </small>
                  </span>
                  {s.id === space.id && <Check size={15} className="menu-check" />}
                </button>
              );
            })}
          </div>
          <div className="menu-sep" />
          <button role="menuitem" onClick={act(() => onDialog('invite'))}>
            <UserPlus size={16} /> Invite to {space.name}
          </button>
          <button role="menuitem" onClick={act(() => onDialog('create'))}>
            <Plus size={16} /> New family
          </button>
          <button role="menuitem" onClick={act(() => onDialog('join'))}>
            <Ticket size={16} /> Join with a code
          </button>
          <div className="menu-sep" />
          <a role="menuitem" className="menu-link" href={whatsNew ? '/docs#changelog' : '/docs'}>
            <BookOpen size={16} /> Guide & what's new
            {whatsNew && <span className="new-pill">New</span>}
          </a>
          {admin && (
            <a role="menuitem" className="menu-link" href="/admin">
              <ShieldCheck size={16} /> Admin console
            </a>
          )}
          <button role="menuitem" onClick={act(onSettings)}>
            <Settings size={16} /> Settings
          </button>
          <button role="menuitem" onClick={act(onSignOut)}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <h3>{title}</h3>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function InviteDialog({ space, onClose, onError }: { space: Space; onClose: () => void; onError: (m: string) => void }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const code = space.inviteCode;
  const link = code ? inviteLink(code) : '';
  const members = familyMembers(space);

  async function newCode() {
    setBusy(true);
    const { errors } = await client.models.Space.update({ id: space.id, inviteCode: newInviteCode() });
    setBusy(false);
    if (errors?.length) onError(errors[0].message);
  }

  // First time: make a code so there's a link to share.
  useEffect(() => {
    if (!code) void newCode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  async function share() {
    const text = `Join "${space.name}" on Tandem, our shared to-do list:`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join me on Tandem', text, url: link });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    await copy();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onError('Could not copy. Select the link and copy it manually.');
    }
  }

  return (
    <Dialog title={`Invite to ${space.name}`} onClose={onClose}>
      <p className="muted">
        Send this link. When they open it and sign in (or create an account), they join {space.name}. Families are private:
        only people with the link or code can join.
      </p>
      <div className="invite-link">
        <input readOnly value={link || 'Creating link…'} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
      </div>
      <div className="task-actions">
        <button className="primary" disabled={!link} onClick={() => void share()}>
          <Share2 size={15} /> Share link
        </button>
        <button disabled={!link} onClick={() => void copy()}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {code && (
        <p className="muted invite-code">
          Or they can enter the code <code className="code">{code}</code> under <em>Join with a code</em>.{' '}
          <button className="link small" disabled={busy} onClick={() => void newCode()}>
            <RefreshCw size={12} /> New link
          </button>{' '}
          (the old link stops working)
        </p>
      )}
      <div className="menu-label">Members</div>
      <ul className="member-list">
        {members.map((m) => (
          <li key={m.email}>
            <Avatar email={m.email} name={m.name} size={26} />
            <span>
              {m.name}
              <small>{m.email}</small>
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

export function CreateFamilyDialog({
  me,
  onCreated,
  onClose,
  onError,
}: {
  me: Me;
  onCreated: (id: string) => void;
  onClose: () => void;
  onError: (m: string) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="New family" onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          createFamily(me, name)
            .then(onCreated)
            .catch((err) => onError((err as Error).message))
            .finally(() => setBusy(false));
        }}
      >
        <p className="muted">A private list you can share with other people. You can switch between families any time.</p>
        <label>
          Name
          <input autoFocus value={name} maxLength={60} placeholder="e.g. Rosata Family, Mom & Dad" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="task-actions">
          <button className="primary" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create family'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function JoinFamilyDialog({
  me,
  onJoined,
  onClose,
  onError,
}: {
  me: Me;
  onJoined: (id: string) => void;
  onClose: () => void;
  onError: (m: string) => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Join a family" onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          joinFamily(code, me.email)
            .then(onJoined)
            .catch((err) => onError((err as Error).message))
            .finally(() => setBusy(false));
        }}
      >
        <p className="muted">Ask someone in the family for their invite code (it's in their invite screen), or just open their invite link.</p>
        <label>
          Invite code
          <input
            autoFocus
            value={code}
            placeholder="e.g. 7KQ2MXPA"
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          />
        </label>
        <div className="task-actions">
          <button className="primary" disabled={busy || code.length < 6}>
            {busy ? 'Joining…' : 'Join'}
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

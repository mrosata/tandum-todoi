import { useState } from 'react';
import { BookOpen, LogOut, ShieldCheck, UserPlus } from 'lucide-react';
import { useIsAdmin } from '../lib/admin';
import { client, leaveFamily, setMyProfile, type Me, type Space } from '../lib/data';
import { familyMembers } from '../lib/people';
import { Avatar } from './Comments';
import type { Settings } from '../lib/settings';
import type { usePush } from '../lib/push';
import { ConnectClaude } from './ConnectClaude';
import { NotificationSettings } from './Notifications';

interface Props {
  me: Me;
  space: Space;
  spaces: Space[];
  settings: Settings;
  onSettings: (s: Settings) => void;
  onSwitchSpace: (id: string) => void;
  onSignOut: () => void;
  onInvite: () => void;
  push: ReturnType<typeof usePush>;
  onError: (m: string) => void;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SettingsView({ me, space, spaces, settings, onSettings, onSwitchSpace, onSignOut, onInvite, push, onError }: Props) {
  const [leaving, setLeaving] = useState(false);
  const admin = useIsAdmin();
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onSettings({ ...settings, [k]: v });

  async function leave() {
    if (!confirm(`Leave "${space.name}"? You'll lose access to its tasks and comments until someone invites you again.`)) return;
    setLeaving(true);
    try {
      await leaveFamily(space.id, me.email);
      const next = spaces.find((s) => s.id !== space.id);
      if (next) onSwitchSpace(next.id);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLeaving(false);
    }
  }

  return (
    <section className="settings">
      <div className="card">
        <h3>Family</h3>
        <label>
          Family name
          <input
            key={space.id}
            defaultValue={space.name}
            maxLength={60}
            onBlur={(e) =>
              e.target.value.trim() &&
              e.target.value.trim() !== space.name &&
              void client.models.Space.update({ id: space.id, name: e.target.value.trim() })
            }
          />
        </label>
        <div className="menu-label">Members</div>
        <ul className="member-list">
          {familyMembers(space).map((m) => (
            <li key={m.email}>
              <Avatar email={m.email} name={m.name} size={26} />
              <span>
                {m.email === me.email ? `${m.name} (you)` : m.name}
                <small>{m.email}</small>
              </span>
            </li>
          ))}
        </ul>
        <div className="task-actions">
          <button className="primary" onClick={onInvite}>
            <UserPlus size={15} /> Invite someone
          </button>
          {spaces.length > 1 && (
            <button className="danger ghost" disabled={leaving} onClick={() => void leave()}>
              <LogOut size={15} /> {leaving ? 'Leaving…' : 'Leave family'}
            </button>
          )}
        </div>
        <p className="muted">
          Families are private. Switch between them, create a new one, or join with a code from the menu under your picture at the
          top.
        </p>
      </div>

      <div className="card">
        <h3>You</h3>
        <label>
          Your name
          <input
            defaultValue={me.name}
            maxLength={60}
            placeholder="How others see you in comments and mentions"
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== me.name) {
                void Promise.all(spaces.map((sp) => setMyProfile(sp, me.email, v))).catch((err) => onError(err.message));
              }
            }}
          />
        </label>
        <p className="muted">
          Signed in as {me.email} · <a href="/privacy">Privacy policy</a>
        </p>
      </div>

      <NotificationSettings push={push} onError={onError} />

      <ConnectClaude onError={onError} />

      <div className="card help-card">
        <BookOpen size={20} />
        <div>
          <h3>Guide & what's new</h3>
          <p className="muted">How everything in Tandem works, and a list of new features.</p>
        </div>
        <a className="button-link" href="/docs">
          Open guide
        </a>
      </div>

      {admin && (
        <div className="card help-card">
          <ShieldCheck size={20} />
          <div>
            <h3>Admin console</h3>
            <p className="muted">See every family, task and comment, including deleted ones, and restore or remove them.</p>
          </div>
          <a className="button-link" href="/admin">
            Open console
          </a>
        </div>
      )}

      <div className="card">
        <h3>Tasks (this device)</h3>
        <label>
          Open the Tasks tab on
          <select value={settings.defaultView} onChange={(e) => set('defaultView', e.target.value as Settings['defaultView'])}>
            <option value="all">All</option>
            <option value="today">Today</option>
            <option value="mine">Mine</option>
          </select>
        </label>
      </div>

      <div className="card">
        <h3>Scheduling (this device)</h3>
        <div className="fields">
          <label>
            Start hour
            <input type="number" min={0} max={23} value={settings.startHour} onChange={(e) => set('startHour', Number(e.target.value))} />
          </label>
          <label>
            End hour
            <input type="number" min={1} max={24} value={settings.endHour} onChange={(e) => set('endHour', Number(e.target.value))} />
          </label>
          <label>
            Days ahead
            <input type="number" min={1} max={30} value={settings.horizonDays} onChange={(e) => set('horizonDays', Number(e.target.value))} />
          </label>
          <label>
            Default minutes
            <input type="number" min={5} step={5} value={settings.defaultDurationMin} onChange={(e) => set('defaultDurationMin', Number(e.target.value))} />
          </label>
          <label>
            Gap between
            <input type="number" min={0} step={5} value={settings.bufferMin} onChange={(e) => set('bufferMin', Number(e.target.value))} />
          </label>
          <label>
            Schedule
            <select value={settings.scheduleScope} onChange={(e) => set('scheduleScope', e.target.value as Settings['scheduleScope'])}>
              <option value="mine">Tasks assigned to me</option>
              <option value="mineAndUnassigned">Mine + unassigned</option>
              <option value="all">Everything</option>
            </select>
          </label>
        </div>
        <div className="days">
          {DAYS.map((d, i) => (
            <label key={d} className="inline">
              <input
                type="checkbox"
                checked={settings.workDays.includes(i)}
                onChange={(e) =>
                  set('workDays', e.target.checked ? [...settings.workDays, i].sort() : settings.workDays.filter((x) => x !== i))
                }
              />
              {d}
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <button onClick={onSignOut}>
          <LogOut size={15} /> Sign out
        </button>
      </div>
    </section>
  );
}

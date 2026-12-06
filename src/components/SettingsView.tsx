import { useState } from 'react';
import { client, newInviteCode, type Me, type Space } from '../lib/data';
import type { Settings } from '../lib/settings';
import type { usePush } from '../lib/push';
import { NotificationSettings } from './Notifications';

interface Props {
  me: Me;
  space: Space;
  spaces: Space[];
  settings: Settings;
  onSettings: (s: Settings) => void;
  onSwitchSpace: (id: string) => void;
  onSignOut: () => void;
  push: ReturnType<typeof usePush>;
  onError: (m: string) => void;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SettingsView({ me, space, spaces, settings, onSettings, onSwitchSpace, onSignOut, push, onError }: Props) {
  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onSettings({ ...settings, [k]: v });

  async function makeInvite() {
    const { errors } = await client.models.Space.update({ id: space.id, inviteCode: newInviteCode() });
    if (errors?.length) onError(errors[0].message);
  }

  async function join() {
    setJoining(true);
    try {
      const { data, errors } = await client.mutations.joinSpace({ code, email: me.email });
      if (errors?.length) throw new Error(errors[0].message);
      setCode('');
      if (data) onSwitchSpace(data);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setJoining(false);
    }
  }

  return (
    <section className="settings">
      <div className="card">
        <h3>Sharing</h3>
        <label>
          Space name
          <input
            defaultValue={space.name}
            onBlur={(e) =>
              e.target.value.trim() &&
              void client.models.Space.update({ id: space.id, name: e.target.value.trim() })
            }
          />
        </label>
        <p className="muted">Members: {(space.memberEmails ?? []).filter(Boolean).join(', ') || me.email}</p>
        {space.inviteCode ? (
          <p>
            Invite code: <code className="code">{space.inviteCode}</code>{' '}
            <button className="link" onClick={() => void makeInvite()}>
              New code
            </button>
            <br />
            <span className="muted">The other person signs in, opens Settings, and enters this code.</span>
          </p>
        ) : (
          <button onClick={() => void makeInvite()}>Create invite code</button>
        )}
        <div className="join">
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Have a code? Enter it" />
          <button disabled={joining || code.trim().length < 6} onClick={() => void join()}>
            {joining ? 'Joining…' : 'Join'}
          </button>
        </div>
        {spaces.length > 1 && (
          <label>
            Active space
            <select value={space.id} onChange={(e) => onSwitchSpace(e.target.value)}>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <NotificationSettings push={push} onError={onError} />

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
        <p className="muted">Signed in as {me.email}</p>
        <button onClick={onSignOut}>Sign out</button>
      </div>
    </section>
  );
}

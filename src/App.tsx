import { useEffect, useRef, useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import { fetchUserAttributes, getCurrentUser } from 'aws-amplify/auth';
import '@aws-amplify/ui-react/styles.css';
import { CalendarDays, Check, ListChecks, Settings as SettingsIcon, Sparkles, type LucideIcon } from 'lucide-react';
import { client, useSpaces, useTasks, type Me } from './lib/data';
import { loadSettings, saveSettings, type Settings } from './lib/settings';
import { Capture } from './components/Capture';
import { TaskList } from './components/TaskList';
import { PlanView } from './components/PlanView';
import { AskView } from './components/AskView';
import { SettingsView } from './components/SettingsView';

type Tab = 'tasks' | 'plan' | 'ask' | 'settings';
const ACTIVE_KEY = 'tandem.activeSpace';

export default function App() {
  return (
    <Authenticator loginMechanisms={['email']} signUpAttributes={['email']} socialProviders={['google']}>
      {({ signOut }) => <Shell onSignOut={() => signOut?.()} />}
    </Authenticator>
  );
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>('tasks');
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(ACTIVE_KEY));
  const { spaces, loaded } = useSpaces();
  const creating = useRef(false);

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      const attrs = await fetchUserAttributes();
      setMe({ owner: `${u.userId}::${u.username}`, email: (attrs.email ?? '').toLowerCase() });
    })();
  }, []);

  // First sign-in: give the user their own space.
  useEffect(() => {
    if (!me || !loaded || spaces.length || creating.current) return;
    creating.current = true;
    void client.models.Space.create({ name: 'Home', members: [me.owner], memberEmails: [me.email] }).then(({ errors }) => {
      if (errors?.length) setError(errors[0].message);
    });
  }, [me, loaded, spaces.length]);

  const space = spaces.find((s) => s.id === activeId) ?? spaces[0];
  const tasks = useTasks(space?.id);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error]);

  function switchSpace(id: string) {
    setActiveId(id);
    localStorage.setItem(ACTIVE_KEY, id);
    setTab('tasks');
  }

  if (!me || !space) return <div className="loading">Loading…</div>;

  return (
    <div className="app">
      <header>
        <h1>
          <span className="logo" aria-hidden>
            <Check size={15} strokeWidth={3} />
          </span>
          Tandem <span className="space-name">{space.name}</span>
        </h1>
        <span className="date-label">
          {new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
        </span>
      </header>

      <main>
        {tab === 'tasks' && (
          <>
            <Capture space={space} onError={setError} />
            <TaskList tasks={tasks} space={space} me={me} onError={setError} />
          </>
        )}
        {tab === 'plan' && <PlanView tasks={tasks} me={me} settings={settings} onError={setError} />}
        {tab === 'ask' && <AskView tasks={tasks} onError={setError} />}
        {tab === 'settings' && (
          <SettingsView
            me={me}
            space={space}
            spaces={spaces}
            settings={settings}
            onSettings={(s) => {
              setSettings(s);
              saveSettings(s);
            }}
            onSwitchSpace={switchSpace}
            onSignOut={onSignOut}
            onError={setError}
          />
        )}
      </main>

      {error && (
        <div className="toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <nav className="tabs">
        {(
          [
            ['tasks', ListChecks, 'Tasks'],
            ['plan', CalendarDays, 'Plan'],
            ['ask', Sparkles, 'Ask'],
            ['settings', SettingsIcon, 'Settings'],
          ] as [Tab, LucideIcon, string][]
        ).map(([id, Icon, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <Icon size={21} strokeWidth={1.9} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

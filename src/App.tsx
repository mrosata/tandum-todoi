import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import { fetchUserAttributes, getCurrentUser } from 'aws-amplify/auth';
import '@aws-amplify/ui-react/styles.css';
import { CalendarDays, Check, ListChecks, MessagesSquare, Settings as SettingsIcon, Sparkles, type LucideIcon } from 'lucide-react';
import { client, displayName, useComments, useSpaces, useTasks, type Me } from './lib/data';
import { ensureFeedBaseline, isUnread, useSeen } from './lib/seen';
import { FeedView } from './components/FeedView';
import { disablePush, usePush } from './lib/push';
import { loadSettings, saveSettings, type Settings } from './lib/settings';
import { Capture } from './components/Capture';
import { TaskList } from './components/TaskList';
import { PlanView } from './components/PlanView';
import { AskView } from './components/AskView';
import { SettingsView } from './components/SettingsView';

type Tab = 'tasks' | 'feed' | 'plan' | 'ask' | 'settings';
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
  const [notice, setNotice] = useState<string | null>(null);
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
  const comments = useComments(space?.id);
  const seen = useSeen();
  const [focusId, setFocusId] = useState<string | null>(null);
  const clearFocus = useCallback(() => setFocusId(null), []);
  const push = usePush(me?.email ?? '');

  // Arriving from a notification: /?task=<id> on a cold start, or a message from the service worker.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('task');
    if (fromUrl) {
      setFocusId(fromUrl);
      setTab('tasks');
      history.replaceState(null, '', location.pathname);
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-task' && typeof e.data.taskId === 'string') {
        setFocusId(e.data.taskId);
        setTab('tasks');
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, []);

  const unreadCount = useMemo(
    () => (me ? comments.filter((c) => isUnread(c, seen, me.email)).length : 0),
    [comments, seen, me],
  );

  useEffect(() => {
    if (space) ensureFeedBaseline(space.id);
  }, [space]);

  // Badge on the installed app icon, where the platform supports it.
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unreadCount) void nav.setAppBadge?.(unreadCount).catch(() => {});
    else void nav.clearAppBadge?.().catch(() => {});
  }, [unreadCount]);

  // A quiet heads-up when someone comments while you're elsewhere in the app.
  const lastCount = useRef(0);
  useEffect(() => {
    const newest = comments.at(-1);
    if (
      tab !== 'feed' &&
      me &&
      comments.length > lastCount.current &&
      lastCount.current > 0 &&
      newest &&
      isUnread(newest, seen, me.email)
    ) {
      const task = tasks.find((t) => t.id === newest.taskId);
      setNotice(`${displayName(newest.authorEmail)} commented${task ? ` on "${task.title}"` : ''}`);
    }
    lastCount.current = comments.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments.length]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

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
            <TaskList
              tasks={tasks}
              comments={comments}
              space={space}
              me={me}
              focusId={focusId}
              onFocusHandled={clearFocus}
              onError={setError}
            />
          </>
        )}
        {tab === 'feed' && (
          <FeedView
            space={space}
            tasks={tasks}
            comments={comments}
            me={me}
            push={push}
            onOpenTask={(id) => {
              setFocusId(id);
              setTab('tasks');
            }}
            onError={setError}
          />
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
            onSignOut={() => {
              // Stop this device getting the previous person's notifications.
              void disablePush()
                .catch(() => {})
                .finally(onSignOut);
            }}
            push={push}
            onError={setError}
          />
        )}
      </main>

      {notice && !error && (
        <button
          className="toast notice"
          onClick={() => {
            setNotice(null);
            setTab('feed');
          }}
        >
          {notice}
        </button>
      )}
      {error && (
        <div className="toast" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <nav className="tabs">
        {(
          [
            ['tasks', ListChecks, 'Tasks'],
            ['feed', MessagesSquare, 'Feed'],
            ['plan', CalendarDays, 'Plan'],
            ['ask', Sparkles, 'Ask'],
            ['settings', SettingsIcon, 'Settings'],
          ] as [Tab, LucideIcon, string][]
        ).map(([id, Icon, label]) => (
          <button key={id} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <span className="tab-icon">
              <Icon size={21} strokeWidth={1.9} />
              {id === 'feed' && unreadCount > 0 && (
                <span className="badge" aria-label={`${unreadCount} unread`}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

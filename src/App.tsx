import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import { AuthPage } from './components/AuthPage';
import { fetchUserAttributes, getCurrentUser, signOut as amplifySignOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import '@aws-amplify/ui-react/styles.css';
import { BookHeart, CalendarDays, ListChecks, MessagesSquare, Settings as SettingsIcon, Sparkles, type LucideIcon } from 'lucide-react';
import {
  createFamily,
  forgetLocalData,
  joinFamily,
  rememberedMe,
  rememberMe,
  sendUnsent,
  setMyProfile,
  useComments,
  useSpaces,
  useTasks,
  type Me,
} from './lib/data';
import { savesDone, stuckSaves } from './lib/live';
import { clearOutbox } from './lib/outbox';
import { memberName, parseProfiles } from './lib/people';
import { CreateFamilyDialog, FamilySwitcher, InviteDialog, JoinFamilyDialog, type FamilyDialog } from './components/Family';
import { ensureFeedBaseline, isUnread, useSeen } from './lib/seen';
import { FeedView } from './components/FeedView';
import { disablePush, usePush } from './lib/push';
import { loadSettings, saveSettings, type Settings } from './lib/settings';
import { Capture } from './components/Capture';
import { TaskList } from './components/TaskList';
import { MomentsView } from './components/MomentsView';
import { PlanView } from './components/PlanView';
import { AskView } from './components/AskView';
import { SettingsView } from './components/SettingsView';
import { BrandMark } from './components/BrandMark';

type Tab = 'tasks' | 'feed' | 'moments' | 'plan' | 'ask' | 'settings';
const ACTIVE_KEY = 'tandem.activeSpace';
const PENDING_JOIN_KEY = 'tandem.pendingJoin';

const Docs = lazy(() => import('./components/Docs'));
const LegalPage = lazy(() => import('./components/LegalPage'));
const AdminConsole = lazy(() => import('./components/Admin'));

/**
 * A failed Google sign-in comes back as an error on the redirect (Cognito puts it in the URL, and
 * Amplify reports it on the auth Hub). Catch both from the first moment, so the sign-in page can say
 * what went wrong instead of waiting forever.
 */
let redirectError: string | null = new URLSearchParams(location.search).get('error_description');
const redirectErrorListeners = new Set<() => void>();
Hub.listen('auth', ({ payload }) => {
  if (payload.event === 'signInWithRedirect_failure') {
    redirectError = (payload as { data?: { message?: string } }).data?.message || redirectError || 'Sign-in failed';
    redirectErrorListeners.forEach((fn) => fn());
  }
});
function useRedirectError(): string | null {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    redirectErrorListeners.add(fn);
    return () => void redirectErrorListeners.delete(fn);
  }, []);
  return redirectError;
}

export default function App() {
  // The guide is public, so it's reachable from the sign-in page.
  const path = location.pathname.replace(/\/+$/, '');
  if (path === '/privacy') {
    return (
      <Suspense fallback={<div className="loading">Loading…</div>}>
        <LegalPage />
      </Suspense>
    );
  }
  if (path === '/docs') {
    return (
      <Suspense fallback={<div className="loading">Loading guide…</div>}>
        <Docs />
      </Suspense>
    );
  }
  return (
    <Authenticator.Provider>
      <Gate />
    </Authenticator.Provider>
  );
}

function Gate() {
  const { authStatus } = useAuthenticator((c) => [c.authStatus]);
  const signInError = useRedirectError();
  const [signingOut, setSigningOut] = useState(false);
  // Someone was signed in here last time: open with what this device last saw while that's being checked.
  const [returning] = useState(() => !!rememberedMe());
  useEffect(() => {
    if (authStatus === 'unauthenticated') forgetLocalData();
  }, [authStatus]);
  // Show it's happening at once, then always end on the start page, whether or not Cognito's
  // logout redirect (used for Google accounts) takes over first.
  const signOutNow = (before: Promise<unknown>) => {
    setSigningOut(true);
    void before
      .catch(() => {})
      .then(() => amplifySignOut())
      .catch((e) => console.error('sign out', e))
      .finally(() => {
        forgetLocalData();
        clearOutbox();
        location.assign('/');
      });
  };
  if (signInError && authStatus !== 'authenticated') {
    return (
      <div className="loading">
        <div className="card sign-in-error">
          <h3>Sign-in didn't finish</h3>
          <p className="muted">{signInError}</p>
          <a className="button-link" href="/">
            Try again
          </a>
        </div>
      </div>
    );
  }
  const admin = location.pathname.replace(/\/+$/, '') === '/admin';
  if (authStatus === 'configuring' && (admin || !returning)) return <div className="loading">Loading…</div>;
  if (authStatus === 'unauthenticated') return <AuthPage invited={!!localStorage.getItem(PENDING_JOIN_KEY)} />;
  if (signingOut) return <div className="loading">Signing out…</div>;
  if (admin) {
    return (
      <Suspense fallback={<div className="loading">Loading admin console…</div>}>
        <AdminConsole />
      </Suspense>
    );
  }
  return <Shell onSignOut={signOutNow} />;
}

function Shell({ onSignOut }: { onSignOut: (before: Promise<unknown>) => void }) {
  const [me, setMe] = useState<Me | null>(rememberedMe);
  const [tab, setTab] = useState<Tab>('tasks');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(ACTIVE_KEY));
  const { spaces, loaded } = useSpaces(me?.owner, me?.email);
  const creating = useRef(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const u = await getCurrentUser();
        const attrs = await fetchUserAttributes();
        if (stopped) return;
        const next: Me = {
          owner: `${u.userId}::${u.username}`,
          email: (attrs.email ?? '').toLowerCase(),
          name: (attrs.name ?? attrs.given_name ?? '').trim(),
        };
        const last = rememberedMe();
        if (last && last.owner !== next.owner) forgetLocalData(); // a different account
        rememberMe(next);
        setMe((cur) => (cur && cur.owner === next.owner && cur.email === next.email && cur.name === next.name ? cur : next));
      } catch (e) {
        console.error(e);
        if (!stopped) timer = setTimeout(() => void load(), 4000);
      }
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  // Changes that hadn't been sent when the app was last closed: show them again, and send them.
  const owner = me?.owner;
  useEffect(() => {
    if (!owner) return;
    void sendUnsent(owner).then((refused) => {
      if (refused) setError(`${refused === 1 ? 'A change' : `${refused} changes`} from last time couldn't be saved.`);
    });
  }, [owner]);
  const stuck = useSyncExternalStore(stuckSaves.subscribe, stuckSaves.getSnapshot);

  const [dialog, setDialog] = useState<FamilyDialog>(null);
  const [joining, setJoining] = useState(() => !!localStorage.getItem(PENDING_JOIN_KEY));

  // Arrived through an invite link: join that family first.
  useEffect(() => {
    const code = localStorage.getItem(PENDING_JOIN_KEY);
    if (!me || !code) return;
    localStorage.removeItem(PENDING_JOIN_KEY);
    joinFamily(code, me.email)
      .then((id) => {
        switchSpace(id);
        setNotice('You joined the family 🎉');
      })
      .catch((e) => setError(`Couldn't join with that invite: ${(e as Error).message}`))
      .finally(() => setJoining(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  // First sign-in without an invite: give the user their own private family.
  useEffect(() => {
    if (!me || !loaded || joining || spaces.length || creating.current) return;
    creating.current = true;
    const first = me.name.split(/\s+/)[0];
    createFamily(me, first ? `${first}'s family` : 'Home').catch((e) => setError((e as Error).message));
  }, [me, loaded, joining, spaces.length]);

  // Use the name saved on any family (set in Settings) over the account name.
  const savedName = useMemo(() => {
    if (!me) return '';
    for (const s of spaces) {
      const n = parseProfiles(s)[me.email]?.name?.trim();
      if (n) return n;
    }
    return '';
  }, [spaces, me]);
  const meNamed = useMemo(() => (me ? { ...me, name: savedName || me.name } : null), [me, savedName]);

  // Make sure every family knows this person's name.
  useEffect(() => {
    if (!meNamed?.name) return;
    for (const s of spaces) {
      if (!parseProfiles(s)[meNamed.email]?.name) void setMyProfile(s, meNamed.email, meNamed.name).catch(() => {});
    }
  }, [spaces, meNamed]);

  const space = spaces.find((s) => s.id === activeId) ?? spaces[0];
  const tasks = useTasks(space?.id);
  const { comments, synced: commentsSynced } = useComments(space?.id);
  const seen = useSeen();
  const [focusId, setFocusId] = useState<string | null>(null);
  const clearFocus = useCallback(() => setFocusId(null), []);
  const push = usePush(me?.email ?? '');

  // Arriving from a notification: /?task=<id> on a cold start, or a message from the service worker.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('task');
    if (fromUrl) {
      openFromNotification(fromUrl, params.get('space'));
      history.replaceState(null, '', location.pathname);
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-task' && typeof e.data.taskId === 'string') {
        openFromNotification(e.data.taskId, typeof e.data.spaceId === 'string' ? e.data.spaceId : null);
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
  const countedSpace = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Catching up after opening the app or switching family isn't news.
    if (!commentsSynced || countedSpace.current !== space?.id) {
      countedSpace.current = commentsSynced ? space?.id : undefined;
      lastCount.current = comments.length;
      return;
    }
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
      const mentioned = (newest.mentions ?? []).some((m) => m?.toLowerCase() === me.email);
      setNotice(
        `${memberName(space, newest.authorEmail)} ${mentioned ? 'mentioned you' : 'commented'}${task ? ` on "${task.title}"` : ''}`,
      );
    }
    lastCount.current = comments.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments.length, commentsSynced, space?.id]);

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

  function openFromNotification(taskId: string, spaceId: string | null) {
    if (spaceId) {
      setActiveId(spaceId);
      localStorage.setItem(ACTIVE_KEY, spaceId);
    }
    setFocusId(taskId);
    setTab('tasks');
  }

  const signOut = () => {
    if (stuck && !confirm(`${stuck === 1 ? "1 change hasn't" : `${stuck} changes haven't`} been saved yet and will be lost. Sign out anyway?`)) return;
    // Finish saving, and stop this device getting the previous person's notifications, but don't hold up signing out for long.
    onSignOut(Promise.race([Promise.all([savesDone(), disablePush().catch(() => {})]), new Promise((r) => setTimeout(r, 3000))]));
  };

  if (!meNamed || !space) return <div className="loading">{joining ? 'Joining your family…' : 'Loading…'}</div>;
  const me2 = meNamed;

  return (
    <div className="app">
      <header>
        <h1>
          <BrandMark size={26} />
          Tandem
        </h1>
        <FamilySwitcher
          me={me2}
          space={space}
          spaces={spaces}
          onSwitch={switchSpace}
          onDialog={setDialog}
          onSettings={() => setTab('settings')}
          onSignOut={signOut}
        />
      </header>
      {stuck > 0 && (
        <div className="stuck" role="status">
          Waiting for a connection. {stuck === 1 ? '1 change' : `${stuck} changes`} will save when you're back online.
        </div>
      )}

      {dialog === 'invite' && <InviteDialog space={space} onClose={() => setDialog(null)} onError={setError} />}
      {dialog === 'create' && (
        <CreateFamilyDialog
          me={me2}
          onClose={() => setDialog(null)}
          onError={setError}
          onCreated={(id) => {
            setDialog(null);
            switchSpace(id);
          }}
        />
      )}
      {dialog === 'join' && (
        <JoinFamilyDialog
          me={me2}
          onClose={() => setDialog(null)}
          onError={setError}
          onJoined={(id) => {
            setDialog(null);
            switchSpace(id);
            setNotice('You joined the family 🎉');
          }}
        />
      )}

      <main>
        {tab === 'tasks' && (
          <>
            <Capture space={space} onError={setError} />
            <TaskList
              tasks={tasks}
              comments={comments}
              space={space}
              me={me2}
              defaultView={settings.defaultView}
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
            me={me2}
            push={push}
            onOpenTask={(id) => {
              setFocusId(id);
              setTab('tasks');
            }}
            onError={setError}
          />
        )}
        {tab === 'moments' && <MomentsView key={space.id} space={space} me={me2} />}
        {tab === 'plan' && <PlanView tasks={tasks} me={me2} settings={settings} onError={setError} />}
        {tab === 'ask' && <AskView tasks={tasks} onError={setError} />}
        {tab === 'settings' && (
          <SettingsView
            me={me2}
            space={space}
            spaces={spaces}
            settings={settings}
            onSettings={(s) => {
              setSettings(s);
              saveSettings(s);
            }}
            onSwitchSpace={switchSpace}
            onSignOut={signOut}
            onInvite={() => setDialog('invite')}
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
            ['moments', BookHeart, 'Moments'],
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

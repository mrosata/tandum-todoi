import { useState } from 'react';
import { Bell, BellOff, X } from 'lucide-react';
import { testNotification, type usePush } from '../lib/push';

type Push = ReturnType<typeof usePush>;

/** Settings card: turn push notifications on or off for this device. */
export function NotificationSettings({ push, onError }: { push: Push; onError: (m: string) => void }) {
  const { status, busy } = push;
  const run = (fn: () => Promise<unknown>) => void fn().catch((e) => onError((e as Error).message));

  return (
    <div className="card">
      <h3>Notifications</h3>
      <p className="muted">Get a notification on this device when someone comments on a task.</p>
      {status === null && <p className="muted">Checking…</p>}
      {status === 'needs-install' && (
        <p className="hint">
          On iPhone and iPad, notifications only work from the installed app. In Safari, tap <strong>Share</strong> →{' '}
          <strong>Add to Home Screen</strong>, open Tandem from your Home Screen, then come back here.
        </p>
      )}
      {status === 'unsupported' && <p className="hint">This browser doesn't support notifications. Try Chrome, Edge, or the installed app.</p>}
      {status === 'blocked' && (
        <p className="hint">
          Notifications are blocked for Tandem. Allow them in your browser's site settings (or your phone's Settings → Notifications →
          Tandem), then reload.
        </p>
      )}
      {status === 'off' && (
        <button className="primary" disabled={busy} onClick={() => run(push.enable)}>
          <Bell size={15} /> {busy ? 'Turning on…' : 'Turn on notifications'}
        </button>
      )}
      {status === 'on' && (
        <div className="task-actions">
          <span className="ok notif-on">
            <Bell size={15} /> On for this device
          </span>
          <button disabled={busy} onClick={() => run(testNotification)}>
            Send a test
          </button>
          <button className="ghost" disabled={busy} onClick={() => run(push.disable)}>
            <BellOff size={15} /> Turn off
          </button>
        </div>
      )}
    </div>
  );
}

const DISMISS_KEY = 'tandem.pushPromptDismissed';

/** One-time nudge at the top of the Feed. */
export function NotificationPrompt({ push, onError }: { push: Push; onError: (m: string) => void }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1');
  if (dismissed || (push.status !== 'off' && push.status !== 'needs-install')) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  return (
    <div className="notif-prompt">
      <Bell size={18} className="notif-prompt-icon" />
      <div className="notif-prompt-text">
        <strong>Know when someone comments</strong>
        <span>
          {push.status === 'needs-install'
            ? 'Add Tandem to your Home Screen (Share → Add to Home Screen) to get notifications.'
            : 'Get a notification on this device, even when the app is closed.'}
        </span>
      </div>
      {push.status === 'off' && (
        <button
          className="primary"
          disabled={push.busy}
          onClick={() => void push.enable().catch((e) => onError((e as Error).message))}
        >
          Turn on
        </button>
      )}
      <button className="icon" aria-label="Dismiss" onClick={dismiss}>
        <X size={16} />
      </button>
    </div>
  );
}

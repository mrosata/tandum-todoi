import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { listen, speechSupported, type Listening } from '../lib/speech';

/**
 * Dictation button for any longer text field. onStart fires when listening begins
 * (capture the current text there); onText receives the whole transcript so far.
 */
export function MicButton({
  onStart,
  onText,
  onError,
  size = 16,
  className = 'icon',
}: {
  onStart?: () => void;
  onText: (transcript: string) => void;
  onError: (m: string) => void;
  size?: number;
  className?: string;
}) {
  const [on, setOn] = useState(false);
  const rec = useRef<Listening | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  if (!speechSupported()) return null;

  function toggle() {
    if (on) {
      rec.current?.stop();
      return;
    }
    onStart?.();
    rec.current = listen(
      onText,
      () => setOn(false),
      (m) => {
        onError(m);
        setOn(false);
      },
    );
    if (rec.current) setOn(true);
  }

  return (
    <button
      type="button"
      className={`${className} mic ${on ? 'recording' : ''}`}
      title={on ? 'Stop dictation' : 'Dictate'}
      aria-label={on ? 'Stop dictation' : 'Dictate'}
      aria-pressed={on}
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
    >
      {on ? <Square size={size - 4} fill="currentColor" /> : <Mic size={size} />}
    </button>
  );
}

/** Joins dictated text onto what was already typed. */
export function appendDictation(base: string, transcript: string): string {
  if (!transcript) return base;
  if (!base.trim()) return transcript;
  return /\s$/.test(base) ? base + transcript : `${base} ${transcript}`;
}

/** Free, in-browser speech-to-text (Chrome, Edge, Safari). No server or model cost. */

// Minimal typings; the Web Speech API is not in TypeScript's DOM lib.
interface SpeechResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechEvent {
  resultIndex: number;
  results: ArrayLike<SpeechResult>;
}
interface Recognizer {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognizerCtor = new () => Recognizer;

function ctor(): RecognizerCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const speechSupported = (): boolean => typeof window !== 'undefined' && !!ctor();

export interface Listening {
  stop(): void;
}

/** Starts listening. onText gets the full transcript so far (final + interim). */
export function listen(
  onText: (text: string) => void,
  onEnd: () => void,
  onError: (msg: string) => void,
): Listening | null {
  const C = ctor();
  if (!C) return null;
  const r = new C();
  r.continuous = true;
  r.interimResults = true;
  r.lang = navigator.language || 'en-US';
  let finalText = '';
  r.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) finalText += res[0].transcript + ' ';
      else interim += res[0].transcript;
    }
    onText((finalText + interim).trim());
  };
  r.onerror = (e) => onError(e.error === 'not-allowed' ? 'Microphone permission was denied.' : `Speech error: ${e.error}`);
  r.onend = onEnd;
  r.start();
  return { stop: () => r.stop() };
}

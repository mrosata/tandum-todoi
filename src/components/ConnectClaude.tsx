import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import outputs from '../../amplify_outputs.json';

/** Where this copy of Tandem answers Claude. Missing until a backend with the connector is deployed. */
const URL = (outputs as { custom?: { connectorUrl?: string } }).custom?.connectorUrl;

export function ConnectClaude({ onError }: { onError: (m: string) => void }) {
  const [copied, setCopied] = useState(false);
  if (!URL) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(URL!);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onError('Could not copy. Select the address and copy it manually.');
    }
  }

  return (
    <div className="card">
      <h3>Connect Claude</h3>
      <p className="muted">
        Let Claude list, add and check off your to-dos. In Claude, add a custom connector with this address, then sign in with your
        Tandem account. <a href="/docs#claude">How it works</a>
      </p>
      <input readOnly value={URL} aria-label="Connector address" onFocus={(e) => e.currentTarget.select()} />
      <div className="task-actions">
        <button onClick={() => void copy()}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy address'}
        </button>
      </div>
    </div>
  );
}

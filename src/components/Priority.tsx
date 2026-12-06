import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { PRIORITIES, priorityLabel, priorityOf, type PriorityLevel } from '../lib/priority';

/** Signal-strength style icon: 3 bars for high, 2 medium, 1 low, faint bars for very low. */
export function PriorityIcon({ level, size = 14 }: { level: number | null | undefined; size?: number }) {
  const p = priorityOf(level);
  const lit = p === 1 ? 3 : p === 2 ? 2 : p === 3 ? 1 : 0;
  return (
    <svg
      className={`prio-icon prio-${p}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-label={`${priorityLabel(p)} priority`}
      role="img"
    >
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={1.5 + i * 5}
          y={10 - i * 4}
          width={3.5}
          height={4.5 + i * 4}
          rx={1}
          className={i < lit ? 'bar on' : 'bar'}
        />
      ))}
    </svg>
  );
}

/** Segmented High / Medium / Low / Very low control. */
export function PriorityPicker({ value, onChange }: { value: number | null | undefined; onChange: (p: PriorityLevel) => void }) {
  const current = priorityOf(value);
  return (
    <div className="prio-picker" role="radiogroup" aria-label="Priority">
      {PRIORITIES.map((p) => (
        <button
          key={p.level}
          type="button"
          role="radio"
          aria-checked={current === p.level}
          className={current === p.level ? 'on' : ''}
          onClick={() => onChange(p.level)}
        >
          <PriorityIcon level={p.level} />
          <span>{p.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Compact icon button that opens a small menu. Used in task rows and the capture bar. */
export function PriorityMenu({
  value,
  onChange,
  showLabel = false,
}: {
  value: number | null | undefined;
  onChange: (p: PriorityLevel) => void;
  showLabel?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = priorityOf(value);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`prio-btn ${showLabel ? 'with-label' : ''}`}
        title={`${priorityLabel(current)} priority`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <PriorityIcon level={current} />
        {showLabel && <span>{priorityLabel(current)}</span>}
      </button>
      {open && (
        <div className="menu" role="menu">
          {PRIORITIES.map((p) => (
            <button
              key={p.level}
              type="button"
              role="menuitemradio"
              aria-checked={current === p.level}
              onClick={() => {
                onChange(p.level);
                setOpen(false);
              }}
            >
              <PriorityIcon level={p.level} />
              <span>{p.label}</span>
              {current === p.level && <Check size={14} className="menu-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

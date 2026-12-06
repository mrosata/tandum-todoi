import { useId, useState, type CSSProperties } from 'react';
import { Plus, X } from 'lucide-react';
import { normalizeTag, tagHue } from '../lib/tags';

export function TagChip({
  tag,
  onClick,
  onRemove,
  active,
}: {
  tag: string;
  onClick?: () => void;
  onRemove?: () => void;
  active?: boolean;
}) {
  const style = { '--tag-h': tagHue(tag) } as CSSProperties;
  return (
    <span className={`tag ${active ? 'active' : ''}`} style={style}>
      {onClick ? (
        <button
          type="button"
          className="tag-label"
          onClick={(e) => {
            e.stopPropagation();
            onClick();
          }}
        >
          #{tag}
        </button>
      ) : (
        <span className="tag-label">#{tag}</span>
      )}
      {onRemove && (
        <button
          type="button"
          className="tag-x"
          aria-label={`Remove tag ${tag}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X size={12} />
        </button>
      )}
    </span>
  );
}

/** Tag chips with a "+" button. Enter, comma or blur adds; Backspace on empty input removes the last tag. */
export function TagEditor({
  tags,
  suggestions,
  onChange,
}: {
  tags: string[];
  suggestions: string[];
  onChange: (tags: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const listId = useId();

  function commit(value: string, close: boolean) {
    const t = normalizeTag(value);
    if (t && !tags.includes(t)) onChange([...tags, t]);
    setDraft('');
    if (close) setAdding(false);
  }

  return (
    <div className="tag-editor">
      {tags.map((t) => (
        <TagChip key={t} tag={t} onRemove={() => onChange(tags.filter((x) => x !== t))} />
      ))}
      {adding ? (
        <>
          <input
            className="tag-input"
            autoFocus
            list={listId}
            value={draft}
            placeholder="tag"
            onChange={(e) => {
              const v = e.target.value;
              if (/[,\s]$/.test(v)) commit(v.replace(/[,\s]+$/, ''), false);
              else setDraft(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit(draft, false);
              } else if (e.key === 'Escape') {
                setDraft('');
                setAdding(false);
              } else if (e.key === 'Backspace' && !draft && tags.length) {
                onChange(tags.slice(0, -1));
              }
            }}
            onBlur={() => commit(draft, true)}
          />
          <datalist id={listId}>
            {suggestions
              .filter((s) => !tags.includes(s))
              .map((s) => (
                <option key={s} value={s} />
              ))}
          </datalist>
        </>
      ) : (
        <button type="button" className="tag-add" onClick={() => setAdding(true)}>
          <Plus size={13} /> Tag
        </button>
      )}
    </div>
  );
}

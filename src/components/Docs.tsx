import { useEffect, useMemo, useState } from 'react';
import { Marked } from 'marked';
import { ArrowLeft, ArrowRight, Check, Search, X } from 'lucide-react';
import { PAGES, type DocPage } from '../docs/content';
import { markChangesSeen } from '../docs/seen';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');

// The guide's Markdown is our own, checked into the repo, so rendering it as HTML is safe.
const marked = new Marked({
  gfm: true,
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${slugify(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    link({ href, tokens }) {
      const inner = this.parser.parseInline(tokens);
      const external = /^https?:/.test(href);
      return `<a href="${href}"${external ? ' target="_blank" rel="noopener"' : ''}>${inner}</a>`;
    },
  },
});

function currentSlug(): string {
  const s = location.hash.replace(/^#/, '');
  return PAGES.some((p) => p.slug === s) ? s : PAGES[0].slug;
}

function plain(md: string): string {
  return md
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*_>#|]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ');
}

function snippet(text: string, q: string): string {
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return text.slice(0, 120);
  const start = Math.max(0, i - 50);
  return `${start ? '…' : ''}${text.slice(start, i + q.length + 70).trim()}…`;
}

export default function Docs() {
  const [slug, setSlug] = useState(currentSlug);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onHash = () => {
      setSlug(currentSlug());
      setQuery('');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const page = PAGES.find((p) => p.slug === slug)!;
  const index = PAGES.indexOf(page);
  const html = useMemo(() => marked.parse(page.md) as string, [page]);

  useEffect(() => {
    document.title = `${page.title} · Tandem guide`;
  }, [page]);

  // Opening the guide clears the "What's new" dot in the app.
  useEffect(markChangesSeen, []);

  const groups = useMemo(() => {
    const map = new Map<string, DocPage[]>();
    for (const p of PAGES) map.set(p.group, [...(map.get(p.group) ?? []), p]);
    return [...map.entries()];
  }, []);

  const q = query.trim().toLowerCase();
  const results = useMemo(
    () =>
      q.length < 2
        ? []
        : PAGES.map((p) => ({ p, text: plain(p.md) }))
            .filter(({ p, text }) => p.title.toLowerCase().includes(q) || text.toLowerCase().includes(q))
            .map(({ p, text }) => ({ p, snip: snippet(text, q) })),
    [q],
  );

  return (
    <div className="docs">
      <header className="docs-top">
        <a className="docs-brand" href="/docs#welcome">
          <span className="logo" aria-hidden>
            <Check size={15} strokeWidth={3} />
          </span>
          Tandem <span className="docs-brand-sub">Guide</span>
        </a>
        <a className="docs-open" href="/">
          Open Tandem
        </a>
      </header>

      <div className="docs-body">
        <aside className="docs-nav" aria-label="Guide sections">
          <div className="docs-search">
            <Search size={15} />
            <input
              type="search"
              value={query}
              placeholder="Search the guide"
              aria-label="Search the guide"
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button className="docs-search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
          </div>
          <select className="docs-select" value={slug} aria-label="Go to section" onChange={(e) => (location.hash = e.target.value)}>
            {groups.map(([group, pages]) => (
              <optgroup key={group} label={group}>
                {pages.map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <nav className="docs-links">
            {groups.map(([group, pages]) => (
              <div key={group} className="docs-group">
                <div className="docs-group-label">{group}</div>
                {pages.map((p) => (
                  <a key={p.slug} href={`#${p.slug}`} className={p.slug === slug ? 'on' : ''} aria-current={p.slug === slug ? 'page' : undefined}>
                    {p.title}
                  </a>
                ))}
              </div>
            ))}
          </nav>
        </aside>

        <main className="docs-main">
          {q.length >= 2 ? (
            <div className="docs-results">
              <h1>Search</h1>
              {results.length === 0 ? (
                <p className="muted">Nothing found for “{query}”.</p>
              ) : (
                results.map(({ p, snip }) => (
                  <a key={p.slug} className="docs-result" href={`#${p.slug}`}>
                    <strong>{p.title}</strong>
                    <span>{snip}</span>
                  </a>
                ))
              )}
            </div>
          ) : (
            <>
              <article className={`docs-article ${slug === 'changelog' ? 'changelog' : ''}`} dangerouslySetInnerHTML={{ __html: html }} />
              <div className="docs-pager">
                {index > 0 ? (
                  <a href={`#${PAGES[index - 1].slug}`}>
                    <ArrowLeft size={15} />
                    <span>
                      <small>Previous</small>
                      {PAGES[index - 1].title}
                    </span>
                  </a>
                ) : (
                  <span />
                )}
                {index < PAGES.length - 1 && (
                  <a className="next" href={`#${PAGES[index + 1].slug}`}>
                    <span>
                      <small>Next</small>
                      {PAGES[index + 1].title}
                    </span>
                    <ArrowRight size={15} />
                  </a>
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

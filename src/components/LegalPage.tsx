import { useEffect, useMemo } from 'react';
import { marked } from '../lib/markdown';
import { CONTACT_EMAIL } from '../../config/environments';
import privacyPolicy from '../legal/privacy-policy.md?raw';
import { BrandMark } from './BrandMark';

const contact = CONTACT_EMAIL
  ? `Questions, requests to see or delete your data, or anything else about privacy: email [${CONTACT_EMAIL}](mailto:${CONTACT_EMAIL}).`
  : 'Questions, or requests to see or delete your data: please use the support email shown on Tandem’s Google sign-in screen.';

/** Public, standalone legal page (currently the privacy policy at /privacy). */
export default function LegalPage() {
  const html = useMemo(() => marked.parse(privacyPolicy.replace('{{CONTACT}}', contact)) as string, []);
  useEffect(() => {
    document.title = 'Privacy Policy · Tandem';
  }, []);
  return (
    <div className="docs legal">
      <header className="docs-top">
        <a className="docs-brand" href="/">
          <BrandMark size={26} />
          Tandem <span className="docs-brand-sub">Privacy</span>
        </a>
        <a className="docs-open" href="/">
          Open Tandem
        </a>
      </header>
      <main className="legal-main">
        <article className="docs-article" dangerouslySetInnerHTML={{ __html: html }} />
        <footer className="legal-foot">
          <a href="/docs">Guide</a>
          <a href="/docs#privacy">Privacy in plain words</a>
          <a href="/">Open Tandem</a>
        </footer>
      </main>
    </div>
  );
}

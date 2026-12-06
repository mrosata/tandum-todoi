import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import 'aws-amplify/auth/enable-oauth-listener';
import outputs from '../amplify_outputs.json';
import App from './App';
import './index.css';

// Remember the address as opened, before the invite handling below tidies it.
const openedAt = location.pathname + location.search + location.hash;

Amplify.configure(outputs);

// Invite links look like /?join=CODE. Remember the code through sign-up (and the Google
// redirect), then App joins that family once the person is signed in.
const join = new URLSearchParams(location.search).get('join');
if (join) {
  localStorage.setItem('tandem.pendingJoin', join.trim().toUpperCase());
  history.replaceState(null, '', location.pathname);
}

// If this environment has a custom domain (config/environments.ts), move visitors from the default
// amplifyapp.com address there, keeping the path so invite links still work. Only once the domain
// actually responds, so nothing breaks while its certificate is still being issued.
const canonical = __TANDEM_ENV__.canonicalOrigin;
// Skip it mid-sign-in (?code=… from Google), which has to finish on the address it started on.
const signingIn = /[?&](code|state|error)=/.test(location.search);
if (canonical && !signingIn && location.hostname.endsWith('.amplifyapp.com')) {
  fetch(`${canonical}/favicon.svg`, { mode: 'no-cors', cache: 'no-store' })
    .then(() => location.replace(canonical + openedAt))
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import 'aws-amplify/auth/enable-oauth-listener';
import outputs from '../amplify_outputs.json';
import App from './App';
import './index.css';

Amplify.configure(outputs);

// Invite links look like /?join=CODE. Remember the code through sign-up (and the Google
// redirect), then App joins that family once the person is signed in.
const join = new URLSearchParams(location.search).get('join');
if (join) {
  localStorage.setItem('tandem.pendingJoin', join.trim().toUpperCase());
  history.replaceState(null, '', location.pathname);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

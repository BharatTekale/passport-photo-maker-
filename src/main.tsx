import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {initClientTelemetry} from './utils/clientTelemetry.ts';
import './index.css';

// Report browser crashes to the server log (privacy-safe, de-duplicated, capped).
initClientTelemetry();

// Every deploy replaces hashed chunks and refreshes the service worker precache.
// If an already-open tab lazily loads a tool chunk that no longer exists, reload
// once so the user always ends up on the freshly deployed build.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    const recoveryKey = 'studio-preload-recovery';
    try {
      if (sessionStorage.getItem(recoveryKey)) return;
      sessionStorage.setItem(recoveryKey, '1');
    } catch {
      // Private mode without storage: fall through to a single reload anyway
    }
    event.preventDefault();
    window.location.reload();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

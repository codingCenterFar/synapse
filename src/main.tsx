import './lib/http-compat';
import React from 'react';
import { offline } from './services/network';
import ReactDOM from 'react-dom/client';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import App from './App';
import './styles.css';
import './glass.css';
import './studio-layout.css';
import './bench.css';
import './studio-finish.css';
import './form-controls.css';

// No external navigation from citations or third-party widgets in offline mode.
if (offline()) {
  const block = (e: MouseEvent) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (!a) return;
    try {
      const u = new URL(a.getAttribute('href')!, location.href);
      if (u.origin !== location.origin && u.protocol !== 'blob:') e.preventDefault();
    } catch {
      e.preventDefault();
    }
  };
  document.addEventListener('click', block, true);
  document.addEventListener('auxclick', block, true);
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider delayDuration={350}>
      <App />
    </TooltipProvider>
  </React.StrictMode>,
);

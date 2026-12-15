import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';
import App from './App';
import './styles.css';
import './glass.css';
import './studio-layout.css';
import './bench.css';
import './studio-finish.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider delayDuration={350}>
      <App/>
    </TooltipProvider>
  </React.StrictMode>,
);

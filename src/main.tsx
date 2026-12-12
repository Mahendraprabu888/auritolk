import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { FloatingWindowRoute } from './widgets/FloatingWindowRoute';
import './styles/app.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount element #root not found');
}

const isFloatingWidgetWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('widget') === 'floating';

createRoot(rootEl).render(
  <StrictMode>
    {isFloatingWidgetWindow ? <FloatingWindowRoute /> : <App />}
  </StrictMode>,
);

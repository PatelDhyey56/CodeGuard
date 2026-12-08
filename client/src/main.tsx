import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { PopupProvider } from './context/PopupContext';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PopupProvider>
      <App />
    </PopupProvider>
  </StrictMode>
);

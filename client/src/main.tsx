import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './theme/themeManager';
import { ThemeProvider } from './context/ThemeContext';
import { PopupProvider } from './context/PopupContext';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <PopupProvider>
        <App />
      </PopupProvider>
    </ThemeProvider>
  </StrictMode>
);

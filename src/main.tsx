import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfirmationProvider } from './components/confirmChange';
import {cloud} from './db/receive';
import App from './App';
import './styles/index.css';
import './styles/midnight.css';

cloud.start();
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfirmationProvider><App /></ConfirmationProvider>
  </React.StrictMode>
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(console.error);
  });
}

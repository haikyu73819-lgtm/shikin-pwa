import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfirmationProvider } from './components/confirmChange';
import App from './App';
import './styles/index.css';
import './styles/notebook.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfirmationProvider><App /></ConfirmationProvider>
  </React.StrictMode>
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Boot } from './App.jsx';
import './styles/tokens.css';
import './styles/app.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Boot />
  </StrictMode>,
);

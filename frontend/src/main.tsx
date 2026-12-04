import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { StyleProvider } from '@ant-design/cssinjs';
import './styles/tokens.css';
import './styles/base.css';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StyleProvider layer>
      <App />
    </StyleProvider>
  </React.StrictMode>
);

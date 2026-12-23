import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { installDemoFetch } from './demo/mockFetch.js';

installDemoFetch();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

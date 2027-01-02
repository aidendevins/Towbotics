import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import Admin from './Admin';
import Privacy from './Privacy';
import Safe from './Safe';
import Testing from './Testing';

function Root() {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';
  if (path === '/admin') return <Admin />;
  if (path === '/testing') return <Safe><Testing /></Safe>;
  if (path === '/privacy') return <Privacy />;
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);

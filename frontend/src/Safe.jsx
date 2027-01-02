import React from 'react';

/** Shows a way out instead of an empty page when something in it goes wrong. */
export default class Safe extends React.Component {
  state = { broken: false };

  static getDerivedStateFromError() { return { broken: true }; }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div role="alert" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', fontFamily: 'system-ui, sans-serif', textAlign: 'center', padding: 24 }}>
        <div>
          <p style={{ marginBottom: 16 }}>Something went wrong on this page. Towbot itself isn’t affected.</p>
          <button type="button" onClick={() => location.reload()} style={{ padding: '10px 18px', borderRadius: 8, background: '#2563eb', color: '#fff', fontWeight: 600 }}>Load it again</button>
        </div>
      </div>
    );
  }
}

import { useEffect, useState } from 'react';

const MEASUREMENT_ID = 'G-D637CZR31X';
const CONSENT_KEY = 'compresspng-analytics-consent';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

function enableAnalytics() {
  if (document.querySelector('script[data-compresspng-gtag]')) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function (...args: unknown[]) {
    window.dataLayer!.push(args);
  };
  window.gtag('js', new Date());
  window.gtag('config', MEASUREMENT_ID);

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + MEASUREMENT_ID;
  script.dataset.compresspngGtag = 'true';
  document.head.appendChild(script);
}

export default function AnalyticsConsent() {
  const [choice, setChoice] = useState<'accepted' | 'rejected' | null>(() => {
    try {
      const saved = localStorage.getItem(CONSENT_KEY);
      return saved === 'accepted' || saved === 'rejected' ? saved : null;
    } catch {
      return null;
    }
  });
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    if (choice === 'accepted') enableAnalytics();
  }, [choice]);

  function saveChoice(next: 'accepted' | 'rejected') {
    try { localStorage.setItem(CONSENT_KEY, next); } catch { /* Consent still applies for this visit. */ }
    setChoice(next);
    setShowSettings(false);
  }

  return (
    <>
      {choice === null || showSettings ? (
        <aside
          role="dialog"
          aria-label="Analytics cookie preferences"
          aria-modal="false"
          style={{
            position: 'fixed', zIndex: 9999, left: 16, right: 16, bottom: 16,
            maxWidth: 760, margin: '0 auto', padding: 18, borderRadius: 14,
            background: '#171717', color: '#fff', boxShadow: '0 8px 32px rgba(0,0,0,.28)',
            fontFamily: 'system-ui, sans-serif', lineHeight: 1.5
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Your privacy matters</div>
          <p style={{ margin: '0 0 14px', fontSize: 14 }}>
            With your permission, CompressPNG uses Google Analytics to understand website visits and improve the site.
            Analytics is optional and is not loaded unless you accept. You can change your choice at any time.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button onClick={() => saveChoice('accepted')} style={{ border: 0, borderRadius: 8, padding: '10px 15px', background: '#ff8a00', color: '#171717', fontWeight: 700, cursor: 'pointer' }}>
              Accept analytics
            </button>
            <button onClick={() => saveChoice('rejected')} style={{ border: '1px solid #aaa', borderRadius: 8, padding: '10px 15px', background: 'transparent', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>
              Reject analytics
            </button>
            {showSettings && (
              <button onClick={() => setShowSettings(false)} style={{ border: '1px solid #777', borderRadius: 8, padding: '10px 15px', background: 'transparent', color: '#fff', cursor: 'pointer' }}>
                Close
              </button>
            )}
          </div>
        </aside>
      ) : (
        <button
          onClick={() => setShowSettings(true)}
          aria-label="Change analytics privacy preferences"
          style={{ position: 'fixed', zIndex: 9998, right: 12, bottom: 12, border: '1px solid #777', borderRadius: 20, padding: '7px 11px', background: '#171717', color: '#fff', fontSize: 12, cursor: 'pointer' }}
        >
          Privacy settings
        </button>
      )}
    </>
  );
}

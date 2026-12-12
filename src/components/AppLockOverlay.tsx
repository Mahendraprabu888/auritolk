import { useState } from 'react';
import { Lock } from 'lucide-react';
import { verifyPin } from '../adapters/web-pwa/vault';

interface AppLockOverlayProps {
  expectedHash: string;
  salt: string;
  onUnlock: () => void;
}

export function AppLockOverlay({ expectedHash, salt, onUnlock }: AppLockOverlayProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setError(null);
    try {
      const ok = await verifyPin(pin.trim(), expectedHash, salt);
      if (ok) {
        setPin('');
        onUnlock();
      } else {
        setError('Incorrect PIN. Vault remains locked.');
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="privacy-curtain" role="dialog" aria-modal="true" aria-label="AuriTolk App Lock">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="card"
        style={{ width: 'min(360px, 100%)', textAlign: 'left' }}
      >
        <h1 className="card-title">
          <Lock size={18} /> AuriTolk Vault Locked
        </h1>
        <p className="muted">Enter your local PIN to decrypt your session history and controls.</p>
        <input
          type="password"
          className="input"
          autoFocus
          placeholder="Enter PIN..."
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
        {error && <span className="pill pill-danger">{error}</span>}
        <button type="submit" className="btn btn-primary" disabled={checking || !pin.trim()}>
          {checking ? 'Verifying...' : 'Unlock AuriTolk'}
        </button>
      </form>
    </div>
  );
}

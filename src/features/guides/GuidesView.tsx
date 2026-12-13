import { useMemo, useState } from 'react';
import { BookOpen, Copy, Search, Sparkles } from 'lucide-react';
import type { PlatformCapabilities } from '../../adapters/platform';
import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import type { PlatformKind } from '../../core/types';
import { OFFLINE_GUIDES } from './guideContent';

interface GuidesViewProps {
  capabilities: PlatformCapabilities;
  onRerunWizard: () => void;
}

const OS_TABS: Array<{ id: PlatformKind | 'all'; label: string }> = [
  { id: 'all', label: 'All Devices' },
  { id: 'macos', label: 'MacBook (.dmg)' },
  { id: 'windows', label: 'Windows (.msi/.exe)' },
  { id: 'android', label: 'Android (.apk)' },
  { id: 'ios-pwa', label: 'iPhone (PWA)' },
];

export function GuidesView({ capabilities, onRerunWizard }: GuidesViewProps) {
  const [selectedOs, setSelectedOs] = useState<PlatformKind | 'all'>(
    capabilities.platform === 'web-pwa' ? 'all' : capabilities.platform,
  );
  const [query, setQuery] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return OFFLINE_GUIDES.filter((guide) => {
      const osMatch = selectedOs === 'all' || guide.platforms.includes(selectedOs);
      const textMatch =
        !q ||
        guide.title.toLowerCase().includes(q) ||
        guide.summary.toLowerCase().includes(q) ||
        guide.steps.some((step) => step.toLowerCase().includes(q));
      return osMatch && textMatch;
    });
  }, [query, selectedOs]);

  const baseUrl = useMemo(() => {
    const defaultPwaBase = 'https://mahendraprabu888.github.io/auritolk';
    if (typeof window === 'undefined') return defaultPwaBase;
    const { origin, pathname, hostname } = window.location;
    if (!origin || origin === 'null' || hostname === 'tauri.localhost' || hostname.endsWith('.localhost')) {
      return defaultPwaBase;
    }
    const cleanPath = pathname.replace(/index\.html$/, '').replace(/\/+$/, '');
    return `${origin}${cleanPath}`;
  }, []);
  const quickLinks = [
    { label: '1-Tap Start Live Meeting', url: `${baseUrl}/?quick=meeting` },
    { label: '1-Tap Voice-to-Voice Interpreter', url: `${baseUrl}/?quick=interpreter` },
    { label: '1-Tap Pair Laptop QR Bridge', url: `${baseUrl}/?quick=bridge` },
    { label: '1-Tap Open Latest Summary', url: `${baseUrl}/?quick=latest` },
  ];

  const copyQuickLink = async (url: string) => {
    const androidCopied = getAndroidNativeBridge()?.copyConcealed?.('AuriTolk Shortcut URL', url);
    if (androidCopied) {
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 2000);
      return;
    }
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      setCopiedUrl(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h1 className="card-title">
              <BookOpen size={18} /> 100% Offline Tutorials &amp; Help Center
            </h1>
            <p className="muted">
              Bundled directly inside AuriTolk — works offline on {capabilities.osLabel}.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={onRerunWizard}>
            <Sparkles size={15} /> Re-Run First-Run Setup Wizard
          </button>
        </div>

        <div className="control-row">
          <div style={{ position: 'relative', flex: '1 1 240px', display: 'flex', alignItems: 'center' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="input"
              style={{ width: '100%', paddingLeft: 32 }}
              placeholder="Search tutorials (earbuds, widgets, QR bridge, uninstall...)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="pill-group" role="tablist" aria-label="Filter tutorials by platform">
            {OS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selectedOs === tab.id}
                className={`btn btn-sm ${selectedOs === tab.id ? 'btn-primary' : ''}`}
                onClick={() => setSelectedOs(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">iPhone $0 Home Screen, Lock Screen &amp; Action Button Widget Blueprint</h2>
            <p className="muted">
              Because Apple reserves native WidgetKit for $99/yr App Store apps, AuriTolk gives iPhone users a permanent $0 widget using Apple&apos;s pre-installed Shortcuts app + these deep links (Android &amp; Desktop native widgets invoke them automatically):
            </p>
          </div>
        </div>
        <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
          <li>Install AuriTolk once via <strong>Safari -&gt; Share -&gt; Add to Home Screen</strong>.</li>
          <li>Open Apple <strong>Shortcuts</strong> -&gt; tap <strong>+</strong> -&gt; Add Action -&gt; <strong>Open URLs</strong> -&gt; paste one of the URLs below.</li>
          <li>Name it (e.g., <em>&ldquo;AuriTolk Live Translate&rdquo;</em>), then long-press your iPhone Home Screen or Lock Screen -&gt; add the <strong>Shortcuts 2x2 or 4x2 Widget</strong> (or assign it to your iPhone <strong>Action Button / Back Tap</strong>).</li>
        </ol>
        <div className="grid-2">
          {quickLinks.map((item) => (
            <div key={item.url} className="segment-card">
              <div className="segment-meta">
                <strong>{item.label}</strong>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void copyQuickLink(item.url)}
                >
                  <Copy size={13} /> {copiedUrl === item.url ? 'Copied' : 'Copy URL'}
                </button>
              </div>
              <code style={{ fontSize: '0.78rem', color: 'var(--accent)', wordBreak: 'break-all' }}>
                {item.url}
              </code>
            </div>
          ))}
        </div>
      </div>

      <div className="grid-2">
        {filtered.map((guide) => (
          <article key={guide.id} className="card">
            <div className="card-header">
              <h3 className="card-title">{guide.title}</h3>
              <span className="pill">{guide.category}</span>
            </div>
            <p className="muted">{guide.summary}</p>
            <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.86rem' }}>
              {guide.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </article>
        ))}
      </div>
    </div>
  );
}

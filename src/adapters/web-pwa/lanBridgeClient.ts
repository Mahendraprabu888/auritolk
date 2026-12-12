export interface ParsedBridgeQr {
  app: 'auritolk';
  v: 1;
  cipher: 'X25519+AES-256-GCM';
  endpoint: string;
  mode: 'companion-viewer' | 'mic-offload';
  token: string;
  fp: string;
  exp: number;
}

export interface EncryptedLanFrame {
  seq: number;
  ivB64: string;
  ctB64: string;
}

const PRIVATE_LAN_HOST_REGEX =
  /^(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|[a-zA-Z0-9-]+\.local)$/;

export function isPrivateLanWebSocketUrl(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return false;
    }
    return PRIVATE_LAN_HOST_REGEX.test(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Strictly validates an incoming QR pairing payload:
 * - Must target AuriTolk v1 with X25519+AES-256-GCM
 * - Endpoint MUST be a local private LAN / hotspot WebSocket (blocks public internet exfiltration)
 * - Ephemeral 60s token MUST not be expired
 */
export function parseBridgeQrPayload(raw: string, nowMs = Date.now()): ParsedBridgeQr {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    throw new Error('Invalid QR payload: malformed JSON.');
  }
  if (!obj || typeof obj !== 'object') {
    throw new Error('Invalid QR payload: expected object.');
  }
  const d = obj as Record<string, unknown>;
  if (d.app !== 'auritolk' || d.v !== 1 || d.cipher !== 'X25519+AES-256-GCM') {
    throw new Error('Unsupported or untrusted QR bridge protocol.');
  }
  if (typeof d.endpoint !== 'string' || !isPrivateLanWebSocketUrl(d.endpoint)) {
    throw new Error('Rejected bridge endpoint: only private local Wi-Fi / hotspot WebSocket addresses are allowed.');
  }
  if (d.mode !== 'companion-viewer' && d.mode !== 'mic-offload') {
    throw new Error('Invalid bridge mode.');
  }
  if (typeof d.token !== 'string' || d.token.length < 16) {
    throw new Error('Invalid ephemeral pairing token.');
  }
  if (typeof d.exp !== 'number' || nowMs >= d.exp) {
    throw new Error('Pairing QR code has expired (60-second limit). Rotate QR on laptop and retry.');
  }
  return {
    app: 'auritolk',
    v: 1,
    cipher: 'X25519+AES-256-GCM',
    endpoint: d.endpoint,
    mode: d.mode,
    token: d.token,
    fp: typeof d.fp === 'string' ? d.fp : '',
    exp: d.exp,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * End-to-End AES-256-GCM frame cipher with monotonic sequence replay defense for Web/Mobile clients.
 */
export class WebBridgeTunnelCipher {
  private readonly key: CryptoKey;
  private txSeq = 0;
  private rxMaxSeq = 0;

  private constructor(key: CryptoKey) {
    this.key = key;
  }

  static async fromRawSharedSecret(rawKeyBytes: Uint8Array): Promise<WebBridgeTunnelCipher> {
    if (rawKeyBytes.byteLength !== 32) {
      throw new Error('Bridge session key must be exactly 32 bytes (256-bit).');
    }
    const copy = new Uint8Array(new ArrayBuffer(32));
    copy.set(rawKeyBytes);
    const key = await crypto.subtle.importKey('raw', copy, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]);
    return new WebBridgeTunnelCipher(key);
  }

  async seal(plaintext: string): Promise<EncryptedLanFrame> {
    this.txSeq += 1;
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const dv = new DataView(iv.buffer);
    dv.setUint32(0, Math.floor(this.txSeq / 0x1_0000_0000), false);
    dv.setUint32(4, this.txSeq >>> 0, false);

    const encoded = new TextEncoder().encode(plaintext);
    const plainBuf = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    plainBuf.set(encoded);

    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, plainBuf);
    return {
      seq: this.txSeq,
      ivB64: bytesToBase64(iv),
      ctB64: bytesToBase64(new Uint8Array(ct)),
    };
  }

  async open(frame: EncryptedLanFrame): Promise<string> {
    if (frame.seq <= this.rxMaxSeq) {
      throw new Error('Replay attack detected: frame sequence is stale.');
    }
    const iv = base64ToBytes(frame.ivB64);
    if (iv.byteLength !== 12) {
      throw new Error('Invalid AES-GCM IV length.');
    }
    const dv = new DataView(iv.buffer);
    const seqHi = dv.getUint32(0, false);
    const seqLo = dv.getUint32(4, false);
    const ivSeq = seqHi * 0x1_0000_0000 + seqLo;
    if (ivSeq !== frame.seq) {
      throw new Error('Sequence binding mismatch.');
    }

    const ct = base64ToBytes(frame.ctB64);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.key, ct);
    this.rxMaxSeq = frame.seq;
    return new TextDecoder().decode(pt);
  }
}

import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import { getLanguageByCode } from '../../core/languages';
import type { ExportArtifact, ExportFormat, MeetingSession } from '../../core/types';

const UTF8_ENCODER = new TextEncoder();

function slugifyFilename(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return cleaned || 'auritolk-session';
}

function formatIsoDate(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function formatClockMs(offsetMs: number, separator: ',' | '.'): string {
  const clamped = Math.max(0, Math.floor(offsetMs));
  const hours = Math.floor(clamped / 3_600_000);
  const mins = Math.floor((clamped % 3_600_000) / 60_000);
  const secs = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${separator}${String(millis).padStart(3, '0')}`;
}

function speakerLabel(speaker: 'you' | 'meeting' | 'partner'): string {
  if (speaker === 'you') return 'You';
  if (speaker === 'partner') return 'Partner';
  return 'Meeting';
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCsvCell(value: string): string {
  const needsQuotes = /[",\r\n]/.test(value);
  const escaped = value.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

export function buildRichSummaryText(session: MeetingSession): string {
  const targetLang = getLanguageByCode(session.targetLanguage);
  const lines: string[] = [
    `${session.title} — AuriTolk Summary`,
    `Date: ${formatIsoDate(session.createdAtMs)} | Target: ${targetLang.name}`,
    '',
    'Overview:',
    session.summary.overview || 'No overview generated.',
  ];

  if (session.summary.keyPoints.length > 0) {
    lines.push('', 'Key Points:', ...session.summary.keyPoints.map((p) => `- ${p}`));
  }
  if (session.summary.decisions.length > 0) {
    lines.push('', 'Decisions:', ...session.summary.decisions.map((d) => `- ${d}`));
  }
  if (session.summary.actionItems.length > 0) {
    lines.push('', 'Action Items:', ...session.summary.actionItems.map((a) => `- [ ] ${a}`));
  }
  if (session.summary.followUps.length > 0) {
    lines.push('', 'Follow-Ups:', ...session.summary.followUps.map((f) => `- ${f}`));
  }
  return lines.join('\n');
}

export function exportAsMarkdown(session: MeetingSession): ExportArtifact {
  const targetLang = getLanguageByCode(session.targetLanguage);
  const md: string[] = [
    `# ${session.title}`,
    '',
    `- **App:** AuriTolk (100% Offline)`,
    `- **Mode:** ${
      session.mode === 'interpreter'
        ? 'Voice-to-Voice Interpreter'
        : session.mode === 'text'
          ? 'Offline Text Translation'
          : session.mode === 'camera'
            ? 'Offline Camera OCR Translation'
            : 'Live Meeting Studio'
    }`,
    `- **Date:** ${formatIsoDate(session.createdAtMs)}`,
    `- **Target Language:** ${targetLang.name} (${targetLang.nativeName})`,
    '',
    '## Executive Overview',
    '',
    session.summary.overview || '_No overview generated._',
  ];

  if (session.summary.keyPoints.length > 0) {
    md.push('', '## Key Discussion Points', '', ...session.summary.keyPoints.map((p) => `- ${p}`));
  }
  if (session.summary.decisions.length > 0) {
    md.push('', '## Decisions Made', '', ...session.summary.decisions.map((d) => `- ${d}`));
  }
  if (session.summary.actionItems.length > 0) {
    md.push('', '## Action Items', '', ...session.summary.actionItems.map((a) => `- [ ] ${a}`));
  }
  if (session.summary.followUps.length > 0) {
    md.push('', '## Open Follow-Ups', '', ...session.summary.followUps.map((f) => `- ${f}`));
  }

  md.push(
    '',
    '## Bilingual Transcript',
    '',
    '| Time | Speaker | Lang | Original | Translation | Pinned |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
  );

  for (const seg of session.segments) {
    const cleanOrig = seg.originalText.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    const cleanTrans = seg.translatedText.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    md.push(
      `| ${formatClockMs(seg.offsetMs, '.').slice(0, 8)} | ${speakerLabel(seg.speaker)} | ${seg.detectedLanguage.toUpperCase()} | ${cleanOrig} | ${cleanTrans} | ${seg.pinned ? 'Pinned' : ''} |`,
    );
  }

  return {
    filename: `${slugifyFilename(session.title)}.md`,
    mimeType: 'text/markdown;charset=utf-8',
    bytes: UTF8_ENCODER.encode(md.join('\n')),
    format: 'md',
  };
}

export function exportAsPlainText(session: MeetingSession): ExportArtifact {
  const lines: string[] = [buildRichSummaryText(session), '', '--- TRANSCRIPT ---', ''];
  for (const seg of session.segments) {
    const stamp = formatClockMs(seg.offsetMs, '.').slice(0, 8);
    const pin = seg.pinned ? ' [PINNED]' : '';
    lines.push(
      `[${stamp}] ${speakerLabel(seg.speaker)} (${seg.detectedLanguage.toUpperCase()} -> ${seg.targetLanguage.toUpperCase()})${pin}`,
    );
    lines.push(`  Original:    ${seg.originalText}`);
    lines.push(`  Translation: ${seg.translatedText}`);
  }
  return {
    filename: `${slugifyFilename(session.title)}.txt`,
    mimeType: 'text/plain;charset=utf-8',
    bytes: UTF8_ENCODER.encode(lines.join('\n')),
    format: 'txt',
  };
}

/**
 * Includes explicit UTF-8 BOM (\uFEFF) so Microsoft Excel on Windows opens
 * Mandarin, Tamil, Japanese, Arabic, and Bahasa characters cleanly without garbling.
 */
export function exportAsCsv(session: MeetingSession): ExportArtifact {
  const rows: string[] = [
    ['Timestamp', 'Speaker', 'DetectedLanguage', 'TargetLanguage', 'OriginalText', 'TranslatedText', 'Pinned'].join(','),
  ];

  for (const seg of session.segments) {
    rows.push(
      [
        formatClockMs(seg.offsetMs, '.').slice(0, 8),
        speakerLabel(seg.speaker),
        seg.detectedLanguage,
        seg.targetLanguage,
        seg.originalText,
        seg.translatedText,
        seg.pinned ? 'YES' : 'NO',
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  const content = `\uFEFF${rows.join('\r\n')}\r\n`;
  return {
    filename: `${slugifyFilename(session.title)}.csv`,
    mimeType: 'text/csv;charset=utf-8',
    bytes: UTF8_ENCODER.encode(content),
    format: 'csv',
  };
}

export function exportAsSubtitles(session: MeetingSession, format: 'srt' | 'vtt'): ExportArtifact {
  const sep = format === 'srt' ? ',' : '.';
  const blocks: string[] = format === 'vtt' ? ['WEBVTT', ''] : [];

  session.segments.forEach((seg, idx) => {
    const start = formatClockMs(seg.offsetMs, sep);
    const nextOffset = session.segments[idx + 1]?.offsetMs ?? seg.offsetMs + 4000;
    const end = formatClockMs(Math.max(seg.offsetMs + 1500, nextOffset - 100), sep);
    if (format === 'srt') {
      blocks.push(String(idx + 1));
    }
    blocks.push(`${start} --> ${end}`);
    blocks.push(`${speakerLabel(seg.speaker)}: ${seg.translatedText || seg.originalText}`);
    if (seg.originalText && seg.translatedText && seg.originalText !== seg.translatedText) {
      blocks.push(`(${seg.originalText})`);
    }
    blocks.push('');
  });

  return {
    filename: `${slugifyFilename(session.title)}.${format}`,
    mimeType: format === 'vtt' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8',
    bytes: UTF8_ENCODER.encode(blocks.join('\n')),
    format,
  };
}

// --- Pure TypeScript ZIP (STORE) builder for genuine UTF-8 OOXML .docx files ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = (CRC32_TABLE[(crc ^ (data[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipStore(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = UTF8_ENCODER.encode(entry.name);
    const checksum = crc32(entry.data);
    const size = entry.data.byteLength;

    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.byteLength + size;
  }

  const centralSize = centralChunks.reduce((acc, c) => acc + c.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.byteLength;
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const chunk of [...localChunks, ...centralChunks, eocd]) {
    output.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return output;
}

function docxParagraph(text: string, bold = false, fontSizeHalfPt = 22): string {
  const rPr = `<w:rPr>${bold ? '<w:b/>' : ''}<w:sz w:val="${fontSizeHalfPt}"/><w:szCs w:val="${fontSizeHalfPt}"/></w:rPr>`;
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

/**
 * Generates a valid Word OpenXML (.docx) file natively in UTF-8 so Microsoft Word,
 * Google Docs, Apple Pages, and LibreOffice render all 50+ scripts cleanly.
 */
export function exportAsDocx(session: MeetingSession): ExportArtifact {
  const paragraphs: string[] = [
    docxParagraph(session.title, true, 32),
    docxParagraph(`Generated offline by AuriTolk — ${formatIsoDate(session.createdAtMs)}`, false, 18),
    docxParagraph('Executive Overview', true, 26),
    docxParagraph(session.summary.overview || 'No overview generated.'),
  ];

  if (session.summary.keyPoints.length > 0) {
    paragraphs.push(docxParagraph('Key Discussion Points', true, 24));
    session.summary.keyPoints.forEach((p) => paragraphs.push(docxParagraph(`• ${p}`)));
  }
  if (session.summary.decisions.length > 0) {
    paragraphs.push(docxParagraph('Decisions Made', true, 24));
    session.summary.decisions.forEach((d) => paragraphs.push(docxParagraph(`• ${d}`)));
  }
  if (session.summary.actionItems.length > 0) {
    paragraphs.push(docxParagraph('Action Items', true, 24));
    session.summary.actionItems.forEach((a) => paragraphs.push(docxParagraph(`☐ ${a}`)));
  }

  paragraphs.push(docxParagraph('Bilingual Transcript', true, 26));
  for (const seg of session.segments) {
    const stamp = formatClockMs(seg.offsetMs, '.').slice(0, 8);
    paragraphs.push(
      docxParagraph(
        `[${stamp}] ${speakerLabel(seg.speaker)} (${seg.detectedLanguage.toUpperCase()} -> ${seg.targetLanguage.toUpperCase()})${seg.pinned ? ' [PINNED]' : ''}`,
        true,
        20,
      ),
    );
    paragraphs.push(docxParagraph(`Original: ${seg.originalText}`));
    paragraphs.push(docxParagraph(`Translation: ${seg.translatedText}`));
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr/>
  </w:body>
</w:document>`;

  const zipBytes = buildZipStore([
    { name: '[Content_Types].xml', data: UTF8_ENCODER.encode(contentTypesXml) },
    { name: '_rels/.rels', data: UTF8_ENCODER.encode(rootRelsXml) },
    { name: 'word/_rels/document.xml.rels', data: UTF8_ENCODER.encode(docRelsXml) },
    { name: 'word/document.xml', data: UTF8_ENCODER.encode(documentXml) },
  ]);

  return {
    filename: `${slugifyFilename(session.title)}.docx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: zipBytes,
    format: 'docx',
  };
}

function escapePdfLiteral(line: string): string {
  // Replace non-WinAnsi characters safely for Type1 Helvetica fallback while preserving ASCII readability
  const asciiSafe = line.replace(/[^\x20-\x7E]/g, (ch) => `U+${ch.codePointAt(0)?.toString(16).toUpperCase() ?? '3F'} `);
  return asciiSafe.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLines(text: string, maxChars = 84): string[] {
  const out: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine.length <= maxChars) {
      out.push(rawLine);
      continue;
    }
    let current = '';
    for (const word of rawLine.split(' ')) {
      if ((current + ' ' + word).trim().length > maxChars) {
        if (current) out.push(current.trim());
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current) out.push(current.trim());
  }
  return out;
}

/**
 * Generates a standards-compliant multi-page PDF 1.4 binary with exact byte-offset xref table.
 * For full CJK/Indic/Arabic native glyph printing, the UI also exposes Print-to-PDF using system fonts.
 */
export function exportAsPdf(session: MeetingSession): ExportArtifact {
  const plainText = new TextDecoder().decode(exportAsPlainText(session).bytes);
  const allLines = wrapLines(plainText, 84);
  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, allLines.length); i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }

  // Object layout: 1=Catalog, 2=Pages, 3=Font, then per-page: (pageObj, contentObj)
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let p = 0; p < pages.length; p += 1) {
    pageObjNums.push(4 + p * 2);
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  pages.forEach((pageLines, idx) => {
    const pageNum = 4 + idx * 2;
    const contentNum = pageNum + 1;
    const streamCommands: string[] = ['BT', '/F1 10 Tf', '50 760 Td', '14 TL'];
    pageLines.forEach((line, lineIdx) => {
      const escaped = escapePdfLiteral(line);
      streamCommands.push(lineIdx === 0 ? `(${escaped}) Tj` : `T* (${escaped}) Tj`);
    });
    streamCommands.push('ET');
    const stream = streamCommands.join('\n');
    const streamByteLen = UTF8_ENCODER.encode(stream).byteLength;

    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  });

  const chunks: string[] = ['%PDF-1.4\n'];
  const offsets: number[] = [0];
  let byteOffset = UTF8_ENCODER.encode(chunks[0] ?? '').byteLength;

  for (const obj of objects) {
    offsets.push(byteOffset);
    chunks.push(obj);
    byteOffset += UTF8_ENCODER.encode(obj).byteLength;
  }

  const xrefOffset = byteOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objects.length; i += 1) {
    chunks.push(`${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  return {
    filename: `${slugifyFilename(session.title)}.pdf`,
    mimeType: 'application/pdf',
    bytes: UTF8_ENCODER.encode(chunks.join('')),
    format: 'pdf',
  };
}

export function exportMeeting(session: MeetingSession, format: ExportFormat): ExportArtifact {
  switch (format) {
    case 'md':
      return exportAsMarkdown(session);
    case 'txt':
      return exportAsPlainText(session);
    case 'csv':
      return exportAsCsv(session);
    case 'srt':
      return exportAsSubtitles(session, 'srt');
    case 'vtt':
      return exportAsSubtitles(session, 'vtt');
    case 'docx':
      return exportAsDocx(session);
    case 'pdf':
      return exportAsPdf(session);
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x2000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Shares via native Android FileProvider Share Sheet, iOS/Web Share Level 2 when available,
 * otherwise triggers an atomic browser download and immediately revokes the Blob URL
 * so zero temporary files remain cached in memory.
 */
export async function shareOrDownloadArtifact(
  artifact: ExportArtifact,
  preferNativeShare = true,
): Promise<'shared' | 'downloaded'> {
  const androidBridge = getAndroidNativeBridge();
  if (androidBridge?.shareOrSaveFile) {
    const ok = androidBridge.shareOrSaveFile(
      artifact.filename,
      artifact.mimeType,
      uint8ToBase64(artifact.bytes),
    );
    if (ok) return 'shared';
  }

  const safeCopy = new Uint8Array(new ArrayBuffer(artifact.bytes.byteLength));
  safeCopy.set(artifact.bytes);
  const blob = new Blob([safeCopy], { type: artifact.mimeType });

  if (
    preferNativeShare &&
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    const file = new File([blob], artifact.filename, { type: artifact.mimeType });
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: artifact.filename,
        files: [file],
      });
      return 'shared';
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = artifact.filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

export async function copySummaryWithPrivacy(
  session: MeetingSession,
  autoClearSeconds: number,
  onCleared?: () => void,
): Promise<{ copied: boolean; cancelAutoClear: () => void }> {
  const text = buildRichSummaryText(session);
  const androidBridge = getAndroidNativeBridge();
  if (androidBridge?.copyConcealed) {
    const copied = androidBridge.copyConcealed(session.title || 'AuriTolk Summary', text);
    if (copied) {
      if (autoClearSeconds <= 0) {
        return { copied: true, cancelAutoClear: () => undefined };
      }
      const timer = setTimeout(() => {
        androidBridge.copyConcealed?.('AuriTolk', '');
        onCleared?.();
      }, autoClearSeconds * 1000);
      return { copied: true, cancelAutoClear: () => clearTimeout(timer) };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return { copied: false, cancelAutoClear: () => undefined };
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return { copied: false, cancelAutoClear: () => undefined };
  }
  if (autoClearSeconds <= 0) {
    return { copied: true, cancelAutoClear: () => undefined };
  }
  const timer = setTimeout(() => {
    void navigator.clipboard?.writeText('').then(() => onCleared?.()).catch(() => undefined);
  }, autoClearSeconds * 1000);
  return {
    copied: true,
    cancelAutoClear: () => clearTimeout(timer),
  };
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { code } from '@/lib/strings';

export const SANDBOX_FRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

export type SandboxMessage = {
  channelId: string;
  kind: string;
  args: readonly string[];
};

export type SandboxFrameProps = {
  /** HTML document or fragment rendered inside the opaque sandboxed iframe. */
  html: string;
  /** Expected channel identifier on incoming `postMessage` envelopes. */
  channelId?: string;
  /** Optional `allow-forms` sandbox token (never adds `allow-same-origin`). */
  allowForms?: boolean;
  /** Called only for verified `'null'`-origin messages from this iframe's window. */
  onMessage?: (message: SandboxMessage) => void;
  /** Accessible title for the iframe. */
  title?: string;
  className?: string;
};

/**
 * Injects the strict `SANDBOX_FRAME_CSP` `<meta>` policy at the start of the
 * HTML document so external fetches and navigation remain blocked inside the
 * sandboxed frame.
 */
export function buildSandboxDocument(html: string): string {
  const metaTag = code`<meta http-equiv="Content-Security-Policy" content="${SANDBOX_FRAME_CSP}">`;
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => code`${match}${metaTag}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (match) => code`${match}<head>${metaTag}</head>`);
  }
  return code`<!doctype html><html><head><meta charset="utf-8">${metaTag}</head><body>${html}</body></html>`;
}

function isChromeExtensionPage(): boolean {
  return typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
}

function getExtSandboxUrl(): string {
  const chromeGlobal = (
    globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } }
  ).chrome;
  return chromeGlobal?.runtime?.getURL?.('ext-sandbox.html') ?? '/ext-sandbox.html';
}

/**
 * Isolated `<iframe sandbox="allow-scripts">` preview host for `flags.sandbox` tools.
 * Never grants `allow-same-origin`, `allow-top-navigation`, or `allow-popups`,
 * enforces `connect-src 'none'` via CSP `<meta>`, and verifies `postMessage`
 * envelopes by `event.source`, `event.origin === 'null'`, and `channelId`.
 */
export function SandboxFrame({
  html,
  channelId,
  allowForms = false,
  onMessage,
  title,
  className,
}: SandboxFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const onMessageRef = useRef(onMessage);
  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  const [extLoaded, setExtLoaded] = useState(false);
  const isExt = isChromeExtensionPage();
  const documentHtml = useMemo(() => buildSandboxDocument(html), [html]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      if (event.origin !== 'null') return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const record = data as Record<string, unknown>;
      if (typeof record.channelId !== 'string' || typeof record.kind !== 'string') return;
      if (channelId !== undefined && record.channelId !== channelId) return;
      const rawArgs = Array.isArray(record.args) ? record.args : [];
      const args = rawArgs.map((item) => (typeof item === 'string' ? item : String(item)));
      onMessageRef.current?.({
        channelId: record.channelId,
        kind: record.kind,
        args,
      });
    }

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [channelId]);

  useEffect(() => {
    if (!isExt || !extLoaded) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'sandbox-render', channelId: channelId ?? '', html: documentHtml },
      '*',
    );
  }, [isExt, extLoaded, channelId, documentHtml]);

  if (isExt) {
    return (
      <iframe
        ref={iframeRef}
        src={getExtSandboxUrl()}
        title={title}
        className={className}
        onLoad={() => setExtLoaded(true)}
      />
    );
  }

  return (
    <iframe
      ref={iframeRef}
      sandbox={allowForms ? 'allow-scripts allow-forms' : 'allow-scripts'}
      srcDoc={documentHtml}
      title={title}
      className={className}
    />
  );
}

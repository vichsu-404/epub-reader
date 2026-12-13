/**
 * Lightweight, spec-compliant MCP Apps JSON-RPC 2.0 PostMessage bridge
 * (wire-compatible with @modelcontextprotocol/ext-apps 1.7.5, protocol "2026-01-26").
 * Eliminates ~290 KB of browser-side Zod v3/v4 bloat so dist/app.html stays well under 256 KB.
 */

const PROTOCOL_VERSION = '2026-01-26';

export interface HostContext {
  theme?: 'light' | 'dark';
  styles?: {
    variables?: Record<string, string | undefined>;
    css?: { fonts?: string };
  };
  displayMode?: string;
  locale?: string;
}

export interface HostCapabilities {
  message?: Record<string, unknown>;
  updateModelContext?: Record<string, unknown>;
  downloadFile?: Record<string, unknown>;
  openLinks?: Record<string, unknown>;
  serverTools?: Record<string, unknown>;
}

export function applyDocumentTheme(theme: 'light' | 'dark'): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
}

export function applyHostStyleVariables(
  variables: Record<string, string | undefined>,
  root = document.documentElement,
): void {
  for (const [key, val] of Object.entries(variables)) {
    if (val !== undefined) root.style.setProperty(key, val);
  }
}

interface PendingRequest {
  resolve: (result: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class McpAppBridge {
  private readonly appInfo: { name: string; version: string };
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private hostContext: HostContext | undefined;
  private hostCapabilities: HostCapabilities | undefined;
  private listener: ((e: MessageEvent) => void) | null = null;
  private resizeDisconnect: (() => void) | null = null;

  ontoolinput?: (params: any) => void;
  ontoolresult?: (params: any) => void;
  onhostcontextchanged?: (ctx: HostContext) => void;

  constructor(appInfo: { name: string; version: string }) {
    this.appInfo = appInfo;
  }

  getHostContext(): HostContext | undefined {
    return this.hostContext;
  }

  getHostCapabilities(): HostCapabilities | undefined {
    return this.hostCapabilities;
  }

  private post(msg: Record<string, unknown>): void {
    window.parent.postMessage(msg, '*');
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = 120_000): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.post({ jsonrpc: '2.0', id, method, params });
    });
  }

  private notify(method: string, params: Record<string, unknown> = {}): void {
    this.post({ jsonrpc: '2.0', method, params });
  }

  async connect(): Promise<void> {
    this.listener = (event: MessageEvent) => {
      if (event.source && event.source !== window.parent) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;

      // Response to one of our outgoing requests
      if (msg.id !== undefined && !msg.method) {
        const entry = this.pending.get(Number(msg.id));
        if (!entry) return;
        this.pending.delete(Number(msg.id));
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || `MCP error ${msg.error.code}`));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }

      // Host-initiated request (must reply)
      if (msg.id !== undefined && typeof msg.method === 'string') {
        if (msg.method === 'ping' || msg.method === 'ui/resource-teardown') {
          this.post({ jsonrpc: '2.0', id: msg.id, result: {} });
        }
        return;
      }

      // Host-initiated notification
      if (typeof msg.method === 'string') {
        if (msg.method === 'ui/notifications/tool-input') {
          this.ontoolinput?.(msg.params);
        } else if (msg.method === 'ui/notifications/tool-result') {
          this.ontoolresult?.(msg.params);
        } else if (msg.method === 'ui/notifications/host-context-changed') {
          this.hostContext = { ...this.hostContext, ...(msg.params ?? {}) };
          this.onhostcontextchanged?.(msg.params ?? {});
        }
      }
    };

    window.addEventListener('message', this.listener);

    const initResult = await this.request('ui/initialize', {
      appCapabilities: {},
      appInfo: this.appInfo,
      protocolVersion: PROTOCOL_VERSION,
    });

    this.hostCapabilities = initResult?.hostCapabilities ?? {};
    this.hostContext = initResult?.hostContext ?? {};
    this.notify('ui/notifications/initialized', {});

    // Auto-report size changes
    let rafPending = false;
    let lastW = 0;
    let lastH = 0;
    const reportSize = () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        rafPending = false;
        const w = Math.ceil(window.innerWidth);
        const h = Math.ceil(window.innerHeight);
        if (w !== lastW || h !== lastH) {
          lastW = w;
          lastH = h;
          this.notify('ui/notifications/size-changed', { width: w, height: h });
        }
      });
    };
    reportSize();
    const ro = new ResizeObserver(reportSize);
    ro.observe(document.documentElement);
    this.resizeDisconnect = () => ro.disconnect();
  }

  callServerTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<any> {
    return this.request('tools/call', params);
  }

  sendMessage(params: {
    role: 'user';
    content: Array<{ type: 'text'; text: string }>;
    _meta?: Record<string, unknown>;
  }): Promise<any> {
    return this.request('ui/message', params);
  }

  updateModelContext(params: {
    content?: Array<{ type: 'text'; text: string; _meta?: Record<string, unknown> }>;
    structuredContent?: Record<string, unknown>;
  }): Promise<any> {
    return this.request('ui/update-model-context', params);
  }

  downloadFile(params: {
    contents: Array<{ uri: string; mimeType: string; text: string }>;
  }): Promise<any> {
    return this.request('ui/download-file', params);
  }

  openLink(params: { url: string }): Promise<any> {
    return this.request('ui/open-link', params);
  }

  close(): void {
    if (this.listener) window.removeEventListener('message', this.listener);
    this.resizeDisconnect?.();
  }
}

/*
 * Open Agentic Web (MVP 0.3) Browser Runtime for tool.fenix.ninja
 * Zero-dependency ES module: runs deterministically with zero API keys by default,
 * or uses visitor-supplied BYOK LLM credentials stored only in browser localStorage.
 */

export const BYOK_STORAGE_KEY = 'toolbox_byok_config_v1';

export const PROVIDER_PRESETS = {
  deterministic: {
    id: 'deterministic',
    label: 'Deterministic Local (Zero Key)',
    baseUrl: '',
    model: 'deterministic-local-v1',
    requiresKey: false,
    note: 'Runs 100% locally against /search-index.json and tool JSON Schemas with zero external requests.',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI (Direct BYOK)',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
    requiresKey: true,
    note: 'Direct browser call to api.openai.com using your API key (stored in localStorage only).',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (Direct BYOK)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models',
    model: 'gemini-3.5-flash-lite',
    requiresKey: true,
    note: 'Direct browser call to Google Gemini API using your API key (stored in localStorage only).',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude (BYOK Proxy)',
    baseUrl: '/api/llm/proxy',
    model: 'claude-3-5-haiku-latest',
    requiresKey: true,
    note: 'Routes via same-origin /api/llm/proxy when deployed on Vercel (Anthropic CORS workaround).',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Local Machine)',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    model: 'qwen2.5:7b',
    requiresKey: false,
    note: 'Calls your local Ollama OpenAI-compatible server on localhost:11434.',
  },
  'openai-compatible': {
    id: 'openai-compatible',
    label: 'Otari / OpenRouter (OpenAI-Compatible)',
    baseUrl: 'https://api.otari.ai/api/v1/chat/completions',
    model: 'alibaba/qwen3.8-flash',
    requiresKey: true,
    note: 'Works with Mozilla Otari, OpenRouter, or any CORS-enabled OpenAI-compatible router.',
  },
};

function maskSecret(key) {
  if (!key || typeof key !== 'string') return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••${key.slice(-3)}`;
}

function isPrivateOrUnsafeUrl(raw) {
  try {
    const u = new URL(raw, window.location.origin);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return true;
    const h = u.hostname.toLowerCase();
    if (u.origin === window.location.origin) return false;
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h === '169.254.169.254' ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

export class OpenAgenticRuntime {
  constructor() {
    this.trace = [];
    this.listeners = new Set();
    this.manifest = null;
    this.providerConfig = this._loadProviderConfig();
    this._seq = 0;
    this._toolExecutor = null;
  }

  setToolExecutor(fn) {
    this._toolExecutor = typeof fn === 'function' ? fn : null;
  }

  async executeTool(toolId, input = {}) {
    if (!this._toolExecutor) {
      throw new Error('No in-browser tool executor registered.');
    }
    const start = performance.now();
    try {
      const res = await this._toolExecutor(toolId, input);
      this._record('tool.execute', toolId, 'OK', performance.now() - start, {
        tier: res?.tier || 'unknown',
        hasData: res?.data !== undefined,
        outputs: Array.isArray(res?.outputs) ? res.outputs.length : 0,
      });
      return res;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const code = err && typeof err === 'object' && 'code' in err ? err.code : 'execution_error';
      this._record(
        'tool.execute',
        toolId,
        code === 'browser_only_tier_c' ? 'INFO' : 'WARN',
        performance.now() - start,
        {
          code,
          reason: message,
        },
      );
      throw err;
    }
  }

  _loadProviderConfig() {
    const fallback = {
      provider: 'deterministic',
      baseUrl: '',
      model: 'deterministic-local-v1',
      apiKey: '',
    };
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    try {
      const raw = window.localStorage.getItem(BYOK_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      const preset = PROVIDER_PRESETS[parsed.provider] || PROVIDER_PRESETS.deterministic;
      let model = typeof parsed.model === 'string' && parsed.model ? parsed.model : preset.model;
      if (preset.id === 'gemini' && model === 'gemini-2.5-flash') {
        model = preset.model;
      }
      return {
        provider: preset.id,
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : preset.baseUrl,
        model,
        apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      };
    } catch {
      return fallback;
    }
  }

  getProviderConfig(includeSecret = false) {
    const cfg = this.providerConfig;
    return {
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      hasApiKey: Boolean(cfg.apiKey),
      apiKey: includeSecret ? cfg.apiKey : maskSecret(cfg.apiKey),
    };
  }

  setProviderConfig(next) {
    const preset = PROVIDER_PRESETS[next?.provider] || PROVIDER_PRESETS.deterministic;
    this.providerConfig = {
      provider: preset.id,
      baseUrl: typeof next?.baseUrl === 'string' ? next.baseUrl.trim() : preset.baseUrl,
      model:
        typeof next?.model === 'string' && next.model.trim() ? next.model.trim() : preset.model,
      apiKey: typeof next?.apiKey === 'string' ? next.apiKey.trim() : '',
    };
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(this.providerConfig));
      } catch {
        // Ignore private browsing storage restrictions.
      }
    }
    this._emit({ type: 'provider.updated', config: this.getProviderConfig(false) });
    return this.getProviderConfig(false);
  }

  clearProviderConfig() {
    this.providerConfig = {
      provider: 'deterministic',
      baseUrl: '',
      model: 'deterministic-local-v1',
      apiKey: '',
    };
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(BYOK_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    this._emit({ type: 'provider.updated', config: this.getProviderConfig(false) });
    return this.getProviderConfig(false);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(event) {
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch {
        // Ignore listener errors.
      }
    }
  }

  _record(method, target, status, durationMs, payload) {
    this._seq += 1;
    const entry = {
      id: `rpc-${String(this._seq).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      method,
      target,
      status,
      durationMs: Math.round(durationMs),
      payload,
    };
    this.trace = [entry, ...this.trace].slice(0, 50);
    this._emit({ type: 'trace', entry });
    return entry;
  }

  getTrace() {
    return [...this.trace];
  }

  clearTrace() {
    this.trace = [];
    this._emit({ type: 'trace.cleared' });
  }

  async discover(url = '/agent-network.json') {
    const start = performance.now();
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      this._record('manifest.discover', url, 'ERROR', performance.now() - start, {
        status: res.status,
      });
      throw new Error(`Failed to fetch ${url} (${res.status})`);
    }
    const data = await res.json();
    this.manifest = data;
    this._record('manifest.discover', url, 'OK', performance.now() - start, {
      network_id: data.network_id,
      spec_version: data.spec_version,
      node_count: Array.isArray(data.nodes) ? data.nodes.length : 0,
    });
    return data;
  }

  async listAgents() {
    const manifest = this.manifest || (await this.discover());
    return Array.isArray(manifest.nodes) ? manifest.nodes : [];
  }

  async validateManifest(url = '/agent-network.json') {
    const start = performance.now();
    if (url.startsWith('http://') || url.startsWith('https://')) {
      if (isPrivateOrUnsafeUrl(url)) {
        const res = {
          url,
          passed: 0,
          total: 11,
          valid: false,
          checks: [
            { id: 'ssrf_guard', label: 'SSRF-safe public URL', ok: false, detail: 'Blocked' },
          ],
        };
        this._record('manifest.validate', url, 'ERROR', performance.now() - start, res);
        return res;
      }
    }
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    const raw = await res.text();
    const m = JSON.parse(raw);
    const nodes = Array.isArray(m.nodes) ? m.nodes : [];
    const nodeIds = new Set(nodes.map((n) => n.id));
    const secretPattern = /(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,})/;

    const checks = [
      {
        id: 'spec_version',
        label: 'OAW spec_version present',
        ok: typeof m.spec_version === 'string' && m.spec_version.length > 0,
      },
      {
        id: 'network_id',
        label: 'network_id declared',
        ok: typeof m.network_id === 'string' && m.network_id.length > 0,
      },
      {
        id: 'front_man',
        label: 'front_man references valid node',
        ok: typeof m.front_man === 'string' && nodeIds.has(m.front_man),
      },
      {
        id: 'nodes_non_empty',
        label: 'At least 1 agent node defined',
        ok: nodes.length > 0,
      },
      {
        id: 'runtime_entry',
        label: 'Browser runtime module declared',
        ok: typeof m.runtime?.entry_module === 'string',
      },
      {
        id: 'window_bridge',
        label: 'window.OpenAgenticWeb bridge declared',
        ok: m.runtime?.window_bridge === 'window.OpenAgenticWeb',
      },
      {
        id: 'max_steps_bound',
        label: 'max_steps <= 16 bound enforced',
        ok: typeof m.limits?.max_steps === 'number' && m.limits.max_steps <= 16,
      },
      {
        id: 'peer_policy',
        label: 'peer_policy.mode === consent-required',
        ok: m.peer_policy?.mode === 'consent-required',
      },
      {
        id: 'sly_data_policy',
        label: 'sly_data_policy.default === deny-cross-site',
        ok: m.sly_data_policy?.default === 'deny-cross-site',
      },
      {
        id: 'byok_custody',
        label: 'BYOK credential custody is browser-only',
        ok: m.llm_config?.credential_custody === 'browser-only-never-sent-to-peers',
      },
      {
        id: 'no_secrets',
        label: 'Zero secrets leaked in public manifest',
        ok: !secretPattern.test(raw),
      },
    ];
    const passed = checks.filter((c) => c.ok).length;
    const report = {
      url,
      passed,
      total: checks.length,
      valid: passed === checks.length,
      checks,
    };
    this._record(
      'manifest.validate',
      url,
      report.valid ? 'OK' : 'WARN',
      performance.now() - start,
      { passed, total: checks.length },
    );
    return report;
  }

  async _searchTools(query, files = []) {
    const res = await fetch('/search-index.json');
    if (!res.ok) throw new Error(`Failed to load /search-index.json (${res.status})`);
    const idx = await res.json();
    const rows = Array.isArray(idx.tools) ? idx.tools : [];
    const tokens = String(query || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);

    const fileTypes = new Set(
      (files || []).map((f) => String(f?.type || f?.mimeType || '').toLowerCase()).filter(Boolean),
    );
    const fileExts = new Set(
      (files || [])
        .map((f) => {
          const name = String(f?.name || '');
          const dot = name.lastIndexOf('.');
          return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
        })
        .filter(Boolean),
    );

    const fileBoost = new Set();
    if (fileTypes.size > 0 || fileExts.size > 0) {
      try {
        const fiRes = await fetch('/file-index.json');
        if (fiRes.ok) {
          const fi = await fiRes.json();
          for (const row of Array.isArray(fi.tools) ? fi.tools : []) {
            const id = String(row[0] || '');
            const kinds = Array.isArray(row[5]) ? row[5].map((k) => String(k).toLowerCase()) : [];
            const exts = Array.isArray(row[6]) ? row[6].map((e) => String(e).toLowerCase()) : [];
            const typeMatch = [...fileTypes].some(
              (t) =>
                kinds.includes(t) ||
                kinds.some((k) => k.endsWith('/*') && t.startsWith(k.slice(0, -1))),
            );
            const extMatch = [...fileExts].some((e) => exts.includes(e));
            if (typeMatch || extMatch) fileBoost.add(id);
          }
        }
      } catch {
        // Ignore file-index fetch errors.
      }
    }

    const scored = [];
    for (const row of rows) {
      const id = String(row[0] || '');
      const title = String(row[1] || '');
      const desc = String(row[2] || '');
      const hay = `${id} ${title} ${desc}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (title.toLowerCase().includes(tok)) score += 4;
        else if (id.toLowerCase().includes(tok)) score += 3;
        else if (hay.includes(tok)) score += 1;
      }
      if (fileBoost.has(id)) score += tokens.length > 0 ? 5 : 2;
      if (score > 0) {
        scored.push({
          id,
          title,
          description: desc,
          url: `/${id}/`,
          score,
          acceptsAttached: fileBoost.has(id),
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 5);
  }

  async _callByokLlm(systemPrompt, userPrompt) {
    const cfg = this.providerConfig;
    const start = performance.now();
    const preset = PROVIDER_PRESETS[cfg.provider];
    if (!preset || cfg.provider === 'deterministic') return null;
    if (preset.requiresKey && !cfg.apiKey) {
      throw new Error(`API key required for provider "${cfg.provider}".`);
    }

    if (cfg.provider === 'gemini') {
      const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(cfg.model)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 280 },
        }),
      });
      if (!res.ok) {
        let detail = `Gemini HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          const msg = errJson?.error?.message;
          if (typeof msg === 'string' && msg) detail = `${detail}: ${msg}`;
        } catch {
          // Ignore JSON parse error.
        }
        throw new Error(detail);
      }
      const json = await res.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
      const meta = json?.usageMetadata;
      const usage = meta
        ? {
            inputTokens: Number(meta.promptTokenCount || 0),
            outputTokens: Number(meta.candidatesTokenCount || 0),
            totalTokens: Number(
              meta.totalTokenCount ||
                Number(meta.promptTokenCount || 0) + Number(meta.candidatesTokenCount || 0),
            ),
          }
        : null;
      this._record('llm.generate', cfg.model, 'OK', performance.now() - start, {
        provider: cfg.provider,
        ...(usage ? { tokens: usage } : {}),
      });
      return { text, usage };
    }

    if (cfg.provider === 'anthropic') {
      const res = await fetch(cfg.baseUrl || '/api/llm/proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model,
          api_key: cfg.apiKey,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
          max_tokens: 280,
        }),
      });
      if (!res.ok) throw new Error(`Anthropic proxy HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.content?.[0]?.text?.trim() || json?.text || '';
      const u = json?.usage;
      const usage = u
        ? {
            inputTokens: Number(u.input_tokens || 0),
            outputTokens: Number(u.output_tokens || 0),
            totalTokens: Number(u.input_tokens || 0) + Number(u.output_tokens || 0),
          }
        : null;
      this._record('llm.generate', cfg.model, 'OK', performance.now() - start, {
        provider: cfg.provider,
        ...(usage ? { tokens: usage } : {}),
      });
      return { text, usage };
    }

    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(cfg.baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 280,
      }),
    });
    if (!res.ok) throw new Error(`${cfg.provider} HTTP ${res.status}`);
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content?.trim() || '';
    const u = json?.usage;
    const usage = u
      ? {
          inputTokens: Number(u.prompt_tokens || 0),
          outputTokens: Number(u.completion_tokens || 0),
          totalTokens: Number(
            u.total_tokens || Number(u.prompt_tokens || 0) + Number(u.completion_tokens || 0),
          ),
        }
      : null;
    this._record('llm.generate', cfg.model, 'OK', performance.now() - start, {
      provider: cfg.provider,
      ...(usage ? { tokens: usage } : {}),
    });
    return { text, usage };
  }

  async runWorkflow(query, options = {}) {
    const startTotal = performance.now();
    const slyDataKeys = Object.keys(options.slyData || {});
    let manifest = this.manifest;
    if (!manifest) {
      try {
        manifest = await this.discover();
      } catch {
        manifest = { limits: { max_steps: 12 } };
      }
    }
    const maxSteps = Math.min(manifest?.limits?.max_steps || 12, 16);

    // Step 1: Coordinator
    this._record('agent.receive', 'toolbox_coordinator', 'OK', 4, {
      query,
      max_steps: maxSteps,
      inference_mode: this.providerConfig.provider,
      sly_data_keys: slyDataKeys,
      sly_data_redacted: true,
    });

    // Step 2: Tool Researcher
    const t2 = performance.now();
    const attachedFiles = Array.isArray(options.files) ? options.files : [];
    const matches = await this._searchTools(query, attachedFiles);
    this._record('agent.research', 'tool_researcher', 'OK', performance.now() - t2, {
      matched_count: matches.length,
      top_tool: matches[0]?.id || null,
      attached_files: attachedFiles.length,
    });

    // Step 3: Schema & Privacy Verifier
    const t3 = performance.now();
    const primary = matches[0] || null;
    let primarySchema = null;
    if (primary) {
      try {
        const schemaRes = await fetch(`/schemas/tools/${primary.id}.json`);
        if (schemaRes.ok) primarySchema = await schemaRes.json();
      } catch {
        // Ignore schema fetch failure in offline/partial mode.
      }
    }
    this._record('agent.verify', 'schema_verifier', 'OK', performance.now() - t3, {
      verified_tool: primary?.id || null,
      has_schema: Boolean(primarySchema),
      sly_data_policy: 'deny-cross-site',
      leaked_keys: 0,
    });

    // Step 4: Action Synthesizer (execute in-browser if Tier A/B + optional BYOK narrative)
    const t4 = performance.now();
    let execution = null;
    let executionNote = '';
    if (primary && this._toolExecutor) {
      try {
        const textInput =
          typeof options.text === 'string' && options.text.trim()
            ? options.text
            : attachedFiles.length === 0
              ? query
              : undefined;
        execution = await this.executeTool(primary.id, {
          text: textInput,
          rawFiles: attachedFiles,
        });

        // Optional 2-step tool chaining when the query connects two compatible actions
        const wantsChain = /\b(and|then|after|y|luego|despu[eé]s)\b/i.test(query);
        if (execution && wantsChain && matches.length > 1) {
          const primaryWords = new Set(primary.title.toLowerCase().split(/\s+/));
          const secondary = matches.slice(1).find((m) => {
            if (m.id === primary.id) return false;
            const words = m.title.toLowerCase().split(/\s+/);
            return words.some(
              (w) => w.length > 3 && !primaryWords.has(w) && query.toLowerCase().includes(w),
            );
          });
          if (secondary) {
            const tChain = performance.now();
            try {
              const nextFiles = (execution.outputs || []).map((out) => {
                const bin = atob(out.base64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                return new File([bytes], out.name, {
                  type: out.mimeType || 'application/octet-stream',
                });
              });
              let nextText = textInput;
              const firstOut = execution.outputs?.[0];
              if (
                firstOut &&
                (firstOut.mimeType.startsWith('text/') ||
                  firstOut.mimeType === 'application/x-subrip' ||
                  firstOut.mimeType === 'application/json')
              ) {
                const bin = atob(firstOut.base64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                nextText = new TextDecoder().decode(bytes);
              } else if (typeof execution.data === 'string') {
                nextText = execution.data;
              }
              const chained = await this.executeTool(secondary.id, {
                text: nextText,
                rawFiles: nextFiles.length > 0 ? nextFiles : attachedFiles,
              });
              if (chained) {
                this._record('agent.chain', secondary.id, 'OK', performance.now() - tChain, {
                  from: primary.id,
                  to: secondary.id,
                });
                execution = {
                  ...chained,
                  outputs: [...(execution.outputs || []), ...(chained.outputs || [])],
                  textSummary: `${primary.title} -> ${secondary.title}${chained.textSummary ? `: ${chained.textSummary}` : ''}`,
                };
              }
            } catch (chainErr) {
              this._record('agent.chain', secondary.id, 'WARN', performance.now() - tChain, {
                from: primary.id,
                reason: chainErr instanceof Error ? chainErr.message : String(chainErr),
              });
            }
          }
        }
      } catch (err) {
        executionNote = err instanceof Error ? err.message : String(err);
      }
    }

    const defaultSummary = primary
      ? execution
        ? `Executed ${primary.title} (${primary.url}) locally in your browser.${execution.textSummary ? ` ${execution.textSummary}` : ''}`
        : `Matched ${matches.length} browser-local tool(s). Primary recommendation: ${primary.title} (${primary.url}) — ${primary.description}.${executionNote ? ` (${executionNote})` : ''}`
      : `No exact tool match found for "${query}". Try keywords like pdf, image, json, resize, compress, or hash.`;

    let summary = defaultSummary;
    let usedByok = false;
    let byokError = '';
    let tokenUsage = null;
    if (this.providerConfig.provider !== 'deterministic' && primary) {
      try {
        const sys =
          'You are Action Synthesizer for tool.fenix.ninja. Summarize the matched browser tools and any real execution result concisely in 2-3 sentences using only the verified facts provided.';
        const execSnippet = execution
          ? `\nExecution output: ${execution.textSummary || JSON.stringify(execution.data).slice(0, 400)}`
          : executionNote
            ? `\nExecution note: ${executionNote}`
            : '';
        const usr = `User task: ${query}\nMatched tools: ${matches.map((m) => `${m.title} (${m.url}): ${m.description}`).join('; ')}${execSnippet}`;
        const llmResult = await this._callByokLlm(sys, usr);
        if (llmResult?.text) {
          summary = llmResult.text;
          usedByok = true;
          tokenUsage = llmResult.usage || null;
        }
      } catch (err) {
        byokError = err instanceof Error ? err.message : String(err);
        this._record('llm.fallback', this.providerConfig.model, 'WARN', 1, {
          reason: byokError,
        });
      }
    }

    const result = {
      ok: true,
      query,
      provider: this.providerConfig.provider,
      model: this.providerConfig.model,
      usedByok,
      byokError,
      tokenUsage,
      durationMs: Math.round(performance.now() - startTotal),
      matches,
      primary,
      primarySchema,
      execution,
      executionNote,
      summary,
      privacy: {
        slyDataPolicy: 'deny-cross-site',
        redactedKeys: slyDataKeys,
      },
    };
    this._record('agent.synthesize', 'action_synthesizer', 'OK', performance.now() - t4, {
      used_byok: usedByok,
      primary: primary?.id || null,
    });
    return result;
  }
}

export function attachOpenAgenticWebBridge(runtime = new OpenAgenticRuntime()) {
  if (typeof window !== 'undefined') {
    window.OpenAgenticWeb = {
      version: '0.3',
      discover: (url) => runtime.discover(url),
      validateManifest: (url) => runtime.validateManifest(url),
      listAgents: () => runtime.listAgents(),
      runWorkflow: (query, options) => runtime.runWorkflow(query, options),
      executeTool: (toolId, input) => runtime.executeTool(toolId, input),
      getTrace: () => runtime.getTrace(),
      clearTrace: () => runtime.clearTrace(),
      getProviderConfig: (includeSecret) => runtime.getProviderConfig(includeSecret),
      setProviderConfig: (cfg) => runtime.setProviderConfig(cfg),
      clearProviderConfig: () => runtime.clearProviderConfig(),
      subscribe: (fn) => runtime.subscribe(fn),
    };
  }
  return runtime;
}

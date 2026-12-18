import { execFile } from 'child_process';
import { promisify } from 'util';
import * as vscode from 'vscode';

const execFileAsync = promisify(execFile);

export type AiProviderMode =
  | 'disabled'
  | 'vscode-lm'
  | 'github-models'
  | 'claude-cli'
  | 'gemini-cli'
  | 'codex-cli'
  | 'custom-cli'
  | 'ollama'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'custom-openai';

const SECRET_KEY_PREFIX = 'deepgit.aiKey.';

export class AiService {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  getMode(): AiProviderMode {
    return vscode.workspace
      .getConfiguration('deepgit.features')
      .get<AiProviderMode>('aiProvider', 'disabled');
  }

  async configureInteractive(): Promise<void> {
    const items: Array<vscode.QuickPickItem & { mode: AiProviderMode; needsKey?: boolean }> = [
      {
        label: '$(copilot) IDE / Copilot Subscription (vscode.lm)',
        description: 'Zero API key — uses your active VS Code / Copilot subscription',
        mode: 'vscode-lm'
      },
      {
        label: '$(github) GitHub Account Subscription (GitHub Models)',
        description: 'Uses your VS Code GitHub sign-in session',
        mode: 'github-models'
      },
      {
        label: '$(terminal) Claude Subscription CLI (claude -p)',
        description: 'Uses your logged-in Claude Pro/Max CLI session',
        mode: 'claude-cli'
      },
      {
        label: '$(terminal) Gemini Subscription CLI (gemini -p)',
        description: 'Uses your logged-in Gemini CLI session',
        mode: 'gemini-cli'
      },
      {
        label: '$(terminal) Codex / ChatGPT Subscription CLI (codex exec)',
        description: 'Uses your logged-in OpenAI Codex CLI session',
        mode: 'codex-cli'
      },
      {
        label: '$(server) Ollama (Local Offline)',
        description: 'Runs locally on http://127.0.0.1:11434 — no key or internet',
        mode: 'ollama'
      },
      {
        label: '$(key) OpenAI API Key (BYOK)',
        description: 'Stored encrypted in VS Code SecretStorage',
        mode: 'openai',
        needsKey: true
      },
      {
        label: '$(key) Google Gemini API Key (BYOK)',
        description: 'Stored encrypted in VS Code SecretStorage',
        mode: 'gemini',
        needsKey: true
      },
      {
        label: '$(key) Anthropic API Key (BYOK)',
        description: 'Stored encrypted in VS Code SecretStorage',
        mode: 'anthropic',
        needsKey: true
      },
      {
        label: '$(key) Custom OpenAI-Compatible Endpoint (BYOK)',
        description: 'Configure base URL + model + SecretStorage key',
        mode: 'custom-openai',
        needsKey: true
      },
      {
        label: '$(circle-slash) Disable AI Features',
        description: 'Turn off all AI requests',
        mode: 'disabled'
      }
    ];

    const picked = await vscode.window.showQuickPick(items, {
      title: 'DeepGit: Connect AI Subscription or BYOK Key',
      placeHolder: `Current mode: ${this.getMode()}`
    });
    if (!picked) return;

    const cfg = vscode.workspace.getConfiguration('deepgit');
    if (picked.needsKey) {
      const existing = await this.secrets.get(`${SECRET_KEY_PREFIX}${picked.mode}`);
      const key = await vscode.window.showInputBox({
        title: `Enter API Key for ${picked.mode}`,
        prompt: existing
          ? 'Key is stored in SecretStorage. Enter a new key to replace it, or leave blank to keep existing.'
          : 'Stored securely in VS Code SecretStorage (never in settings.json).',
        password: true
      });
      if (key && key.trim()) {
        await this.secrets.store(`${SECRET_KEY_PREFIX}${picked.mode}`, key.trim());
      } else if (!existing) {
        vscode.window.showWarningMessage('No API key provided; keeping previous AI mode.');
        return;
      }

      if (picked.mode === 'custom-openai') {
        const endpoint = await vscode.window.showInputBox({
          title: 'Custom OpenAI-Compatible Base URL',
          value: cfg.get<string>('ai.endpoint', 'https://api.openai.com/v1')
        });
        if (endpoint) await cfg.update('ai.endpoint', endpoint.trim(), true);
      }
    }

    await cfg.update('features.aiProvider', picked.mode, true);
    vscode.window.showInformationMessage(`DeepGit AI connected via: ${picked.mode}`);
  }

  async complete(systemPrompt: string, userPrompt: string): Promise<string> {
    const mode = this.getMode();
    if (mode === 'disabled') {
      await this.configureInteractive();
      if (this.getMode() === 'disabled') {
        throw new Error('AI provider is disabled. Run "DeepGit: Configure AI & Subscription" to connect.');
      }
    }

    const activeMode = this.getMode();
    const cfg = vscode.workspace.getConfiguration('deepgit');
    const model = cfg.get<string>('ai.model', '').trim();

    switch (activeMode) {
      case 'vscode-lm':
        return this.callVsCodeLm(systemPrompt, userPrompt);
      case 'github-models':
        return this.callGitHubModels(systemPrompt, userPrompt, model || 'gpt-4o-mini');
      case 'claude-cli':
        return this.callCli('claude', ['-p', `${systemPrompt}\n\n${userPrompt}`]);
      case 'gemini-cli':
        return this.callCli('gemini', ['-p', `${systemPrompt}\n\n${userPrompt}`]);
      case 'codex-cli':
        return this.callCli('codex', ['exec', `${systemPrompt}\n\n${userPrompt}`]);
      case 'custom-cli': {
        const customCmd = cfg.get<string>('ai.customCliCommand', '').trim();
        if (!customCmd) throw new Error('Set deepgit.ai.customCliCommand to use custom-cli mode.');
        return this.callCli(customCmd, [`${systemPrompt}\n\n${userPrompt}`]);
      }
      case 'ollama': {
        const endpoint = cfg.get<string>('ai.endpoint', 'http://127.0.0.1:11434').replace(/\/+$/, '');
        return this.callOllama(endpoint, model || 'llama3.2', systemPrompt, userPrompt);
      }
      case 'openai': {
        const key = await this.requireSecret('openai');
        return this.callOpenAiCompat('https://api.openai.com/v1', key, model || 'gpt-4o-mini', systemPrompt, userPrompt);
      }
      case 'custom-openai': {
        const key = await this.requireSecret('custom-openai');
        const endpoint = cfg.get<string>('ai.endpoint', 'https://api.openai.com/v1').replace(/\/+$/, '');
        return this.callOpenAiCompat(endpoint, key, model || 'gpt-4o-mini', systemPrompt, userPrompt);
      }
      case 'gemini': {
        const key = await this.requireSecret('gemini');
        return this.callGeminiApi(key, model || 'gemini-2.5-flash', systemPrompt, userPrompt);
      }
      case 'anthropic': {
        const key = await this.requireSecret('anthropic');
        return this.callAnthropicApi(key, model || 'claude-3-5-sonnet-latest', systemPrompt, userPrompt);
      }
      default:
        throw new Error(`Unsupported AI provider mode: ${activeMode}`);
    }
  }

  private async requireSecret(mode: AiProviderMode): Promise<string> {
    const key = await this.secrets.get(`${SECRET_KEY_PREFIX}${mode}`);
    if (!key) {
      throw new Error(`Missing API key for ${mode}. Run "DeepGit: Configure AI & Subscription".`);
    }
    return key;
  }

  private async callVsCodeLm(systemPrompt: string, userPrompt: string): Promise<string> {
    const models = await vscode.lm.selectChatModels({});
    if (!models || models.length === 0) {
      throw new Error(
        'No VS Code Language Model available. Sign in to GitHub Copilot or choose another subscription/BYOK provider.'
      );
    }
    const model = models[0];
    const messages = [
      vscode.LanguageModelChatMessage.User(`${systemPrompt}\n\n${userPrompt}`)
    ];
    const cts = new vscode.CancellationTokenSource();
    const res = await model.sendRequest(messages, {}, cts.token);
    let out = '';
    for await (const chunk of res.text) {
      out += chunk;
    }
    return out.trim();
  }

  private async callGitHubModels(
    systemPrompt: string,
    userPrompt: string,
    model: string
  ): Promise<string> {
    const session = await vscode.authentication.getSession('github', ['user:email'], {
      createIfNone: true
    });
    return this.callOpenAiCompat(
      'https://models.inference.ai.azure.com',
      session.accessToken,
      model,
      systemPrompt,
      userPrompt
    );
  }

  private async callCli(cmd: string, args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync(cmd, args, {
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024
      });
      return stdout.trim();
    } catch (err) {
      throw new Error(`Subscription CLI "${cmd}" failed: ${String(err)}`);
    }
  }

  private async callOllama(
    baseUrl: string,
    model: string,
    systemPrompt: string,
    userPrompt: string
  ): Promise<string> {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { message?: { content?: string } };
    return (data.message?.content ?? '').trim();
  }

  private async callOpenAiCompat(
    baseUrl: string,
    apiKey: string,
    model: string,
    systemPrompt: string,
    userPrompt: string
  ): Promise<string> {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) throw new Error(`API HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return (data.choices?.[0]?.message?.content ?? '').trim();
  }

  private async callGeminiApi(
    apiKey: string,
    model: string,
    systemPrompt: string,
    userPrompt: string
  ): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }]
      })
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return (data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '').trim();
  }

  private async callAnthropicApi(
    apiKey: string,
    model: string,
    systemPrompt: string,
    userPrompt: string
  ): Promise<string> {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }]
      })
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    return (data.content?.map((c) => c.text ?? '').join('') ?? '').trim();
  }
}

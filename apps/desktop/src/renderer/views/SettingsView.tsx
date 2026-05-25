import { useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { Page, Card, Button, Badge } from '../ui';
import type { WebhookRegistration } from '@mobpilot/webhooks';

type ConfigStatus = 'checking' | 'configured' | 'unconfigured' | 'error';

function useServiceStatus(check: () => Promise<number>): ConfigStatus {
  const [status, setStatus] = useState<ConfigStatus>('checking');
  useEffect(() => {
    check()
      .then((code) => setStatus(code === 400 || code === 200 ? 'configured' : 'unconfigured'))
      .catch(() => setStatus('error'));
  }, [check]);
  return status;
}

function StatusBadge({ status }: { status: ConfigStatus }): JSX.Element {
  const map: Record<ConfigStatus, string> = {
    checking: 'pending',
    configured: 'passed',
    unconfigured: 'failed',
    error: 'failed',
  };
  return <Badge status={map[status]} />;
}

export function SettingsView(): JSX.Element {
  const checkAgent = useCallback(async () => {
    const res = await fetch('http://127.0.0.1:8686/api/v1/agent/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return res.status;
  }, []);

  const checkFigma = useCallback(async () => {
    const res = await fetch('http://127.0.0.1:8686/api/v1/figma/files/x/nodes/x/image');
    return res.status;
  }, []);

  const agentStatus = useServiceStatus(checkAgent);
  const figmaStatus = useServiceStatus(checkFigma);

  const [webhooks, setWebhooks] = useState<WebhookRegistration[]>([]);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookError, setWebhookError] = useState('');

  const loadWebhooks = useCallback(async () => {
    try {
      const list = await api.listWebhooks();
      setWebhooks(list);
    } catch {
      setWebhooks([]);
    }
  }, []);

  useEffect(() => { void loadWebhooks(); }, [loadWebhooks]);

  const handleRegister = async () => {
    setWebhookError('');
    try {
      const url = webhookUrl.trim();
      if (!url) { setWebhookError('URL is required'); return; }
      await api.registerWebhook(url);
      setWebhookUrl('');
      await loadWebhooks();
    } catch (e) {
      setWebhookError(e instanceof Error ? e.message : 'Failed to register webhook');
    }
  };

  const handleRemove = async (id: string) => {
    await api.removeWebhook(id);
    await loadWebhooks();
  };

  return (
    <Page title="Settings">
      <div className="space-y-6 max-w-2xl">

        <Card title="AI Agent">
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-300">Status:</span>
            <StatusBadge status={agentStatus} />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {agentStatus === 'unconfigured'
              ? 'Set CLAUDE_BIN and MCP_SERVER_PATH env vars, then restart MobPilot.'
              : agentStatus === 'configured'
              ? 'Claude AI agent is ready.'
              : agentStatus === 'checking'
              ? 'Checking agent configuration…'
              : 'Could not reach the API server.'}
          </p>
        </Card>

        <Card title="Figma">
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-300">Status:</span>
            <StatusBadge status={figmaStatus} />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {figmaStatus === 'unconfigured'
              ? 'Set FIGMA_TOKEN env var and restart MobPilot.'
              : figmaStatus === 'configured'
              ? 'Figma integration is ready.'
              : figmaStatus === 'checking'
              ? 'Checking Figma configuration…'
              : 'Could not reach the API server.'}
          </p>
        </Card>

        <Card title="Webhooks">
          <div className="mb-4 flex gap-2">
            <input
              type="url"
              placeholder="https://example.com/hook"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              className="flex-1 rounded border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <Button onClick={() => void handleRegister()} variant="primary" size="md">
              Register
            </Button>
          </div>
          {webhookError && (
            <p className="mb-2 text-xs text-red-400">{webhookError}</p>
          )}
          {webhooks.length === 0 ? (
            <p className="text-sm text-slate-500">No webhooks registered.</p>
          ) : (
            <ul className="space-y-2">
              {webhooks.map((wh) => (
                <li key={wh.id} className="flex items-center justify-between rounded border border-slate-700 bg-slate-900 px-3 py-2">
                  <div>
                    <div className="text-sm font-mono text-slate-200">{wh.url}</div>
                    <div className="text-xs text-slate-500">{wh.savedAt}</div>
                  </div>
                  <Button onClick={() => void handleRemove(wh.id)} variant="danger" size="sm">
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Page>
  );
}

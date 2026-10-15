import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';

import { appConfig, type AppConfig } from '../config/app.config.js';
import { validateAiConfig } from './assistant-config.js';

const PROBE_TIMEOUT_MS = 2000;

interface Probed {
  status: number;
  body: Record<string, unknown> | null;
}

/**
 * Startup check of the AI assistant's configuration.
 *
 *  1. Validates the `AI_SERVICE_*` settings: an invalid or unsafe combination stops the backend with a message listing every problem.
 *  2. If the assistant is configured, makes two harmless best-effort calls so a wrong setup shows in the first log lines, not in a customer's chat:
 *     `GET /health` (which model is loaded) and `POST /filter` with nothing to filter (does the service accept our key).
 *     An unreachable service only warns: it may be started after the backend, and requests answer 502 until then.
 * Nothing user-related is sent and nothing secret is logged.
 */
@Injectable()
export class AssistantStartupCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger('AssistantConfig');

  constructor(@Inject(appConfig.KEY) private readonly config: AppConfig) {}

  async onApplicationBootstrap(): Promise<void> {
    const report = validateAiConfig(this.config.ai, this.config.isProduction);
    for (const warning of report.warnings) this.logger.warn(warning);
    if (report.errors.length > 0) throw new Error(`AI assistant configuration is invalid:\n - ${report.errors.join('\n - ')}`);
    if (report.enabled) await this.probe();
  }

  private async probe(): Promise<void> {
    const { serviceUrl, serviceKey } = this.config.ai;
    const where = new URL(serviceUrl).host;

    const health = await this.call('/health', { method: 'GET' });
    if (!health) {
      this.logger.warn(`AI service not reachable at ${where} (start it: ai-assistant/run_service.bat). The assistant answers 502 until it is up.`);
      return;
    }
    if (health.status === 200 && health.body?.status === 'ok') {
      const { understander, model_dir: model, model_version: version, auth } = health.body;
      this.logger.log(`AI service reachable at ${where}: understander=${String(understander)} model=${String(model)} version=${String(version)} auth=${auth === true ? 'on' : 'off'}`);
      if (understander === 'keyword-baseline') this.logger.warn('AI service runs the keyword baseline + rules (no PhoBERT).');
      else if (version === null || version === undefined || version === 'unknown') this.logger.warn('AI service loaded an unversioned model (the old v0), not the v0.4 the integration targets. Check ECOBITE_MODEL_DIR on the AI service.');
      if (serviceKey && auth === false) this.logger.warn('AI_SERVICE_KEY is set here but the AI service has authentication OFF: set the same AI_SERVICE_KEY there.');
    } else {
      this.logger.warn(`AI service at ${where} answered /health with HTTP ${health.status} and an unexpected body: is AI_SERVICE_URL pointing at the AI service?`);
    }

    const auth = await this.call('/filter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(serviceKey ? { 'X-AI-Key': serviceKey } : {}) },
      body: JSON.stringify({ constraints: { avoid: [], kinds: {}, diet: [], block_all: false }, candidates: [] }),
    });
    if (auth?.status === 401) this.logger.error('AI service rejected AI_SERVICE_KEY (HTTP 401): the key here differs from the AI service\'s AI_SERVICE_KEY. Every chat will answer 502 until they match.');
    else if (auth && auth.status !== 200) this.logger.warn(`AI service answered the authentication check with HTTP ${auth.status}.`);
  }

  /** `null` = could not connect or timed out. Never throws. */
  private async call(path: string, init: RequestInit): Promise<Probed | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(`${this.config.ai.serviceUrl}${path}`, { ...init, signal: controller.signal });
      let body: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = await response.json();
        body = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        body = null;
      }
      return { status: response.status, body };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

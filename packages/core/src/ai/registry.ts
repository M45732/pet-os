import {
  ProviderRegistrySchema,
  type AuthType,
  type DeploymentEnvironment,
  type EnvironmentProviderConfig,
  type ProviderConsent,
  type ProviderId,
  type ProviderPolicy,
  type ProviderRegistry,
  type RuntimeMode,
} from '@pet-agent/protocol';
import { err, ok, type Result } from '../shared/result';

/**
 * Provider policy registry (plan 11.4, docs/PROVIDER_COMPLIANCE.md).
 * Default deny: a combination is allowed only if every rule below says yes.
 * Runtime overrides can only disable providers, never enable them.
 */

const CHECKED = '2026-12-19';
const PLAN = '2026-12-14';

const chatFeatures = { streaming: true, toolCalling: true, structuredOutput: true, vision: true };

export const PROVIDER_REGISTRY: ProviderRegistry = ProviderRegistrySchema.parse({
  version: 1,
  updatedOn: CHECKED,
  providers: [
    {
      id: 'openrouter',
      displayName: 'OpenRouter',
      status: 'approved',
      runtimeModes: ['managed_cloud', 'personal_local', 'personal_remote', 'self_hosted'],
      authTypes: ['managed_api', 'user_api_key'],
      background: { allowed: true, requiresConsent: false },
      commercialUse: 'yes',
      credentialStorage: { where: 'server_encrypted', retention: 'until the user deletes the key' },
      features: chatFeatures,
      limitations: [
        'no reselling of raw API access (terms sec. 7)',
        'commercial use requires the OpenRouter DPA',
        'prompt logging must stay off; zero data retention preferred',
        'some models restricted by region or organisation (terms sec. 5.7)',
      ],
      requiredConsents: ['ai_processing', 'third_country_transfer'],
      sources: [
        { url: 'https://openrouter.ai/terms', checkedOn: CHECKED },
        {
          url: 'https://openrouter.ai/docs/guides/administration/usage-accounting',
          checkedOn: CHECKED,
        },
      ],
      featureFlag: 'ai.provider.openrouter',
    },
    {
      id: 'openai_api',
      displayName: 'OpenAI API',
      status: 'restricted',
      runtimeModes: ['managed_cloud', 'personal_local', 'personal_remote', 'self_hosted'],
      authTypes: ['user_api_key'],
      background: { allowed: true, requiresConsent: false },
      commercialUse: 'yes',
      credentialStorage: { where: 'server_encrypted', retention: 'until the user deletes the key' },
      features: chatFeatures,
      limitations: ['terms re-check pending before approval (PROVIDER_COMPLIANCE.md)'],
      requiredConsents: ['ai_processing', 'third_country_transfer'],
      sources: [{ url: 'https://openai.com/policies/', checkedOn: PLAN }],
      featureFlag: 'ai.provider.openai_api',
    },
    {
      id: 'anthropic_api',
      displayName: 'Anthropic API',
      status: 'restricted',
      runtimeModes: ['managed_cloud', 'personal_local', 'personal_remote', 'self_hosted'],
      authTypes: ['user_api_key'],
      background: { allowed: true, requiresConsent: false },
      commercialUse: 'yes',
      credentialStorage: { where: 'server_encrypted', retention: 'until the user deletes the key' },
      features: chatFeatures,
      limitations: [
        'API keys from the Claude Console or a supported cloud provider only',
        'commercial terms re-check pending before approval',
      ],
      requiredConsents: ['ai_processing', 'third_country_transfer'],
      sources: [
        { url: 'https://code.claude.com/docs/en/legal-and-compliance', checkedOn: CHECKED },
        { url: 'https://www.anthropic.com/legal/commercial-terms', checkedOn: PLAN },
      ],
      featureFlag: 'ai.provider.anthropic_api',
    },
    {
      id: 'openai_siwc',
      displayName: 'OpenAI Sign in with ChatGPT',
      status: 'requires_partner_approval',
      runtimeModes: ['personal_local', 'personal_remote'],
      authTypes: ['official_subscription_oauth'],
      background: { allowed: true, requiresConsent: true },
      commercialUse: 'unclear',
      credentialStorage: { where: 'runner_local_only', retention: 'user controlled' },
      features: chatFeatures,
      limitations: [
        'tokens only via the official flow and only on user-controlled runtimes',
        'never behind a paid tier; no pooling of plan quotas',
        'hosted or paid apps need OpenAI approval via the interest form',
      ],
      requiredConsents: ['ai_processing', 'third_country_transfer', 'background_execution'],
      sources: [
        { url: 'https://openai.com/policies/sign-in-with-chatgpt-terms/', checkedOn: PLAN },
        { url: 'https://developers.openai.com/siwc', checkedOn: PLAN },
      ],
      featureFlag: 'ai.provider.openai_siwc',
    },
    {
      id: 'claude_subscription',
      displayName: 'Claude subscription (OAuth)',
      status: 'disabled',
      runtimeModes: [],
      authTypes: [],
      background: { allowed: false, requiresConsent: true },
      commercialUse: 'no',
      credentialStorage: { where: 'none', retention: 'never stored' },
      features: chatFeatures,
      limitations: [
        'third parties may not offer Claude.ai login or route requests through subscription credentials',
        'enabling needs written approval from Anthropic for this use case',
      ],
      requiredConsents: [],
      sources: [
        { url: 'https://code.claude.com/docs/en/legal-and-compliance', checkedOn: CHECKED },
        { url: 'https://www.anthropic.com/legal/consumer-terms', checkedOn: PLAN },
      ],
      featureFlag: 'ai.provider.claude_subscription',
    },
    ...(['ollama', 'lmstudio', 'openai_compatible'] as const).map((id) => ({
      id,
      displayName: {
        ollama: 'Ollama',
        lmstudio: 'LM Studio',
        openai_compatible: 'OpenAI-compatible endpoint',
      }[id],
      status: 'experimental' as const,
      runtimeModes: ['personal_local', 'personal_remote', 'self_hosted'] as RuntimeMode[],
      authTypes: ['local_inference'] as AuthType[],
      background: { allowed: true, requiresConsent: true },
      commercialUse: 'unclear' as const,
      credentialStorage: { where: 'runner_local_only' as const, retention: 'user controlled' },
      features: { streaming: true, toolCalling: false, structuredOutput: false, vision: false },
      limitations: ['model licences are the user’s responsibility'],
      requiredConsents: ['model_licence_responsibility'] as ProviderConsent[],
      sources: [
        {
          url: 'https://github.com/M45732/pet-os/blob/main/docs/PROVIDER_COMPLIANCE.md',
          checkedOn: CHECKED,
        },
      ],
      featureFlag: `ai.provider.${id}`,
    })),
    {
      id: 'stub',
      displayName: 'Offline stub (development and tests)',
      status: 'experimental',
      runtimeModes: ['managed_cloud', 'personal_local', 'personal_remote', 'self_hosted'],
      authTypes: ['managed_api'],
      background: { allowed: true, requiresConsent: false },
      commercialUse: 'no',
      credentialStorage: { where: 'none', retention: 'no credentials' },
      features: { streaming: false, toolCalling: false, structuredOutput: false, vision: false },
      limitations: ['deterministic canned replies, never enabled in staging or production'],
      requiredConsents: [],
      sources: [
        {
          url: 'https://github.com/M45732/pet-os/blob/main/docs/AGENT_ENGINE.md',
          checkedOn: CHECKED,
        },
      ],
      featureFlag: 'ai.provider.stub',
    },
  ],
});

/** Which providers each environment activates. The CI test checks staging/production. */
export const ENVIRONMENT_PROVIDER_CONFIGS: Record<
  DeploymentEnvironment,
  EnvironmentProviderConfig
> = {
  development: {
    environment: 'development',
    // Local inference only through a Personal Runner (runtime modes exclude managed_cloud).
    enabled: [
      'openrouter',
      'openai_api',
      'anthropic_api',
      'stub',
      'ollama',
      'lmstudio',
      'openai_compatible',
    ],
    allowRestricted: ['openai_api', 'anthropic_api'],
  },
  test: {
    environment: 'test',
    // Local inference only through a Personal Runner (runtime modes exclude managed_cloud).
    enabled: [
      'openrouter',
      'openai_api',
      'anthropic_api',
      'stub',
      'ollama',
      'lmstudio',
      'openai_compatible',
    ],
    allowRestricted: ['openai_api', 'anthropic_api'],
  },
  staging: { environment: 'staging', enabled: ['openrouter'], allowRestricted: [] },
  production: { environment: 'production', enabled: ['openrouter'], allowRestricted: [] },
};

export function policyOf(registry: ProviderRegistry, id: ProviderId): ProviderPolicy | null {
  return registry.providers.find((p) => p.id === id) ?? null;
}

/** Violations of the environment rules; empty means the config is valid. */
export function validateEnvironmentConfig(
  registry: ProviderRegistry,
  config: EnvironmentProviderConfig,
): string[] {
  const problems: string[] = [];
  const strict = config.environment === 'staging' || config.environment === 'production';
  for (const id of config.enabled) {
    const policy = policyOf(registry, id);
    if (!policy) {
      problems.push(`${id}: not in registry`);
      continue;
    }
    if (policy.status === 'approved') continue;
    if (policy.status === 'restricted' && config.allowRestricted.includes(id)) continue;
    if (!strict && policy.status === 'experimental') continue;
    problems.push(`${id}: status ${policy.status} may not be enabled in ${config.environment}`);
  }
  for (const id of config.allowRestricted) {
    if (!config.enabled.includes(id)) problems.push(`${id}: allowRestricted without enabled`);
  }
  return problems;
}

export interface ActivationRequest {
  provider: ProviderId;
  runtimeMode: RuntimeMode;
  authType: AuthType;
  background: boolean;
  consents: readonly ProviderConsent[];
}

export type ActivationDenial =
  | 'unknown_provider'
  | 'not_released'
  | 'not_enabled_in_environment'
  | 'disabled_at_runtime'
  | 'runtime_mode_not_allowed'
  | 'auth_type_not_allowed'
  | 'background_not_allowed'
  | 'consent_missing';

/**
 * Default-deny decision for one provider combination. `disabledAtRuntime` is the
 * server-side override list: it can only take providers away.
 */
export function canActivate(
  registry: ProviderRegistry,
  config: EnvironmentProviderConfig,
  disabledAtRuntime: readonly ProviderId[],
  req: ActivationRequest,
): Result<ProviderPolicy, { code: ActivationDenial; message: string }> {
  const deny = (code: ActivationDenial, message: string) => err({ code, message });
  const policy = policyOf(registry, req.provider);
  if (!policy) return deny('unknown_provider', req.provider);
  if (policy.status === 'disabled' || policy.status === 'requires_partner_approval') {
    return deny('not_released', `${req.provider} is ${policy.status}`);
  }
  if (!config.enabled.includes(req.provider)) {
    return deny(
      'not_enabled_in_environment',
      `${req.provider} not enabled in ${config.environment}`,
    );
  }
  const single = {
    ...config,
    enabled: [req.provider],
    allowRestricted: config.allowRestricted.filter((id) => id === req.provider),
  };
  if (validateEnvironmentConfig(registry, single).length > 0) {
    return deny('not_released', `${req.provider} is ${policy.status}`);
  }
  if (disabledAtRuntime.includes(req.provider)) {
    return deny('disabled_at_runtime', `${req.provider} disabled by kill switch`);
  }
  if (!policy.runtimeModes.includes(req.runtimeMode)) {
    return deny('runtime_mode_not_allowed', `${req.runtimeMode} not allowed for ${req.provider}`);
  }
  if (!policy.authTypes.includes(req.authType)) {
    return deny('auth_type_not_allowed', `${req.authType} not allowed for ${req.provider}`);
  }
  if (req.background && !policy.background.allowed) {
    return deny('background_not_allowed', `${req.provider} may not run in the background`);
  }
  const needed = [...policy.requiredConsents];
  if (req.background && policy.background.requiresConsent) needed.push('background_execution');
  const missing = needed.filter((c) => !req.consents.includes(c));
  if (missing.length > 0) return deny('consent_missing', missing.join(','));
  return ok(policy);
}

/** Providers a user may connect with their own API key in this environment. */
export function byokProviders(
  registry: ProviderRegistry,
  config: EnvironmentProviderConfig,
  disabledAtRuntime: readonly ProviderId[],
): ProviderPolicy[] {
  return registry.providers.filter(
    (p) =>
      p.authTypes.includes('user_api_key') &&
      canActivate(registry, config, disabledAtRuntime, {
        provider: p.id,
        runtimeMode: 'managed_cloud',
        authType: 'user_api_key',
        background: false,
        consents: p.requiredConsents,
      }).ok,
  );
}

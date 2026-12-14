# Provider compliance

Snapshot of provider terms as stated in MASTER_PROMPT 11.5 (dated 2026-12-14). **Each line must be re-checked against the source before implementation**; the "checked" column records our own verification.

| Provider / use | Status | Key rules | Sources | Checked by us |
|---|---|---|---|---|
| OpenRouter API (managed and BYOK) | intended `approved` | regular API use; data handling per underlying provider | https://openrouter.ai/terms | not yet (phase 5) |
| OpenAI API (API key) | intended `approved` | regular API use | https://openai.com/policies/ | not yet |
| Anthropic API (API key) | intended `approved` | keys via Claude Console or supported cloud provider | https://www.anthropic.com/legal/commercial-terms | not yet |
| Ollama, LM Studio, OpenAI-compatible | `experimental` | model licences are the user's responsibility; UI must say so | per model | not yet |
| OpenAI "Sign in with ChatGPT" (SIWC) | `requires_partner_approval`, flag off | tokens only via official flow, stored only locally under user control; requests only from user-controlled runtime (runner); background use only with explicit consent; must not sit behind a paid tier; no pooling; data minimisation; no children's data; paid or hosted apps apply via interest form; one OAuth client per environment and an opaque host id; no unofficial client ids, session cookies or browser automation | https://openai.com/policies/sign-in-with-chatgpt-terms/ · https://developers.openai.com/siwc · https://developers.openai.com/siwc/request-client-id · https://developers.openai.com/siwc/token-sharing-open-source · https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms · https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations | not yet |
| Claude subscriptions (Free, Pro, Max) via OAuth | `disabled` | subscriber OAuth is for Claude Code and Anthropic's own apps; third parties may not offer Claude.ai login or route requests through users' subscription credentials; products use API keys | https://code.claude.com/docs/en/legal-and-compliance · https://www.anthropic.com/legal/consumer-terms · https://www.anthropic.com/legal/commercial-terms | not yet |

## Claude usage categories (kept separate)
1. **Regular API use** (API key, commercial terms): allowed path.
2. **Personal use of the official Claude Code client** by a developer: outside the product.
3. **Hosting the unmodified Claude Code client** with users' subscriptions as the pet's AI backend: disabled.
4. **Automated use of a subscription as backend of a third-party product**: disabled.
Enabling 3 or 4 requires written approval from Anthropic for exactly this use case.

## Process
- Before a provider is set to `approved`, the owner of this doc re-reads the sources, records date and findings here, and updates the registry entry in the same PR.
- Any term change found later → set to `restricted` or `disabled` first, then evaluate.

# Managed Pet Pods (phase 11, concept)

Status: concept only (plan 11.7). Nothing is built, priced or offered. Commercial managed hosting with personal AI subscriptions stays off until each provider agrees in writing. Technical isolation does not prove contractual permission.

## 1. Four kinds of runtime, kept apart

| Kind                                | Who runs it                      | Whose account pays the machine | Available now                                    | Subscriptions allowed                                 |
| ----------------------------------- | -------------------------------- | ------------------------------ | ------------------------------------------------ | ----------------------------------------------------- |
| User VPS                            | the user                         | the user                       | yes: runner Docker image, `docs/SELF_HOSTING.md` | per provider rules; tokens stay on the user's machine |
| Runtime in the user's cloud account | the user (we provide a template) | the user                       | template not built                               | same as user VPS                                      |
| Container managed by us             | us                               | us, recharged to the user      | no                                               | **no**, until written provider approval               |
| VM managed by us                    | us                               | us, recharged to the user      | no                                               | **no**, until written provider approval               |

Only the first two are "user-controlled runtimes" in the sense of the SIWC rules. A pod we manage is not, even if only the user can reach it.

## 2. What a managed pod would be

One isolated runner per user, created on request and deleted with the account:

- **Isolation:** one microVM (e.g. Firecracker-based) or gVisor container per user; no shared processes, file systems or network namespaces; egress only to the API and to providers allowed by the registry.
- **Identity:** the pod pairs like any runner (ADR 0009) with its own Ed25519 key; the pairing code is created by the server for the user, the key never leaves the pod.
- **Credentials:** API keys (BYOK) only; sealed with a per-pod key held in a KMS; no subscription tokens (section 1).
- **Limits:** CPU, memory, disk and monthly cost caps per plan; idle pods stop after 30 minutes and start on the next task.
- **Data:** the pod holds no memories or chat; the server sends what a task needs in the signed envelope, as today.
- **Deletion:** account deletion stops and destroys the pod and its volume; the KMS key is scheduled for deletion.
- **Region:** EU only (O-9).

## 3. Why not now

- Provider terms: SIWC needs partner approval and user-controlled runtimes; Claude subscriptions may not be intermediated (see `docs/SUBSCRIPTION_INTEGRATIONS.md`). Without subscriptions a pod only adds what the managed worker already does with API keys.
- Cost and operations: per-user machines need a paid cloud account, KMS, image signing, patching and abuse handling (crypto mining, outbound spam).
- Plan 30 lists it after phase 10 and only after provider approval.

## 4. What can be prepared without approval

- The runner image is already multi-arch and runs as a non-root user (`apps/runner/Dockerfile`).
- A template for the user's own cloud account (e.g. a single small VM with the runner and automatic updates) can follow once the owner picks one cloud; no account is created by agents.

## 5. Open owner decisions

- Whether managed pods are wanted at all, and with which cloud.
- Pricing (must not gate basic pet features, plan 20).

# Self-hosting a Personal Runner

Deutsch unten. How it works: [PERSONAL_RUNTIME.md](PERSONAL_RUNTIME.md).

## 1. Pair

1. In the web app open **Runner → Create pairing code**. The code is valid for 10 minutes and works once.
2. On the machine that will run it:

```sh
# Node 26: build from this repo
pnpm install && pnpm --filter @pet-agent/runner build
export PET_RUNNER_MODEL=llama3.2          # local model in Ollama
node apps/runner/dist/pet-runner.js pair --server https://<your pet-agent> --code ABCD-2345 --name "Home PC"
node apps/runner/dist/pet-runner.js run
```

3. In the web app tick **Let my runner write the replies** (and, for local models, the licence/background consent).

Add `--remote` when the runner runs on a server you rent (`personal_remote`) rather than at home (`personal_local`).

## 2. Docker (amd64 and arm64)

```sh
docker buildx build --platform linux/amd64,linux/arm64 -f apps/runner/Dockerfile -t pet-runner .
docker volume create pet-runner
# Pair once (interactive), then run detached
docker run --rm -v pet-runner:/state -e PET_RUNNER_MODEL=llama3.2 \
  -e PET_RUNNER_BASE_URL=http://host.docker.internal:11434/v1 \
  pet-runner pair --server https://<your pet-agent> --code ABCD2345 --name nas
docker run -d --restart unless-stopped --name pet-runner -v pet-runner:/state \
  -e PET_RUNNER_MODEL=llama3.2 -e PET_RUNNER_BASE_URL=http://host.docker.internal:11434/v1 pet-runner
```

On Linux add `--add-host=host.docker.internal:host-gateway` to reach Ollama on the host. With a cloud key instead of a local model, mount the key as a file: `-e PET_RUNNER_PROVIDER=openrouter -e PET_RUNNER_API_KEY_FILE=/run/secrets/key -v ./key:/run/secrets/key:ro`.

## 3. Configuration

| Variable                                         | Default                                                                  | Meaning                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `PET_RUNNER_PROVIDER`                            | `ollama`                                                                 | `ollama`, `lmstudio`, `openai_compatible`, `openrouter`, `openai_api`, `anthropic_api` (subscription logins are never allowed) |
| `PET_RUNNER_MODEL`                               | provider default                                                         | required for local providers                                                                                                   |
| `PET_RUNNER_API_KEY` / `PET_RUNNER_API_KEY_FILE` | –                                                                        | required for cloud providers; prefer the file                                                                                  |
| `PET_RUNNER_BASE_URL`                            | Ollama `http://localhost:11434/v1`, LM Studio `http://localhost:1234/v1` | required for `openai_compatible`                                                                                               |
| `PET_RUNNER_STATE_DIR`                           | `~/.pet-runner` (`/state` in Docker)                                     | identity, `PAUSED`, `audit.jsonl`                                                                                              |
| `PET_RUNNER_PASSPHRASE`                          | –                                                                        | encrypts the identity file                                                                                                     |
| `PET_RUNNER_MAX_TASKS_PER_HOUR`                  | 60                                                                       | local limit                                                                                                                    |
| `PET_RUNNER_MAX_OUTPUT_TOKENS`                   | 512                                                                      | local cap on top of the server budget                                                                                          |
| `PET_RUNNER_PAUSED`                              | –                                                                        | `1` = take no tasks                                                                                                            |

Commands: `pair`, `run`, `status`, `pause`, `resume`, `unpair`, `help`. `run` exits with code 3 when the runner was disconnected in the web app.

## 4. Operator side (pet-agent server)

Generate the envelope signing key once with `pnpm runner:keygen` and store the printed `RUNNER_SIGNING_KEY` in the web app's secret store (DEPLOYMENT.md). Without it the runner endpoints answer `503`. Rotating the key requires re-pairing all runners.

---

## Deutsch: Kurzanleitung

1. Web-App → **Runner → Kopplungscode erzeugen** (10 Minuten gültig, einmalig).
2. Auf deinem Gerät: `PET_RUNNER_MODEL=llama3.2 pet-runner pair --server https://… --code ABCD-2345`, danach `pet-runner run` (oder per Docker wie oben).
3. Web-App → „Mein Runner soll die Antworten schreiben" anhaken, für lokale Modelle zusätzlich die Lizenz-Einwilligung.

Trennen: Runner-Seite → Trennen. Pausieren: `pet-runner pause`. Schlüssel bleiben auf deinem Gerät.

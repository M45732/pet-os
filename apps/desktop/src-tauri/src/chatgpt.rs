//! Sign in with ChatGPT and requests on the user's ChatGPT plan (ADR 0029).
//!
//! OpenAI's flow for locally hosted apps: system browser, PKCE, loopback
//! callback, a client id issued to this user. Tokens stay in the OS credential
//! store and in this module; the WebView never sees them.
//! https://developers.openai.com/siwc/token-sharing-open-source

use crate::secrets::{self, SecretStore};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const ISSUER: &str = "https://auth.openai.com";
const RESOURCE: &str = "https://api.openai.com/v1";
/// Entry point of the first registration, never saved as our client id.
const FIRST_CLIENT: &str = "dynamic_agent_client";
const APP_NAME: &str = "pet-agent";
const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const CALLBACK: &str = "/auth/callback";
pub const USAGE_PAGE: &str = "https://chatgpt.com/settings/usage";

/// Credential store keys. The WebView may not touch this prefix (`lib.rs`).
pub const KEY_PREFIX: &str = "chatgpt.";
const HOST_KEY: &str = "chatgpt.host";
const ACCOUNT_KEY: &str = "chatgpt.account";
const TOKENS_KEY: &str = "chatgpt.tokens";

const SIGN_IN_TIME: Duration = Duration::from_secs(5 * 60);
/// Access tokens live one hour; renew a little earlier.
const RENEW_EARLY: u64 = 120;
/// Everything except ChatGPT's answers.
const SHORT_REQUEST: Duration = Duration::from_secs(30);
/// Shorter than the lease in `chat-reply-handlers.ts`.
const CHAT_TIME: Duration = Duration::from_secs(150);
const MAX_ANSWER_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AiFailure {
    /// OpenAI cannot be reached.
    Offline,
    SignedOut,
    SignInFailed,
    /// Not finished in time, or the user stopped it.
    SignInStopped,
    /// The user declined in the browser.
    SignInDenied,
    /// The browser returned another account than the saved one.
    OtherAccount,
    /// Signed in, but without permission to use the plan.
    NoPlanAccess,
    NotEligible,
    Limit,
    Unavailable,
    /// OpenAI refused the request itself.
    Refused,
    /// ChatGPT's answer is no valid step.
    Confused,
    TooManySteps,
    Stopped,
    Busy,
}

type Result<T> = std::result::Result<T, AiFailure>;

/// Survives signing out: OpenAI wants the same client reused for an account.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Account {
    client_id: String,
    subject: String,
    email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    id_token: String,
    /// Unix seconds.
    expires_at: u64,
    plan: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Status {
    signed_in: bool,
    /// The user allowed using the ChatGPT plan.
    plan: bool,
    email: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Model {
    id: String,
    name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    System,
    User,
    Assistant,
}

#[derive(Debug, Deserialize)]
pub struct ChatLine {
    role: Role,
    content: String,
}

pub struct ChatGpt {
    agent: ureq::Agent,
    auth: String,
    api: String,
    store: Box<dyn SecretStore + Send + Sync>,
    /// Refresh tokens rotate, so only one renewal at a time.
    renewing: Mutex<()>,
    signing_in: Mutex<()>,
}

struct Reply {
    status: u16,
    body: Value,
}

/// HTTPS with the system's TLS, also for our own API (`remote.rs`).
pub fn agent() -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        // A redirect must never carry a token elsewhere.
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(120)))
        .timeout_recv_body(Some(Duration::from_secs(180)))
        .build()
        .into()
}

impl ChatGpt {
    pub fn new() -> Self {
        Self::with(ISSUER, RESOURCE, Box::new(secrets::OsStore))
    }

    fn with(auth: &str, api: &str, store: Box<dyn SecretStore + Send + Sync>) -> Self {
        ChatGpt {
            agent: agent(),
            auth: auth.into(),
            api: api.into(),
            store,
            renewing: Mutex::new(()),
            signing_in: Mutex::new(()),
        }
    }

    fn load<T: serde::de::DeserializeOwned>(&self, key: &str) -> Option<T> {
        let text = secrets::read(&*self.store, key).ok().flatten()?;
        serde_json::from_str(&text).ok()
    }

    fn save(&self, key: &str, value: &impl Serialize) -> Result<()> {
        let text = serde_json::to_string(value).map_err(|_| AiFailure::SignInFailed)?;
        secrets::write(&*self.store, key, &text).map_err(|_| AiFailure::SignInFailed)
    }

    /// Opaque id of this installation, not derived from the user.
    fn host_id(&self) -> Result<String> {
        if let Some(id) = self.load::<String>(HOST_KEY) {
            return Ok(id);
        }
        let id = crate::remote::uuid().ok_or(AiFailure::SignInFailed)?;
        let id = format!("urn:uuid:{id}");
        self.save(HOST_KEY, &id)?;
        Ok(id)
    }

    pub fn status(&self) -> Status {
        let tokens: Option<Tokens> = self.load(TOKENS_KEY);
        let account: Option<Account> = self.load(ACCOUNT_KEY);
        Status {
            signed_in: tokens.is_some(),
            plan: tokens.is_some_and(|t| t.plan),
            email: account.and_then(|a| a.email),
        }
    }

    /// Signed in and allowed to use the plan.
    pub fn ready(&self) -> bool {
        self.status().plan
    }

    /// The chosen model if the account still has it, else OpenAI's first.
    pub fn model_or_stop(
        self: &Arc<Self>,
        chosen: Option<&str>,
        stop: &AtomicBool,
    ) -> Result<String> {
        let models = self.or_stop(|| stop.load(Ordering::Relaxed), |me, _| me.models())?;
        let found = models.iter().find(|m| Some(m.id.as_str()) == chosen);
        let model = found.or(models.first()).ok_or(AiFailure::Unavailable)?;
        Ok(model.id.clone())
    }

    /// Opens the browser through `open` and waits for the user to finish there.
    /// `other` registers another account instead of the saved one.
    pub fn sign_in(
        &self,
        other: bool,
        stop: &AtomicBool,
        open: impl Fn(&str) -> bool,
    ) -> Result<Status> {
        let _one = self.signing_in.try_lock().map_err(|_| AiFailure::Busy)?;
        let known: Option<Account> = self.load(ACCOUNT_KEY).filter(|_| !other);
        let old: Option<Tokens> = self.load(TOKENS_KEY).filter(|_| !other);

        let failed = |_| AiFailure::SignInFailed;
        let listener = TcpListener::bind("127.0.0.1:0").map_err(failed)?;
        listener.set_nonblocking(true).map_err(failed)?;
        let port = listener.local_addr().map_err(failed)?.port();
        let redirect = format!("http://127.0.0.1:{port}{CALLBACK}");
        let (state, nonce, verifier) = (token()?, token()?, token()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));

        let host = self.host_id()?;
        let mut query = vec![
            ("ext_agent_host_id", host.as_str()),
            ("response_type", "code"),
            ("redirect_uri", &redirect),
            ("scope", SCOPES),
            ("resource", RESOURCE),
            ("state", &state),
            ("nonce", &nonce),
            ("code_challenge_method", "S256"),
            ("code_challenge", &challenge),
        ];
        match &known {
            None => query.extend([("client_id", FIRST_CLIENT), ("agent_name_hint", APP_NAME)]),
            Some(account) => {
                query.push(("client_id", &account.client_id));
                if let Some(email) = &account.email {
                    query.push(("login_hint", email));
                }
                match &old {
                    // The plan was declined before: ask for it again.
                    Some(t) if !t.plan => query.push(("prompt", "consent")),
                    Some(t) => query.push(("id_token_hint", &t.id_token)),
                    None => {}
                }
            }
        }
        let page =
            url::Url::parse_with_params(&format!("{}/api/accounts/authorize", self.auth), query)
                .map_err(|_| AiFailure::SignInFailed)?;
        if !open(page.as_str()) {
            return Err(AiFailure::SignInFailed);
        }

        let back = wait_for_callback(&listener, &state, stop)?;
        if let Some(error) = back.error {
            return Err(if error == "access_denied" {
                AiFailure::SignInDenied
            } else {
                AiFailure::SignInFailed
            });
        }
        let client_id = match (&known, back.client_id) {
            (None, Some(id)) if id != FIRST_CLIENT => id,
            (Some(a), None) => a.client_id.clone(),
            (Some(a), Some(id)) if id == a.client_id => id,
            _ => return Err(AiFailure::SignInFailed),
        };
        let code = back.code.ok_or(AiFailure::SignInFailed)?;
        let reply = self.form(
            "/api/accounts/oauth/token",
            &[
                ("grant_type", "authorization_code"),
                ("client_id", &client_id),
                ("code", &code),
                ("code_verifier", &verifier),
                ("redirect_uri", &redirect),
                ("resource", RESOURCE),
            ],
        )?;
        if reply.status != 200 {
            return Err(AiFailure::SignInFailed);
        }
        let mut tokens = read_tokens(&reply.body, None).ok_or(AiFailure::SignInFailed)?;
        let who = self.check_id_token(&tokens.id_token, &client_id, &nonce)?;
        if known.is_some_and(|a| a.subject != who.sub) {
            return Err(AiFailure::OtherAccount);
        }
        tokens.plan = has_plan(&reply.body);
        let _renewal = self.renewing.lock();
        self.save(
            ACCOUNT_KEY,
            &Account {
                client_id,
                subject: who.sub,
                email: who.email,
            },
        )?;
        self.save(TOKENS_KEY, &tokens)?;
        Ok(self.status())
    }

    /// Signature, issuer, audience, expiry and nonce.
    fn check_id_token(&self, token: &str, client_id: &str, nonce: &str) -> Result<Identity> {
        use jsonwebtoken::{
            Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet,
        };
        let failed = |_| AiFailure::SignInFailed;
        let keys = self.get(&format!("{}/.well-known/jwks.json", self.auth), None)?;
        let keys: JwkSet =
            serde_json::from_value(keys.body).map_err(|_| AiFailure::SignInFailed)?;
        let header = decode_header(token).map_err(failed)?;
        let key = header.kid.as_deref().and_then(|kid| keys.find(kid));
        let key = DecodingKey::from_jwk(key.ok_or(AiFailure::SignInFailed)?).map_err(failed)?;
        let mut rules = Validation::new(Algorithm::RS256);
        rules.set_audience(&[client_id]);
        rules.set_issuer(&[ISSUER]);
        rules.set_required_spec_claims(&["exp", "aud", "iss", "sub"]);
        let who = decode::<Identity>(token, &key, &rules)
            .map_err(failed)?
            .claims;
        if who.nonce.as_deref() == Some(nonce) {
            Ok(who)
        } else {
            Err(AiFailure::SignInFailed)
        }
    }

    /// Ends the session at OpenAI and here. `false`: OpenAI did not confirm.
    pub fn sign_out(&self) -> Result<bool> {
        let _renewal = self.renewing.lock();
        let tokens: Option<Tokens> = self.load(TOKENS_KEY);
        let account: Option<Account> = self.load(ACCOUNT_KEY);
        let mut confirmed = true;
        if let (Some(t), Some(a)) = (tokens, account) {
            let form = [
                ("token", t.refresh_token.as_str()),
                ("token_type_hint", "refresh_token"),
                ("client_id", &a.client_id),
            ];
            confirmed = (0..2).any(|_| {
                self.form("/api/accounts/oauth/revoke", &form)
                    .is_ok_and(|r| r.status == 200)
            });
        }
        secrets::remove(&*self.store, TOKENS_KEY).map_err(|_| AiFailure::Unavailable)?;
        Ok(confirmed)
    }

    /// A valid access token, renewed when needed or when `rejected` was refused.
    fn access_token(&self, rejected: Option<&str>) -> Result<String> {
        let _renewal = self.renewing.lock();
        let tokens: Tokens = self.load(TOKENS_KEY).ok_or(AiFailure::SignedOut)?;
        let account: Account = self.load(ACCOUNT_KEY).ok_or(AiFailure::SignedOut)?;
        if !tokens.plan {
            return Err(AiFailure::NoPlanAccess);
        }
        let fresh = tokens.expires_at > unix_now() + RENEW_EARLY;
        if fresh && rejected != Some(&tokens.access_token) {
            return Ok(tokens.access_token);
        }
        let reply = self.form(
            "/api/accounts/oauth/token",
            &[
                ("grant_type", "refresh_token"),
                ("client_id", &account.client_id),
                ("refresh_token", &tokens.refresh_token),
                ("resource", RESOURCE),
            ],
        )?;
        if reply.status != 200 {
            let error = &reply.body["error"];
            let code = error.as_str().or(error["code"].as_str()).unwrap_or("");
            const DEAD: &[&str] = &[
                "invalid_grant",
                "invalid_refresh_token",
                "token_expired",
                "refresh_token_expired",
                "refresh_token_invalidated",
                "refresh_token_reused",
            ];
            if DEAD.contains(&code) {
                let _ = secrets::remove(&*self.store, TOKENS_KEY);
                return Err(AiFailure::SignedOut);
            }
            return Err(AiFailure::Unavailable);
        }
        let mut new = read_tokens(&reply.body, Some(&tokens)).ok_or(AiFailure::Unavailable)?;
        new.plan = reply.body["scope"].is_null() || has_plan(&reply.body);
        self.save(TOKENS_KEY, &new)?;
        if new.plan {
            Ok(new.access_token)
        } else {
            Err(AiFailure::NoPlanAccess)
        }
    }

    /// Models of this account, in OpenAI's order.
    pub fn models(&self) -> Result<Vec<Model>> {
        let url = format!("{}/models", self.api);
        let mut token = self.access_token(None)?;
        let mut reply = self.get(&url, Some(&token))?;
        if reply.status == 401 {
            token = self.access_token(Some(&token))?;
            reply = self.get(&url, Some(&token))?;
        }
        if reply.status != 200 {
            return Err(refusal(reply.status, &reply.body));
        }
        let listed = reply.body["models"].as_array().cloned().unwrap_or_default();
        Ok(listed
            .iter()
            .filter(|m| m["visibility"] == "list")
            .filter_map(|m| {
                let id = m["slug"].as_str()?;
                Some(Model {
                    id: id.into(),
                    name: m["display_name"].as_str().unwrap_or(id).into(),
                })
            })
            .collect())
    }

    /// `answer`, but back at once when `stop` says so. The work runs on its own
    /// thread, because a silent connection cannot be interrupted. A token renewal
    /// under way still finishes there and is saved, or its new token would be lost.
    pub fn answer_or_stop(
        self: &Arc<Self>,
        model: &str,
        instructions: &str,
        input: &[Value],
        schema: Option<&Value>,
        stop: impl Fn() -> bool,
    ) -> Result<String> {
        let (model, instructions) = (model.to_string(), instructions.to_string());
        let (input, schema) = (input.to_vec(), schema.cloned());
        self.or_stop(stop, move |me, quit| {
            me.answer(&model, &instructions, &input, schema.as_ref(), quit)
        })
    }

    /// Runs `work` on its own thread and is back at once when `stop` says so.
    fn or_stop<T: Send + 'static>(
        self: &Arc<Self>,
        stop: impl Fn() -> bool,
        work: impl FnOnce(&Self, &AtomicBool) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let given_up = Arc::new(AtomicBool::new(false));
        let (send, receive) = mpsc::channel();
        let (me, quit) = (self.clone(), given_up.clone());
        std::thread::spawn(move || {
            let _ = send.send(work(&me, &quit));
        });
        loop {
            match receive.recv_timeout(Duration::from_millis(100)) {
                Ok(answer) => return answer,
                Err(mpsc::RecvTimeoutError::Disconnected) => return Err(AiFailure::Unavailable),
                Err(mpsc::RecvTimeoutError::Timeout) if stop() => {
                    given_up.store(true, Ordering::Relaxed);
                    return Err(AiFailure::Stopped);
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        }
    }

    /// A chat reply (ADR 0034). The plan's API knows no system messages, so those
    /// become the instructions. Gives up before the server's lease ends.
    pub fn chat(self: &Arc<Self>, model: &str, messages: &[ChatLine]) -> Result<String> {
        let end = Instant::now() + CHAT_TIME;
        let (system, talk): (Vec<_>, Vec<_>) =
            messages.iter().partition(|m| m.role == Role::System);
        let system: Vec<&str> = system.iter().map(|m| m.content.as_str()).collect();
        let talk: Vec<Value> = talk
            .iter()
            .map(|m| json!({"role": m.role, "content": m.content}))
            .collect();
        self.answer_or_stop(model, &system.join("\n\n"), &talk, None, || {
            Instant::now() > end
        })
        .map_err(|e| match e {
            AiFailure::Stopped => AiFailure::Unavailable,
            other => other,
        })
    }

    /// One streamed answer. `schema` is the JSON shape the answer should have.
    fn answer(
        &self,
        model: &str,
        instructions: &str,
        input: &[Value],
        schema: Option<&Value>,
        stop: &AtomicBool,
    ) -> Result<String> {
        let mut body = json!({
            "model": model,
            "instructions": instructions,
            "input": input,
            "store": false,
            "stream": true,
        });
        if let Some(schema) = schema {
            body["text"] = json!({"format": {"type": "json_schema", "name": "step", "strict": true, "schema": schema}});
        }
        let mut token = self.access_token(None)?;
        let mut renewed = false;
        let mut pauses = [1, 4].into_iter();
        loop {
            if stop.load(Ordering::Relaxed) {
                return Err(AiFailure::Stopped);
            }
            let response = self
                .agent
                .post(format!("{}/responses", self.api))
                .header("Authorization", format!("Bearer {token}"))
                .content_type("application/json")
                .send(body.to_string().as_bytes())
                .map_err(|_| AiFailure::Offline)?;
            let status = response.status().as_u16();
            if status == 200 {
                return read_stream(response.into_body().into_reader(), stop);
            }
            let error = into_reply(response).body;
            let param = error["error"]["param"].as_str().unwrap_or("");
            if status == 401 && !renewed {
                renewed = true;
                token = self.access_token(Some(&token))?;
            } else if status == 400 && param.starts_with("text") && body["text"].is_object() {
                // The instructions describe the shape as well.
                body.as_object_mut().map(|b| b.remove("text"));
            } else if status == 503
                && let Some(seconds) = pauses.next()
            {
                std::thread::sleep(Duration::from_secs(seconds));
            } else {
                return Err(refusal(status, &error));
            }
        }
    }

    fn form(&self, path: &str, fields: &[(&str, &str)]) -> Result<Reply> {
        self.agent
            .post(format!("{}{path}", self.auth))
            .config()
            .timeout_global(Some(SHORT_REQUEST))
            .build()
            .send_form(fields.iter().copied())
            .map(into_reply)
            .map_err(|_| AiFailure::Offline)
    }

    fn get(&self, url: &str, token: Option<&str>) -> Result<Reply> {
        let mut request = self
            .agent
            .get(url)
            .config()
            .timeout_global(Some(SHORT_REQUEST))
            .build();
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {token}"));
        }
        request
            .call()
            .map(into_reply)
            .map_err(|_| AiFailure::Offline)
    }
}

#[derive(Debug, Deserialize)]
struct Identity {
    sub: String,
    email: Option<String>,
    nonce: Option<String>,
}

fn into_reply(response: ureq::http::Response<ureq::Body>) -> Reply {
    let status = response.status().as_u16();
    let mut text = Vec::new();
    let _ = response
        .into_body()
        .into_reader()
        .take(4 * 1024 * 1024)
        .read_to_end(&mut text);
    Reply {
        status,
        body: serde_json::from_slice(&text).unwrap_or(Value::Null),
    }
}

/// What a refused request means for the user.
fn refusal(status: u16, body: &Value) -> AiFailure {
    let code = body["error"]["code"].as_str().unwrap_or("");
    match (code, status) {
        ("subscription_sharing_user_not_eligible", _) => AiFailure::NotEligible,
        ("subscription_sharing_usage_limit_exceeded", _) | (_, 429) => AiFailure::Limit,
        (_, 401) => AiFailure::SignedOut,
        (_, 403) => AiFailure::NotEligible,
        (_, 400..=499) => AiFailure::Refused,
        _ => AiFailure::Unavailable,
    }
}

/// Server-sent events up to `response.completed`; anything else is no answer.
fn read_stream(stream: impl Read, stop: &AtomicBool) -> Result<String> {
    let mut answer = String::new();
    for line in BufReader::new(stream).lines() {
        if stop.load(Ordering::Relaxed) {
            return Err(AiFailure::Stopped);
        }
        let line = line.map_err(|_| AiFailure::Offline)?;
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let Ok(event) = serde_json::from_str::<Value>(data.trim()) else {
            continue;
        };
        match event["type"].as_str().unwrap_or("") {
            "response.output_text.delta" => {
                answer += event["delta"].as_str().unwrap_or("");
                if answer.len() > MAX_ANSWER_BYTES {
                    return Err(AiFailure::Confused);
                }
            }
            "response.completed" => return Ok(answer),
            "response.failed" => return Err(refusal(500, &event["response"])),
            "error" => {
                let code = json!({"error": {"code": event["code"]}});
                return Err(refusal(500, &code));
            }
            "response.incomplete" => return Err(AiFailure::Unavailable),
            _ => {}
        }
    }
    Err(AiFailure::Offline)
}

fn has_plan(reply: &Value) -> bool {
    let scopes = reply["scope"].as_str().unwrap_or("");
    scopes.split(' ').any(|s| s == PLAN_SCOPE)
}

fn read_tokens(reply: &Value, old: Option<&Tokens>) -> Option<Tokens> {
    let text = |name: &str| reply[name].as_str().map(str::to_string);
    Some(Tokens {
        access_token: text("access_token")?,
        refresh_token: text("refresh_token").or(old.map(|t| t.refresh_token.clone()))?,
        id_token: text("id_token").or(old.map(|t| t.id_token.clone()))?,
        expires_at: unix_now() + reply["expires_in"].as_u64().unwrap_or(0),
        plan: false,
    })
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| AiFailure::SignInFailed)?;
    Ok(bytes)
}

fn token() -> Result<String> {
    Ok(URL_SAFE_NO_PAD.encode(random::<32>()?))
}

#[derive(Debug, Default, PartialEq)]
struct Callback {
    code: Option<String>,
    client_id: Option<String>,
    error: Option<String>,
}

/// Serves the loopback address until the browser brings back our `state`.
/// Other requests (a favicon, another program) are answered and ignored.
fn wait_for_callback(listener: &TcpListener, state: &str, stop: &AtomicBool) -> Result<Callback> {
    let deadline = Instant::now() + SIGN_IN_TIME;
    while Instant::now() < deadline && !stop.load(Ordering::Relaxed) {
        let Ok((stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        if let Some(back) = serve(stream, state) {
            return Ok(back);
        }
    }
    Err(AiFailure::SignInStopped)
}

fn serve(mut stream: TcpStream, state: &str) -> Option<Callback> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
    let mut line = String::new();
    // The limit keeps another local program from filling the memory.
    BufReader::new((&stream).take(16 * 1024))
        .read_line(&mut line)
        .ok()?;
    let back = parse_callback(&line, state);
    let (status, text) = match &back {
        Some(b) if b.error.is_none() => (
            "200 OK",
            "Fertig. Du kannst dieses Fenster schlie&szlig;en und zu deinem Pet zur&uuml;ckkehren.<br>Done. You can close this window and return to your pet.",
        ),
        Some(_) => (
            "200 OK",
            "Nicht verbunden. Du kannst dieses Fenster schlie&szlig;en.<br>Not connected. You can close this window.",
        ),
        None => ("404 Not Found", ""),
    };
    let page = format!("<!doctype html><meta charset=utf-8><title>pet-agent</title><p>{text}</p>");
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    back
}

fn parse_callback(request_line: &str, state: &str) -> Option<Callback> {
    let target = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let url = url::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let get = |name: &str| {
        url.query_pairs()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.into_owned())
    };
    if url.path() != CALLBACK || get("state").as_deref() != Some(state) {
        return None;
    }
    Some(Callback {
        code: get("code"),
        client_id: get("client_id"),
        error: get("error"),
    })
}

#[cfg(test)]
#[path = "chatgpt_tests.rs"]
pub(crate) mod tests;

use super::*;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use rsa::pkcs1::EncodeRsaPrivateKey;
use rsa::traits::PublicKeyParts;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Default, Clone)]
struct MemStore(Arc<Mutex<HashMap<String, String>>>);

impl SecretStore for MemStore {
    fn get(&self, key: &str) -> std::result::Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(key).cloned())
    }
    fn set(&self, key: &str, value: &str) -> std::result::Result<(), String> {
        self.0.lock().unwrap().insert(key.into(), value.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> std::result::Result<(), String> {
        self.0.lock().unwrap().remove(key);
        Ok(())
    }
}

/// One key for all tests; making it takes a moment.
fn key() -> &'static rsa::PrivateKey {
    static KEY: OnceLock<rsa::PrivateKey> = OnceLock::new();
    KEY.get_or_init(|| {
        rsa::PrivateKey::new(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng), 2048).unwrap()
    })
}

fn id_token(client: &str, sub: &str, nonce: &str) -> String {
    let der = key().to_pkcs1_der().unwrap();
    let mut header = Header::new(Algorithm::RS256);
    header.kid = Some("k1".into());
    let claims = json!({"iss": ISSUER, "aud": client, "sub": sub, "nonce": nonce,
        "email": "me@example.com", "exp": unix_now() + 600});
    encode(&header, &claims, &EncodingKey::from_rsa_der(der.as_bytes())).unwrap()
}

pub(crate) type Page = (u16, String);

/// A tiny OpenAI: answers each request with `respond(path, body)`.
pub(crate) struct Server {
    pub url: String,
    pub seen: Arc<Mutex<Vec<String>>>,
}

pub(crate) fn serve_with(respond: impl Fn(&str, &str) -> Page + Send + 'static) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(vec![]));
    let log = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let stream = stream.unwrap();
            let mut reader = BufReader::new(&stream);
            let mut head = String::new();
            while reader.read_line(&mut head).unwrap() > 2 {}
            let length = head
                .lines()
                .find_map(|l| {
                    l.to_lowercase()
                        .strip_prefix("content-length:")?
                        .trim()
                        .parse()
                        .ok()
                })
                .unwrap_or(0);
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let body = String::from_utf8(body).unwrap();
            let path = head.split(' ').nth(1).unwrap().to_string();
            log.lock().unwrap().push(format!("{head}{body}"));
            let (status, answer) = respond(&path, &body);
            let _ = write!(
                &stream,
                "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                answer.len()
            );
        }
    });
    Server { url, seen }
}

impl Server {
    fn client(&self, store: &MemStore) -> ChatGpt {
        ChatGpt::with(&self.url, &self.url, Box::new(store.clone()))
    }
}

fn jwks() -> String {
    let public = key().to_public_key();
    let part = |n: Box<[u8]>| URL_SAFE_NO_PAD.encode(n);
    json!({"keys": [{"kty": "RSA", "alg": "RS256", "use": "sig", "kid": "k1",
        "n": part(public.n_bytes()),
        "e": part(public.e_bytes())}]})
    .to_string()
}

/// Plays the user's browser: reads the page address and calls back.
fn browser(page: &str, answer: impl Fn(&HashMap<String, String>) -> String) {
    let page = url::Url::parse(page).unwrap();
    let query: HashMap<String, String> = page.query_pairs().into_owned().collect();
    let back = url::Url::parse(&query["redirect_uri"]).unwrap();
    let target = format!("{}?{}", back.path(), answer(&query));
    let address = format!("127.0.0.1:{}", back.port().unwrap());
    std::thread::spawn(move || {
        for path in [
            "/favicon.ico",
            "/auth/callback?state=wrong&code=evil",
            &target,
        ] {
            let mut s = TcpStream::connect(&address).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let _ = s.read_to_end(&mut vec![]);
        }
    });
}

fn token_answer(id_token: &str, scope: &str) -> Page {
    let body = json!({"access_token": "access-1", "refresh_token": "refresh-1",
        "id_token": id_token, "expires_in": 3600, "scope": scope});
    (200, body.to_string())
}

/// Signs in; the server issues an ID token for `sub` and the browser's nonce.
fn sign_in(
    store: &MemStore,
    sub: &'static str,
    scope: &'static str,
    other: bool,
) -> (Result<Status>, HashMap<String, String>, Server) {
    let nonce = Arc::new(Mutex::new(String::new()));
    let theirs = nonce.clone();
    let server = serve_with(move |path, _| match path {
        "/.well-known/jwks.json" => (200, jwks()),
        "/api/accounts/oauth/token" => {
            token_answer(&id_token("oaiapp_1", sub, &theirs.lock().unwrap()), scope)
        }
        _ => (404, String::new()),
    });
    let asked = Mutex::new(HashMap::new());
    let end = server
        .client(store)
        .sign_in(other, &AtomicBool::new(false), |page| {
            browser(page, |q| {
                *nonce.lock().unwrap() = q["nonce"].clone();
                *asked.lock().unwrap() = q.clone();
                format!("code=c1&client_id=oaiapp_1&state={}", q["state"])
            });
            true
        });
    (end, asked.into_inner().unwrap(), server)
}

#[test]
fn first_and_second_sign_in() {
    let store = MemStore::default();
    let (end, asked, server) = sign_in(&store, "user-1", SCOPES, false);
    let status = end.unwrap();
    assert!(status.signed_in && status.plan);
    assert_eq!(status.email.as_deref(), Some("me@example.com"));
    assert_eq!(asked["client_id"], FIRST_CLIENT);
    assert_eq!(asked["agent_name_hint"], "pet-agent");
    assert!(asked["ext_agent_host_id"].starts_with("urn:uuid:"));
    let exchange = server.seen.lock().unwrap()[0].clone();
    assert!(exchange.contains("client_id=oaiapp_1") && exchange.contains("code=c1"));

    // The same account again: issued client id, same host, no new name.
    let (end, again, _) = sign_in(&store, "user-1", SCOPES, false);
    assert!(end.is_ok());
    assert_eq!(again["client_id"], "oaiapp_1");
    assert_eq!(again["ext_agent_host_id"], asked["ext_agent_host_id"]);
    assert!(again.contains_key("id_token_hint") && !again.contains_key("agent_name_hint"));

    // Someone else must not slip into the saved registration.
    let (end, _, _) = sign_in(&store, "user-2", SCOPES, false);
    assert_eq!(end, Err(AiFailure::OtherAccount));
    let (end, asked, _) = sign_in(&store, "user-2", SCOPES, true);
    assert!(end.is_ok());
    assert_eq!(asked["client_id"], FIRST_CLIENT);
}

#[test]
fn without_the_plan_permission_nothing_is_sent() {
    let store = MemStore::default();
    let (end, _, server) = sign_in(&store, "user-1", "openid email", false);
    assert!(!end.unwrap().plan);
    assert_eq!(server.client(&store).models(), Err(AiFailure::NoPlanAccess));
    let (_, asked, _) = sign_in(&store, "user-1", SCOPES, false);
    assert_eq!(asked["prompt"], "consent");
}

#[test]
fn a_foreign_id_token_is_refused() {
    let server = serve_with(|path, _| match path {
        "/.well-known/jwks.json" => (200, jwks()),
        _ => (404, String::new()),
    });
    let client = server.client(&MemStore::default());
    let good = id_token("oaiapp_1", "u", "n");
    assert!(client.check_id_token(&good, "oaiapp_1", "n").is_ok());
    assert!(client.check_id_token(&good, "oaiapp_2", "n").is_err());
    assert!(client.check_id_token(&good, "oaiapp_1", "m").is_err());
    let (head, signature) = good.rsplit_once('.').unwrap();
    let first = if signature.starts_with('A') { "B" } else { "A" };
    let forged = format!("{head}.{first}{}", &signature[1..]);
    assert!(client.check_id_token(&forged, "oaiapp_1", "n").is_err());
}

#[test]
fn declined_in_the_browser() {
    let client = serve_with(|_, _| (404, String::new())).client(&MemStore::default());
    let end = client.sign_in(false, &AtomicBool::new(false), |page| {
        browser(page, |q| {
            format!("error=access_denied&state={}", q["state"])
        });
        true
    });
    assert_eq!(end, Err(AiFailure::SignInDenied));
}

fn signed_in(expires_in: u64) -> MemStore {
    let store = MemStore::default();
    let client = ChatGpt::with("", "", Box::new(store.clone()));
    let account = Account {
        client_id: "oaiapp_1".into(),
        subject: "u".into(),
        email: None,
    };
    let tokens = Tokens {
        access_token: "access-0".into(),
        refresh_token: "refresh-0".into(),
        id_token: "id".into(),
        expires_at: unix_now() + expires_in,
        plan: true,
    };
    client.save(ACCOUNT_KEY, &account).unwrap();
    client.save(TOKENS_KEY, &tokens).unwrap();
    store
}

fn ask(server: &Server, store: &MemStore) -> Result<String> {
    let input = [json!({"role": "user", "content": "hi"})];
    server.client(store).answer(
        "gpt-x",
        "be a pet",
        &input,
        Some(&json!({"type": "object"})),
        &AtomicBool::new(false),
    )
}

const STREAM: &str = "event: x\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Hal\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"lo\"}\n\ndata: {\"type\":\"response.completed\"}\n\n";

#[test]
fn answers_and_renews_the_token_when_needed() {
    let respond = |path: &str, _: &str| match path {
        "/responses" => (200, STREAM.into()),
        _ => token_answer("id", SCOPES),
    };
    let server = serve_with(respond);
    assert_eq!(ask(&server, &signed_in(3600)), Ok("Hallo".into()));
    let request = server.seen.lock().unwrap()[0].clone();
    assert!(request.contains("Bearer access-0"));
    assert!(request.contains("\"store\":false") && request.contains("\"stream\":true"));

    let store = signed_in(10);
    let server = serve_with(respond);
    assert_eq!(ask(&server, &store), Ok("Hallo".into()));
    let seen = server.seen.lock().unwrap().clone();
    assert!(seen[0].contains("refresh_token=refresh-0"));
    assert!(seen[1].contains("Bearer access-1"));
    let saved: Tokens = server.client(&store).load(TOKENS_KEY).unwrap();
    assert_eq!(saved.refresh_token, "refresh-1");
}

#[test]
fn a_dead_session_signs_out_but_a_broken_server_does_not() {
    let store = signed_in(0);
    let server = serve_with(|_, _| (503, String::new()));
    assert_eq!(ask(&server, &store), Err(AiFailure::Unavailable));
    assert!(server.client(&store).status().signed_in);
    let server = serve_with(|_, _| (400, r#"{"error":"invalid_grant"}"#.into()));
    assert_eq!(ask(&server, &store), Err(AiFailure::SignedOut));
    assert!(!server.client(&store).status().signed_in);
}

#[test]
fn asks_again_without_the_schema_when_it_is_not_supported() {
    let server = serve_with(|_, body| {
        if body.contains("json_schema") {
            let error = json!({"error": {"code": "subscription_sharing_unsupported_capability", "param": "text.format"}});
            (400, error.to_string())
        } else {
            (200, STREAM.into())
        }
    });
    assert_eq!(ask(&server, &signed_in(3600)), Ok("Hallo".into()));
}

#[test]
fn limits_and_broken_streams_are_no_answers() {
    let limit = r#"{"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#;
    let cases = [
        (format!("data: {limit}\n\n"), AiFailure::Limit),
        (
            "data: {\"type\":\"response.incomplete\"}\n\n".into(),
            AiFailure::Unavailable,
        ),
        (STREAM[..90].into(), AiFailure::Offline),
    ];
    for (stream, failure) in cases {
        let server = serve_with(move |_, _| (200, stream.clone()));
        assert_eq!(ask(&server, &signed_in(3600)), Err(failure));
    }
}

#[test]
fn signing_out_revokes_and_keeps_the_registration() {
    let store = signed_in(3600);
    let server = serve_with(|_, _| (200, String::new()));
    let client = server.client(&store);
    assert_eq!(client.sign_out(), Ok(true));
    let request = server.seen.lock().unwrap()[0].clone();
    assert!(request.starts_with("POST /api/accounts/oauth/revoke"));
    assert!(request.contains("token=refresh-0"));
    assert!(!client.status().signed_in);
    assert!(client.load::<Account>(ACCOUNT_KEY).is_some());
}

/// Starts an answer and presses stop shortly after.
fn stopped(work: impl FnOnce(&AtomicBool) -> Result<String>) -> Result<String> {
    let stop = AtomicBool::new(false);
    let start = Instant::now();
    let end = std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(Duration::from_millis(300));
            stop.store(true, Ordering::Relaxed);
        });
        work(&stop)
    });
    assert!(start.elapsed() < Duration::from_millis(900));
    end
}

#[test]
fn stop_does_not_wait_for_a_silent_connection() {
    let server = serve_with(|_, _| {
        std::thread::sleep(Duration::from_secs(20));
        (200, STREAM.into())
    });
    let client = Arc::new(server.client(&signed_in(3600)));
    let answer = |stop: &AtomicBool| {
        client.answer_or_stop("gpt-x", "", &[], None, || stop.load(Ordering::Relaxed))
    };
    assert_eq!(stopped(answer), Err(AiFailure::Stopped));
    let models = |stop: &AtomicBool| client.model_or_stop(None, stop);
    assert_eq!(stopped(models), Err(AiFailure::Stopped));
}

#[test]
fn a_renewal_during_stop_is_saved_but_nothing_is_asked() {
    let store = signed_in(0);
    let server = serve_with(|_, _| {
        std::thread::sleep(Duration::from_secs(1));
        token_answer("id", SCOPES)
    });
    let client = Arc::new(server.client(&store));
    let answer = |stop: &AtomicBool| {
        client.answer_or_stop("gpt-x", "", &[], None, || stop.load(Ordering::Relaxed))
    };
    assert_eq!(stopped(answer), Err(AiFailure::Stopped));
    std::thread::sleep(Duration::from_millis(1500));
    let saved: Tokens = client.load(TOKENS_KEY).unwrap();
    assert_eq!(saved.refresh_token, "refresh-1");
    assert_eq!(server.seen.lock().unwrap().len(), 1);
}

#[test]
fn a_chat_reply_turns_system_messages_into_instructions() {
    let server = serve_with(|_, _| (200, STREAM.into()));
    let client = Arc::new(server.client(&signed_in(3600)));
    let lines = r#"[{"role":"system","content":"Du bist Pip."},{"role":"system","content":"Sei nett."},
        {"role":"assistant","content":"Hi"},{"role":"user","content":"Na?"}]"#;
    let messages: Vec<ChatLine> = serde_json::from_str(lines).unwrap();
    assert_eq!(client.chat("gpt-x", &messages), Ok("Hallo".into()));
    let request = server.seen.lock().unwrap()[0].clone();
    let body: Value = serde_json::from_str(&request[request.find('{').unwrap()..]).unwrap();
    assert_eq!(body["instructions"], "Du bist Pip.\n\nSei nett.");
    assert_eq!(
        body["input"],
        json!([{"role": "assistant", "content": "Hi"}, {"role": "user", "content": "Na?"}])
    );
    assert_eq!(body["store"], false);
    assert!(body.get("text").is_none());
}

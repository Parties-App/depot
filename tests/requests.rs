//! What reaches Depot before it knows who sent it: a method and a path, a
//! token, its claims, and the keys of an issuer. Whatever is in them, nothing
//! panics, and none makes Depot hold much memory.
//!
//! The inputs are the ones below and changes of them, the same in every run.

/// How much a piece of work holds at once: from the fuzzing harness of Parties.
#[path = "../parties/crates/parties-fuzz/src/alloc.rs"]
mod alloc;

use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use parties_depot::config::Config;
use parties_depot::route::{MAX_PATH_LEN, Route, route};
use parties_depot::rules::Rules as _;
use parties_depot::token::{MAX_KEYS_LEN, Token, read_keys};
use parties_update::release_files::is_release_file;

use alloc::bounded;

#[global_allocator]
static ALLOCATOR: alloc::Counting = alloc::Counting;

/// The moment it is: within the words `exp` and `nbf` below.
const NOW: u64 = 1_800_000_000;
/// Inputs of a run: about a second of a debug build.
const INPUTS: usize = 40_000;
/// The longest input.
const MAX_LEN: usize = 4096;

/// {"alg":"RS256","kid":"k"} and {}.
const TOKEN: &str = "eyJhbGciOiJSUzI1NiIsImtpZCI6ImsifQ.e30.AAAA";
const RUN: &str = r#"{
    "iss": "https://issuer.example.org", "aud": "https://depot.example.org",
    "exp": 1900000000, "nbf": 1700000000, "repository_id": "74",
    "repository": "octo/parties", "event_name": "workflow_dispatch",
    "ref": "refs/heads/main", "environment": "release", "run_number": "12",
    "workflow_ref": "octo/parties/.github/workflows/release.yml@refs/heads/main",
    "sha": "0123456789abcdef0123456789abcdef01234567"
}"#;
const PERSON: &str =
    r#"{"iss":"https://issuer.example.org","aud":["depot"],"exp":1900000000,"nbf":1700000000}"#;

/// Pieces that random changes would hardly find.
const WORDS: [&str; 20] = [
    "GET /client/",
    "PUT /client/",
    "DELETE /admin/channels/",
    "/manifest",
    "/latest/macos-arm64",
    "Parties-2.0.1-macos-arm64.dmg",
    "%2f",
    "../",
    "\n",
    "\"iss\":\"https://issuer.example.org\",",
    "\"exp\":1900000000,",
    "\"nbf\":1700000000,",
    "\"alg\":\"RS256\",",
    "\"kid\":\"k\",",
    "\"kty\":\"RSA\",",
    "[[[[",
    "18446744073709551616",
    "\\u0000",
    "\u{202e}",
    "\u{1f600}",
];

/// The first line is a method and a path, the second a token as it arrives,
/// and the rest the claims of one that is put together well, and the keys of
/// an issuer.
fn seeds() -> [String; 4] {
    let key = format!(
        r#"{{"kid":"k","kty":"RSA","alg":"RS256","use":"sig","n":"{}","e":"AQAB"}}"#,
        "A".repeat(342)
    );
    [
        format!("PUT /client/video/Parties-2.0.1-macos-arm64.dmg\n{TOKEN}\n{RUN}"),
        format!("DELETE /admin/channels/video\n{TOKEN}\n{PERSON}"),
        format!("GET /client/stable/latest/macos-arm64\n\n{{\"keys\":[{key}]}}"),
        "GET /client/features".to_owned(),
    ]
}

fn config() -> Config {
    Config::read(|name| {
        let value = match name {
            "ADDRESS" => "https://depot.example.org",
            "GITHUB_ISSUER" | "ACCESS_TEAM" => "https://issuer.example.org",
            "GITHUB_REPOSITORY" => "octo/parties",
            "GITHUB_REPOSITORY_ID" => "74",
            "GITHUB_WORKFLOW" => ".github/workflows/release.yml",
            "GITHUB_BRANCHES" => "main",
            "ACCESS_AUDIENCE" => "depot",
            _ => return None,
        };
        Some(value.to_owned())
    })
}

/// How many inputs were taken as what they are meant to be.
#[derive(Debug, Default)]
struct Taken {
    paths: usize,
    tokens: usize,
    runs: usize,
    people: usize,
    keys: usize,
}

/// Hands one input to everything that reads a part of it.
fn check(config: &Config, input: &str, taken: &mut Taken) {
    let mut parts = input.splitn(3, '\n');
    let line = parts.next().unwrap_or_default();
    let token = parts.next().unwrap_or_default();
    let rest = parts.next().unwrap_or_default();

    let (method, path) = line.split_once(' ').unwrap_or(("GET", line));
    if let Ok(asked) = bounded(1024, || route(method, path, false)) {
        taken.paths += 1;
        assert!(path.len() <= MAX_PATH_LEN);
        if let Route::File(_, name) | Route::Upload(_, name) = asked {
            assert!(is_release_file(name) && !name.contains(['/', '\\', '%']));
        }
    }

    // JSON of single brackets costs many times its length.
    let bound = input.len() * 100 + 4096;
    taken.tokens += usize::from(bounded(bound, || Token::read(token).is_ok()));
    let header = URL_SAFE_NO_PAD.encode(r#"{"alg":"RS256","kid":"k"}"#);
    let made = format!("{header}.{}.AAAA", URL_SAFE_NO_PAD.encode(rest));
    bounded(bound, || {
        let Ok(claims) = Token::read(&made).map(|token| token.claims) else {
            return;
        };
        if let Ok(run) = config.github.as_ref().expect("rules").check(&claims, NOW) {
            assert!(matches!(run.commit.len(), 40 | 64));
            taken.runs += 1;
        }
        let person = config.access.as_ref().expect("rules").check(&claims, NOW);
        taken.people += usize::from(person.is_ok());
    });
    if bounded(bound, || read_keys(rest.as_bytes()).is_some()) {
        assert!(rest.len() <= MAX_KEYS_LEN);
        taken.keys += 1;
    }
}

/// The same numbers everywhere (`SplitMix64`).
struct Random(u64);

impl Random {
    fn below(&mut self, end: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        (mixed ^ (mixed >> 31)) as usize % end
    }
}

/// `base` with a few changes: characters and words that come, go or come
/// again, and pieces of `other`.
fn changed(random: &mut Random, base: &str, other: &str) -> String {
    let mut text: Vec<char> = base.chars().collect();
    for _ in 0..1 + random.below(4) {
        let from = random.below(text.len() + 1);
        let long = if random.below(4) == 0 { 512 } else { 8 };
        let to = (from + random.below(long)).min(text.len());
        match random.below(6) {
            0 => drop(text.drain(from..to)),
            1 => {
                let piece = text[from..to].to_vec();
                text.splice(from..from, piece.repeat(1 + random.below(20)));
            }
            2 => {
                let any = char::from(random.below(256) as u8);
                text.splice(from..to, [any]);
            }
            3 => text.truncate(from),
            4 => {
                let piece = other.chars().skip(random.below(other.len()));
                text.splice(from..from, piece.take(long));
            }
            _ => {
                let word = WORDS[random.below(WORDS.len())];
                text.splice(from..to, word.chars());
            }
        }
    }
    text.iter().take(MAX_LEN).collect()
}

#[test]
fn whatever_arrives_is_judged_without_a_panic_and_in_little_memory() {
    let (config, seeds) = (config(), seeds());
    let mut taken = Taken::default();
    for seed in &seeds {
        check(&config, seed, &mut taken);
    }
    let all = "Taken { paths: 4, tokens: 2, runs: 1, people: 1, keys: 1 }";
    assert_eq!(format!("{taken:?}"), all, "the inputs that are good");

    let mut random = Random(0x5041_5254_4945_5332);
    for number in 0..INPUTS {
        let (base, other) = (&seeds[number % 4], &seeds[random.below(4)]);
        let input = changed(&mut random, base, other);
        let done = catch_unwind(AssertUnwindSafe(|| check(&config, &input, &mut taken)));
        if let Err(panic) = done {
            eprintln!("input {number}: {input:?}");
            resume_unwind(panic);
        }
    }
    // Changes that spoil everything would try nothing behind the first look.
    let least = [
        taken.paths,
        taken.tokens,
        taken.runs,
        taken.people,
        taken.keys,
    ];
    assert!(least.iter().all(|taken| *taken > 300), "{taken:?}");
}

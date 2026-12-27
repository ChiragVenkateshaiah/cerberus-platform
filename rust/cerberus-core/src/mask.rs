//! The masking oracle: hand-written matchers for agents/cerberus_core/masking.py (ADR 0049 D1).
//!
//! Each rule is a function `fn(&[char], usize) -> Option<Hit>` that tries to match at one start
//! position. `sub` runs it left to right, as Python `re.sub` does: the first start that matches
//! wins, the next search begins at the end of the match, and a look-behind sees the original text.
//! No rule matches the empty text, so the scan always moves forward.
//!
//! Character classes that Python `re` makes Unicode-aware (`\d`, `\w`, `\s`, and IGNORECASE
//! literals) read the tables in `unicode_tables.rs`. The generator builds those tables from Python
//! itself. Classes that the Python pattern writes as ASCII ranges stay ASCII here.
//!
//! The matchers follow the regex semantics: greedy repeats, ordered alternatives, and backtracking
//! where a later part can fail. Where a class cannot overlap the next part, the match is
//! deterministic and the comment says so.

use crate::unicode_tables::{CI_ALPHA_US, CI_BEARER, CI_LETTERS, DIGIT, SPACE, WORD};

/// The most passes of the two steps (Python MASK_PASSES).
const MASK_PASSES: usize = 3;
/// The shortest run that is a long token (Python LONG_TOKEN_MIN).
const LONG_TOKEN_MIN: usize = 100;

/// A match. The output keeps `text[start..keep]`, then adds `repl`, and the scan goes on at `end`.
struct Hit {
    end: usize,
    keep: usize,
    repl: &'static str,
}

fn in_table(table: &[(u32, u32)], c: char) -> bool {
    let c = c as u32;
    let idx = table.partition_point(|&(_, hi)| hi < c);
    idx < table.len() && table[idx].0 <= c
}

fn is_digit(c: char) -> bool {
    in_table(DIGIT, c)
}
fn is_word(c: char) -> bool {
    in_table(WORD, c)
}
fn is_space(c: char) -> bool {
    in_table(SPACE, c)
}
fn is_alnum(c: char) -> bool {
    c.is_ascii_alphanumeric()
}

/// Python `\b`: a boundary between a word character and a non-word character (or an end).
fn boundary(t: &[char], i: usize) -> bool {
    let before = i > 0 && is_word(t[i - 1]);
    let here = i < t.len() && is_word(t[i]);
    before != here
}

/// The exact text `lit` at `i` (case sensitive). Returns the end.
fn lit(t: &[char], i: usize, lit: &str) -> Option<usize> {
    let mut at = i;
    for ch in lit.chars() {
        if t.get(at) != Some(&ch) {
            return None;
        }
        at += 1;
    }
    Some(at)
}

/// The text `lit` at `i` with IGNORECASE. The literal is lower case ASCII, with other ASCII
/// characters that have no case. A letter takes every code point that Python folds to it.
fn lit_ci(t: &[char], i: usize, lit: &str) -> Option<usize> {
    let mut at = i;
    for ch in lit.chars() {
        let c = *t.get(at)?;
        let ok = if ch.is_ascii_lowercase() {
            in_table(CI_LETTERS[(ch as u8 - b'a') as usize], c)
        } else {
            c == ch
        };
        if !ok {
            return None;
        }
        at += 1;
    }
    Some(at)
}

/// The end of the run of characters that satisfy `f`, starting at `i`.
fn run(t: &[char], i: usize, f: impl Fn(char) -> bool) -> usize {
    let mut at = i;
    while at < t.len() && f(t[at]) {
        at += 1;
    }
    at
}

fn count_run(t: &[char], i: usize, f: impl Fn(char) -> bool) -> usize {
    run(t, i, f) - i
}

fn is_quote(c: char) -> bool {
    c == '"' || c == '\''
}

fn sub(t: &[char], mut rule: impl FnMut(&[char], usize) -> Option<Hit>) -> Vec<char> {
    let mut out = Vec::with_capacity(t.len());
    let (mut i, mut last) = (0, 0);
    while i < t.len() {
        if let Some(hit) = rule(t, i) {
            out.extend_from_slice(&t[last..i]);
            out.extend_from_slice(&t[i..hit.keep]);
            out.extend(hit.repl.chars());
            last = hit.end;
            i = hit.end.max(i + 1);
        } else {
            i += 1;
        }
    }
    out.extend_from_slice(&t[last..]);
    out
}

fn whole(i: usize, end: usize, repl: &'static str) -> Hit {
    Hit { end, keep: i, repl }
}

// ---- step 1 --------------------------------------------------------------------------------

/// `eyJ[\w-]+\.[\w-]+\.[\w-]*`. Each run is followed by a dot, which no run contains, so the match
/// is deterministic. After a failure at a start, every later start in the same run fails too.
fn jwt(t: &[char]) -> Vec<char> {
    let part = |c: char| is_word(c) || c == '-';
    let mut skip_to = 0;
    sub(t, |t, i| {
        if i < skip_to {
            return None;
        }
        let start = lit(t, i, "eyJ")?;
        let a = run(t, start, part);
        if a == start || t.get(a) != Some(&'.') {
            skip_to = a;
            return None;
        }
        let b = run(t, a + 1, part);
        if b == a + 1 || t.get(b) != Some(&'.') {
            skip_to = a;
            return None;
        }
        Some(whole(i, run(t, b + 1, part), "<TOKEN>"))
    })
}

/// `\b` 8-4-4-4-12 hex digits `\b`. The hex class is ASCII.
fn uuid(t: &[char], i: usize) -> Option<Hit> {
    if !boundary(t, i) {
        return None;
    }
    let mut at = i;
    for (k, size) in [8, 4, 4, 4, 12].into_iter().enumerate() {
        if k > 0 {
            at = lit(t, at, "-")?;
        }
        for _ in 0..size {
            if !t.get(at)?.is_ascii_hexdigit() {
                return None;
            }
            at += 1;
        }
    }
    boundary(t, at).then(|| whole(i, at, "<UUID>"))
}

/// `\b[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+\b`. The last run ends at a non-class character, so the
/// closing `\b` holds only when that character is not a word character: no shorter run can work.
fn pool(t: &[char], i: usize) -> Option<Hit> {
    if !boundary(t, i) {
        return None;
    }
    let lower = |c: char| c.is_ascii_lowercase();
    let mut at = i;
    for _ in 0..2 {
        if !lower(*t.get(at)?) {
            return None;
        }
        at += 1;
    }
    at = lit(t, at, "-")?;
    let words = run(t, at, lower);
    if words == at {
        return None;
    }
    at = lit(t, words, "-")?;
    if !is_digit(*t.get(at)?) {
        return None;
    }
    at = lit(t, at + 1, "_")?;
    let end = run(t, at, is_alnum);
    (end > at && boundary(t, end)).then(|| whole(i, end, "<POOL_ID>"))
}

/// `(?<!\d)\d{12}(?!\d)` with `\d` as Unicode Nd.
fn account(t: &[char], i: usize) -> Option<Hit> {
    if i > 0 && is_digit(t[i - 1]) {
        return None;
    }
    let end = i + 12;
    if end > t.len() || !t[i..end].iter().all(|&c| is_digit(c)) {
        return None;
    }
    if end < t.len() && is_digit(t[end]) {
        return None;
    }
    Some(whole(i, end, "<ACCOUNT_ID>"))
}

/// `\b(code|state|client_id|redirect_uri)=(?!<redacted>)[^&\s"'<>)]*`, replaced by `name=<redacted>`.
fn param(t: &[char], i: usize) -> Option<Hit> {
    if !boundary(t, i) {
        return None;
    }
    for name in ["code", "state", "client_id", "redirect_uri"] {
        if let Some(e) = lit(t, i, name) {
            let Some(v) = lit(t, e, "=") else { continue };
            if lit(t, v, "<redacted>").is_some() {
                return None;
            }
            let end = run(t, v, |c| {
                !(matches!(c, '&' | '"' | '\'' | '<' | '>' | ')') || is_space(c))
            });
            return Some(Hit {
                end,
                keep: e,
                repl: "=<redacted>",
            });
        }
    }
    None
}

fn step_one(text: &[char]) -> Vec<char> {
    let out = jwt(text);
    let out = sub(&out, uuid);
    let out = sub(&out, pool);
    let out = sub(&out, account);
    sub(&out, param)
}

// ---- step 2 --------------------------------------------------------------------------------

/// `(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`
fn aws_key_id(t: &[char], i: usize) -> Option<Hit> {
    if i > 0 && is_alnum(t[i - 1]) {
        return None;
    }
    let e = lit(t, i, "AKIA").or_else(|| lit(t, i, "ASIA"))?;
    let end = e + 16;
    if end > t.len()
        || !t[e..end]
            .iter()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return None;
    }
    if end < t.len() && is_alnum(t[end]) {
        return None;
    }
    Some(whole(i, end, "<AWS_KEY_ID>"))
}

/// `<[A-Za-z_]+>` with IGNORECASE, at `p`. The class has no `>`, so the run is deterministic.
fn angle_name(t: &[char], p: usize) -> bool {
    if t.get(p) != Some(&'<') {
        return false;
    }
    let end = run(t, p + 1, |c| in_table(CI_ALPHA_US, c));
    end > p + 1 && t.get(end) == Some(&'>')
}

/// `[^\s"',;&]`
fn value_char(c: char) -> bool {
    !(matches!(c, '"' | '\'' | ',' | ';' | '&') || is_space(c))
}

/// `(aws_secret_access_key["']?\s*[=:]\s*["']?)(?!<[A-Za-z_]+>)[^\s"',;&]+` (IGNORECASE).
/// Every optional part and every `\s*` is followed by a class that cannot start the next part, so
/// the greedy choice is the only one that can match.
fn secret_label(t: &[char], i: usize) -> Option<Hit> {
    let mut at = lit_ci(t, i, "aws_secret_access_key")?;
    if t.get(at).is_some_and(|&c| is_quote(c)) {
        at += 1;
    }
    at = run(t, at, is_space);
    if !matches!(t.get(at), Some('=' | ':')) {
        return None;
    }
    at = run(t, at + 1, is_space);
    if t.get(at).is_some_and(|&c| is_quote(c)) {
        at += 1;
    }
    if angle_name(t, at) {
        return None;
    }
    let end = run(t, at, value_char);
    (end > at).then_some(Hit {
        end,
        keep: at,
        repl: "<SECRET>",
    })
}

/// `(?<![A-Za-z0-9+])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])`, then the Python callback: plain hex stays,
/// else a value with an upper, a lower and a digit becomes `<SECRET>`.
fn bare_secret(t: &[char], i: usize) -> Option<Hit> {
    if i > 0 && (is_alnum(t[i - 1]) || t[i - 1] == '+') {
        return None;
    }
    let end = i + 40;
    let class = |c: char| is_alnum(c) || c == '+' || c == '/';
    if end > t.len() || !t[i..end].iter().all(|&c| class(c)) {
        return None;
    }
    if end < t.len() && class(t[end]) {
        return None;
    }
    let v = &t[i..end];
    let secret = !v.iter().all(|c| c.is_ascii_hexdigit())
        && v.iter().any(|c| c.is_ascii_uppercase())
        && v.iter().any(|c| c.is_ascii_lowercase())
        && v.iter().any(|c| c.is_ascii_digit());
    Some(Hit {
        end,
        keep: if secret { i } else { end },
        repl: if secret { "<SECRET>" } else { "" },
    })
}

/// `(\bBearer\s+)[A-Za-z0-9._~+/=-]+` (IGNORECASE). The value class has no space.
fn bearer(t: &[char], i: usize) -> Option<Hit> {
    if !boundary(t, i) {
        return None;
    }
    let e = lit_ci(t, i, "bearer")?;
    let v = run(t, e, is_space);
    if v == e {
        return None;
    }
    let end = run(t, v, |c| in_table(CI_BEARER, c));
    (end > v).then_some(Hit {
        end,
        keep: v,
        repl: "<TOKEN>",
    })
}

/// `(?:Basic|Digest|Token|Negotiate)` (IGNORECASE) at `p`. The first letters differ.
fn scheme(t: &[char], p: usize) -> Option<usize> {
    ["basic", "digest", "token", "negotiate"]
        .into_iter()
        .find_map(|s| lit_ci(t, p, s))
}

/// An Authorization line: `((?:proxy-authorization|authorization)["']?[ \t]*[=:][ \t]*["']?
/// (?:Basic|Digest|Token|Negotiate)[ \t]+)(?!<[A-Za-z_]+>)[^\n]+` (IGNORECASE). The `[ \t]+` is
/// the one part that backtracks: with two or more blanks and a placeholder after them, the match
/// starts one blank earlier.
fn auth_line(t: &[char], i: usize) -> Option<Hit> {
    let e = lit_ci(t, i, "proxy-authorization").or_else(|| lit_ci(t, i, "authorization"))?;
    let blank = |c: char| c == ' ' || c == '\t';
    let mut at = e;
    if t.get(at).is_some_and(|&c| is_quote(c)) {
        at += 1;
    }
    at = run(t, at, blank);
    if !matches!(t.get(at), Some('=' | ':')) {
        return None;
    }
    at = run(t, at + 1, blank);
    if t.get(at).is_some_and(|&c| is_quote(c)) {
        at += 1;
    }
    let s = scheme(t, at)?;
    let blanks_end = run(t, s, blank);
    for q in (s + 1..=blanks_end).rev() {
        if angle_name(t, q) {
            continue;
        }
        if q < t.len() && t[q] != '\n' {
            let end = run(t, q, |c| c != '\n');
            return Some(Hit {
                end,
                keep: q,
                repl: "<redacted>",
            });
        }
    }
    None
}

const LABELS: [&str; 14] = [
    "password",
    "passwd",
    "pwd",
    "secret_key",
    "secret-key",
    "secret",
    "token",
    "api_key",
    "api-key",
    "apikey",
    "access_key",
    "access-key",
    "proxy-authorization",
    "authorization",
];

/// The value of a labelled secret at `p`: `(?:(?<=")[^"\n]+|(?<=')[^'\n]+|[^\s"',;&]+)`.
fn labelled_value(t: &[char], p: usize) -> Option<usize> {
    let c = *t.get(p)?;
    let prev = t[p - 1];
    if prev == '"' && c != '"' && c != '\n' {
        return Some(run(t, p, |x| x != '"' && x != '\n'));
    }
    if prev == '\'' && c != '\'' && c != '\n' {
        return Some(run(t, p, |x| x != '\'' && x != '\n'));
    }
    value_char(c).then(|| run(t, p, value_char))
}

/// The end of the lookahead and the value at `p`, after the optional scheme of the pattern.
fn labelled_finish(t: &[char], p: usize) -> Option<Hit> {
    // (?!(?:(?:Basic|Digest|Token|Negotiate)\s+)?<[A-Za-z_]+>)
    let after_scheme = scheme(t, p).and_then(|e| {
        let w = run(t, e, is_space);
        (w > e).then_some(w)
    });
    if angle_name(t, p) || after_scheme.is_some_and(|w| angle_name(t, w)) {
        return None;
    }
    let end = labelled_value(t, p)?;
    Some(Hit {
        end,
        keep: p,
        repl: "<redacted>",
    })
}

/// A label, then `(["']?\s*[=:]\s*["']?(?:(?:Basic|Digest|Token|Negotiate)\s+)?)`, the lookahead,
/// and the value. The choices run in the order of the regex: each greedy repeat and each optional
/// part first takes as much as it can, and gives back in order if a later part fails.
fn labelled(t: &[char], i: usize) -> Option<Hit> {
    for label in LABELS {
        let Some(p0) = lit_ci(t, i, label) else {
            continue;
        };
        // The quote before the colon can only be taken: without it `\s*[=:]` meets the quote.
        let p1 = p0 + usize::from(t.get(p0).is_some_and(|&c| is_quote(c)));
        let colon = run(t, p1, is_space);
        if !matches!(t.get(colon), Some('=' | ':')) {
            continue;
        }
        let p3 = colon + 1;
        let max_blank = count_run(t, p3, is_space);
        for give in 0..=max_blank {
            let p4 = p3 + max_blank - give;
            let has_quote = t.get(p4).is_some_and(|&c| is_quote(c));
            for take_quote in [true, false] {
                if take_quote && !has_quote {
                    continue;
                }
                let p5 = p4 + usize::from(take_quote);
                if let Some(e) = scheme(t, p5) {
                    let c = count_run(t, e, is_space);
                    for d in (1..=c).rev() {
                        if let Some(hit) = labelled_finish(t, e + d) {
                            return Some(hit);
                        }
                    }
                }
                if let Some(hit) = labelled_finish(t, p5) {
                    return Some(hit);
                }
            }
        }
    }
    None
}

/// `(?<![A-Za-z0-9+.\-])([A-Za-z][A-Za-z0-9+.\-]*://)[^\s/@:]+:[^\s/@]+@`, replaced by
/// `\1<redacted>@`. No run contains the character that must follow it, so no backtracking helps.
fn url_creds(t: &[char], i: usize) -> Option<Hit> {
    let scheme_char = |c: char| is_alnum(c) || matches!(c, '+' | '.' | '-');
    if i > 0 && scheme_char(t[i - 1]) {
        return None;
    }
    if !t[i].is_ascii_alphabetic() {
        return None;
    }
    let e = lit(t, run(t, i, scheme_char), "://")?;
    let user = run(t, e, |c| !(is_space(c) || matches!(c, '/' | '@' | ':')));
    if user == e || t.get(user) != Some(&':') {
        return None;
    }
    let pw = run(t, user + 1, |c| !(is_space(c) || matches!(c, '/' | '@')));
    if pw == user + 1 || t.get(pw) != Some(&'@') {
        return None;
    }
    Some(Hit {
        end: pw + 1,
        keep: e,
        repl: "<redacted>@",
    })
}

/// `(?<![0-9-])[0-9]{4}-[0-9]{4}-[0-9]{4}(?![0-9-])`
fn dashed_id(t: &[char], i: usize) -> Option<Hit> {
    let bad = |c: char| c.is_ascii_digit() || c == '-';
    if i > 0 && bad(t[i - 1]) {
        return None;
    }
    let mut at = i;
    for k in 0..3 {
        if k > 0 {
            at = lit(t, at, "-")?;
        }
        for _ in 0..4 {
            if !t.get(at)?.is_ascii_digit() {
                return None;
            }
            at += 1;
        }
    }
    if at < t.len() && bad(t[at]) {
        return None;
    }
    Some(whole(i, at, "<ACCOUNT_ID>"))
}

/// `arn:aws[\w-]*:[^\s"'`,;()]+`
fn arn(t: &[char], i: usize) -> Option<Hit> {
    let e = lit(t, i, "arn:aws")?;
    let colon = run(t, e, |c| is_word(c) || c == '-');
    let p = lit(t, colon, ":")?;
    let end = run(t, p, |c| {
        !(is_space(c) || matches!(c, '"' | '\'' | '`' | ',' | ';' | '(' | ')'))
    });
    (end > p).then(|| whole(i, end, "<ARN>"))
}

/// `-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----` at `i` (or `-----END ...` with `head`). The class run
/// holds "PRIVATE KEY" and ends at a dash, so the words must end the run. Returns the end.
fn pem_line(t: &[char], i: usize, head: &str) -> Option<usize> {
    let p = lit(t, i, head)?;
    let end = run(t, p, |c| {
        c.is_ascii_uppercase() || c.is_ascii_digit() || c == ' '
    });
    if end < p + 11 || !t[end - 11..end].iter().copied().eq("PRIVATE KEY".chars()) {
        return None;
    }
    lit(t, end, "-----")
}

/// `-----BEGIN ...PRIVATE KEY-----[\s\S]*?(?:-----END ...PRIVATE KEY-----|\Z)`
fn pem_key(t: &[char], i: usize) -> Option<Hit> {
    let body = pem_line(t, i, "-----BEGIN ")?;
    let mut q = body;
    loop {
        if let Some(end) = pem_line(t, q, "-----END ") {
            return Some(whole(i, end, "<PRIVATE_KEY>"));
        }
        if q >= t.len() {
            return Some(whole(i, t.len(), "<PRIVATE_KEY>"));
        }
        q += 1;
    }
}

/// `(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`. The local part is the
/// whole run before the `@`. The dot before the last label is the last dot that has two letters
/// after it, because the domain repeat is greedy and gives back one character at a time.
fn email(t: &[char], i: usize) -> Option<Hit> {
    let local = |c: char| is_alnum(c) || matches!(c, '.' | '_' | '%' | '+' | '-');
    let domain = |c: char| is_alnum(c) || c == '.' || c == '-';
    if i > 0 && local(t[i - 1]) {
        return None;
    }
    let at = run(t, i, local);
    if at == i || t.get(at) != Some(&'@') {
        return None;
    }
    let ds = at + 1;
    let de = run(t, ds, domain);
    for dot in (ds + 1..de).rev() {
        if t[dot] != '.' {
            continue;
        }
        let end = run(t, dot + 1, |c| c.is_ascii_alphabetic());
        if end >= dot + 3 {
            return Some(whole(i, end, "<EMAIL>"));
        }
    }
    None
}

/// `(?<![A-Za-z0-9+/_\-])[A-Za-z0-9+/_\-]+=*(?![A-Za-z0-9+/_\-])`, then the Python callback: a run
/// of 100 or more characters (with its `=`) becomes `<TOKEN>`. The run is maximal. When the equals
/// signs are followed by a class character, the repeat gives one `=` back, and then the look-ahead
/// sees that `=`, which is not in the class.
fn long_run(t: &[char], i: usize) -> Option<Hit> {
    let class = |c: char| is_alnum(c) || matches!(c, '+' | '/' | '_' | '-');
    if (i > 0 && class(t[i - 1])) || !class(t[i]) {
        return None;
    }
    let body = run(t, i, class);
    let mut end = run(t, body, |c| c == '=');
    if end > body && t.get(end).is_some_and(|&c| class(c)) {
        end -= 1;
    }
    let long = end - i >= LONG_TOKEN_MIN;
    Some(Hit {
        end,
        keep: if long { i } else { end },
        repl: if long { "<TOKEN>" } else { "" },
    })
}

/// `(?<![A-Za-z0-9_\-])(?:ghp_|sk-|xox[abp]-)[A-Za-z0-9_\-]{10,}`
fn vendor(t: &[char], i: usize) -> Option<Hit> {
    let tail = |c: char| is_alnum(c) || c == '_' || c == '-';
    if i > 0 && tail(t[i - 1]) {
        return None;
    }
    let e = lit(t, i, "ghp_").or_else(|| lit(t, i, "sk-")).or_else(|| {
        let p = lit(t, i, "xox")?;
        let kind = *t.get(p)?;
        (matches!(kind, 'a' | 'b' | 'p')).then_some(())?;
        lit(t, p + 1, "-")
    })?;
    let end = run(t, e, tail);
    (end >= e + 10).then(|| whole(i, end, "<TOKEN>"))
}

fn step_two(text: &[char]) -> Vec<char> {
    let out = sub(text, aws_key_id);
    let out = sub(&out, secret_label);
    let out = sub(&out, bare_secret);
    let out = sub(&out, bearer);
    let out = sub(&out, auth_line);
    let out = sub(&out, labelled);
    let out = sub(&out, url_creds);
    let out = sub(&out, dashed_id);
    let out = sub(&out, arn);
    let out = sub(&out, pem_key);
    let out = sub(&out, email);
    let out = sub(&out, long_run);
    sub(&out, vendor)
}

// ---- the three ops -------------------------------------------------------------------------

pub fn mask_step_one(text: &str) -> String {
    step_one(&text.chars().collect::<Vec<_>>())
        .into_iter()
        .collect()
}

pub fn mask_step_two(text: &str) -> String {
    step_two(&text.chars().collect::<Vec<_>>())
        .into_iter()
        .collect()
}

/// Both steps, repeated until the text does not change, at most `MASK_PASSES` times.
pub fn mask(text: &str) -> String {
    let mut out: Vec<char> = text.chars().collect();
    for _ in 0..MASK_PASSES {
        let next = step_two(&step_one(&out));
        if next == out {
            break;
        }
        out = next;
    }
    out.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(text: &str) -> String {
        mask_step_one(text)
    }
    fn two(text: &str) -> String {
        mask_step_two(text)
    }

    #[test]
    fn jwt_masks_three_parts_and_keeps_two() {
        assert_eq!(one("a eyJab.cd-_.ef! b"), "a <TOKEN>! b");
        assert_eq!(one("eyJab.cd"), "eyJab.cd");
        assert_eq!(one("eyJ.a.b"), "eyJ.a.b");
        assert_eq!(one("eyJa.eyJb.c"), "<TOKEN>");
        assert_eq!(one("eyJ\u{e9}.\u{661}.x"), "<TOKEN>");
    }

    #[test]
    fn uuid_needs_boundaries_and_ascii_hex() {
        let u = "123e4567-e89b-12d3-a456-426614174000";
        assert_eq!(one(&format!("[{u}]")), "[<UUID>]");
        let v = "abcdef01-2345-6789-abcd-ef0123456789";
        assert_eq!(one(&format!("x{v}")), format!("x{v}"));
        assert_eq!(one(&format!("{v}\u{e9}")), format!("{v}\u{e9}"));
        assert_eq!(one(&format!("{v}_")), format!("{v}_"));
        assert_eq!(
            one("123e4567-e89b-12d3-a456-42661417400"),
            "123e4567-e89b-12d3-a456-42661417400"
        );
        assert_eq!(one("ABCDEF01-2345-6789-abcd-ef0123456789"), "<UUID>");
    }

    #[test]
    fn pool_id_takes_a_unicode_digit() {
        assert_eq!(one("us-east-1_AbC123 end"), "<POOL_ID> end");
        assert_eq!(one("us-east-\u{661}_Ab"), "<POOL_ID>");
        assert_eq!(one("us-east-1_Ab_c"), "us-east-1_Ab_c");
        assert_eq!(one("us-east-1_Ab\u{e9}"), "us-east-1_Ab\u{e9}");
        assert_eq!(one("us-east-1"), "us-east-1");
    }

    #[test]
    fn account_is_twelve_unicode_digits_alone() {
        assert_eq!(one("n 123456789012."), "n <ACCOUNT_ID>.");
        assert_eq!(one("1234567890123"), "1234567890123");
        assert_eq!(
            one(
                "\u{661}\u{662}\u{663}\u{664}\u{665}\u{666}\u{667}\u{668}\u{669}\u{660}\u{661}\u{662}"
            ),
            "<ACCOUNT_ID>"
        );
        assert_eq!(one("\u{ff11}\u{ff12}3456789012"), "<ACCOUNT_ID>");
        assert_eq!(one("\u{b2}23456789012 "), "\u{b2}23456789012 ");
    }

    #[test]
    fn param_keeps_the_name_and_skips_a_placeholder() {
        assert_eq!(
            one("?code=abc&state=x"),
            "?code=<redacted>&state=<redacted>"
        );
        assert_eq!(one("code=<redacted>"), "code=<redacted>");
        assert_eq!(one("codes=5 xcode=1"), "codes=5 xcode=1");
        assert_eq!(one("state="), "state=<redacted>");
        assert_eq!(one("client_id=a(b"), "client_id=<redacted>");
        assert_eq!(one("code=a)b"), "code=<redacted>)b");
    }

    #[test]
    fn aws_key_needs_alnum_free_edges() {
        assert_eq!(two("k AKIAABCDEFGHIJKLMNOP."), "k <AWS_KEY_ID>.");
        assert_eq!(two("ASIAQRSTUVWXYZ012345"), "<AWS_KEY_ID>");
        assert_eq!(two("xAKIAABCDEFGHIJKLMNOP"), "xAKIAABCDEFGHIJKLMNOP");
        assert_eq!(two("AKIAABCDEFGHIJKLMNOPQ"), "AKIAABCDEFGHIJKLMNOPQ");
        assert_eq!(two("AKIAABCDEFGHIJKLMNO"), "AKIAABCDEFGHIJKLMNO");
    }

    #[test]
    fn secret_label_masks_the_value_and_skips_a_placeholder() {
        assert_eq!(
            two("AWS_SECRET_ACCESS_KEY: abc12"),
            "AWS_SECRET_ACCESS_KEY: <SECRET>"
        );
        assert_eq!(
            two("aws_secret_access_key='short1A'"),
            "aws_secret_access_key='<SECRET>'"
        );
        assert_eq!(
            two("aws_secret_access_key=<SECRET>"),
            "aws_secret_access_key=<SECRET>"
        );
        assert_eq!(
            two("aws_secret_access_key rotates"),
            "aws_secret_access_key rotates"
        );
    }

    #[test]
    fn bare_secret_keeps_hex_and_needs_three_classes() {
        let secret = format!("Ab1{}z", "xy".repeat(18));
        assert_eq!(two(&format!("v {secret} e")), "v <SECRET> e");
        assert_eq!(two(&"a".repeat(40)), "a".repeat(40));
        assert_eq!(
            two(&"0123456789abcdef".repeat(2)),
            "0123456789abcdef".repeat(2)
        );
        assert_eq!(two(&"Zz".repeat(20)), "Zz".repeat(20));
        assert_eq!(two(&format!("+{secret}")), format!("+{secret}"));
        assert_eq!(two(&format!("/{secret}")), "/<SECRET>");
    }

    #[test]
    fn bearer_folds_case_and_unicode_letters() {
        assert_eq!(two("sent Bearer abc.DEF"), "sent Bearer <TOKEN>");
        assert_eq!(two("bearer\u{a0}zzz"), "bearer\u{a0}<TOKEN>");
        assert_eq!(two("BEARER x"), "BEARER <TOKEN>");
        assert_eq!(two("Bearerish words"), "Bearerish words");
        assert_eq!(two("the Bearer"), "the Bearer");
    }

    #[test]
    fn auth_line_gives_a_blank_back_before_a_placeholder() {
        assert_eq!(
            two("Authorization: Basic dXNl"),
            "Authorization: Basic <redacted>"
        );
        assert_eq!(
            two("Authorization: Digest username=bob, response=zzz\nnext"),
            "Authorization: Digest <redacted>\nnext"
        );
        assert_eq!(
            two("Authorization: Basic <redacted>"),
            "Authorization: Basic <redacted>"
        );
        assert_eq!(
            two("Authorization: Basic  <redacted>"),
            "Authorization: Basic <redacted>"
        );
        assert_eq!(
            two("authorization: Ba\u{17f}ic abc"),
            "authorization: Ba\u{17f}ic <redacted>"
        );
        assert_eq!(
            two("Authorization: Basic \n"),
            "Authorization: <redacted> \n"
        );
    }

    #[test]
    fn labelled_masks_words_quotes_and_schemes() {
        assert_eq!(two("password=hunter2 ok"), "password=<redacted> ok");
        assert_eq!(two("pwd = 'x y'"), "pwd = '<redacted>'");
        assert_eq!(two("password: \"abc"), "password: \"<redacted>");
        assert_eq!(two("password: \"\""), "password: \"\"");
        assert_eq!(two("token=Basic abc"), "token=Basic <redacted>");
        assert_eq!(two("token=Basic <TOKEN>"), "token=Basic <TOKEN>");
        assert_eq!(two("token count"), "token count");
        assert_eq!(two("TO\u{212a}EN=x"), "TO\u{212a}EN=<redacted>");
        assert_eq!(two("{\"token\": \"xyz\"}"), "{\"token\": \"<redacted>\"}");
    }

    #[test]
    fn url_credentials_keep_the_scheme() {
        assert_eq!(two("https://user:pw@host/x"), "https://<redacted>@host/x");
        assert_eq!(
            two("git+ssh://ci:tok@git.example/r"),
            "git+ssh://<redacted>@git.example/r"
        );
        assert_eq!(two("https://host:8443/x"), "https://host:8443/x");
        assert_eq!(two("a://b:"), "a://b:");
    }

    #[test]
    fn dashed_id_needs_digit_free_edges() {
        assert_eq!(two("id 1234-5678-9012 x"), "id <ACCOUNT_ID> x");
        assert_eq!(two("2026-12-25"), "2026-12-25");
        assert_eq!(two("1234-5678-9012-3456"), "1234-5678-9012-3456");
        assert_eq!(two("-1234-5678-9012"), "-1234-5678-9012");
    }

    #[test]
    fn arn_runs_to_a_stop_character() {
        assert_eq!(two("see arn:aws-cn:s3:::b/k now"), "see <ARN> now");
        assert_eq!(two("arn:aws:iam::1:role/x)"), "<ARN>)");
        assert_eq!(two("arn:none"), "arn:none");
        assert_eq!(two("arn:aws:"), "arn:aws:");
        assert_eq!(two("arn:aws\u{e9}:x"), "<ARN>");
    }

    #[test]
    fn pem_key_runs_to_the_end_line_or_the_text_end() {
        let pem = "-----BEGIN PRIVATE KEY-----\nAB\n-----END PRIVATE KEY-----";
        assert_eq!(two(&format!("a\n{pem}\nb")), "a\n<PRIVATE_KEY>\nb");
        assert_eq!(
            two("-----BEGIN RSA PRIVATE KEY-----\nAAAA"),
            "<PRIVATE_KEY>"
        );
        assert_eq!(
            two("-----BEGIN CERTIFICATE-----\nA"),
            "-----BEGIN CERTIFICATE-----\nA"
        );
        assert_eq!(
            two("-----BEGIN rsa PRIVATE KEY-----"),
            "-----BEGIN rsa PRIVATE KEY-----"
        );
        assert_eq!(two(&format!("{pem}{pem}")), "<PRIVATE_KEY><PRIVATE_KEY>");
    }

    #[test]
    fn email_takes_the_last_dot_with_two_letters() {
        assert_eq!(two("mail a.b+c@example.com now"), "mail <EMAIL> now");
        assert_eq!(two("a@b.co."), "<EMAIL>.");
        assert_eq!(two("a@b.c.d.ee.f"), "<EMAIL>.f");
        assert_eq!(two("a@b.c"), "a@b.c");
        assert_eq!(two("@handle"), "@handle");
        assert_eq!(two("\u{e9}a@b.co"), "\u{e9}<EMAIL>");
    }

    #[test]
    fn long_run_needs_a_hundred_characters() {
        assert_eq!(two(&"a".repeat(100)), "<TOKEN>");
        assert_eq!(two(&"a".repeat(99)), "a".repeat(99));
        assert_eq!(two(&format!("{}==", "a".repeat(98))), "<TOKEN>");
        // The equals signs give one back before a class character.
        assert_eq!(two(&format!("{}=-", "a".repeat(100))), format!("<TOKEN>=-"));
        assert_eq!(two(&format!("x {} y", "Ab/".repeat(40))), "x <TOKEN> y");
    }

    #[test]
    fn vendor_token_needs_ten_characters() {
        assert_eq!(two("ghp_a1B2c3D4e5"), "<TOKEN>");
        assert_eq!(two("key sk-x9Y8z7W6v5"), "key <TOKEN>");
        assert_eq!(two("xoxb-1234567890ab"), "<TOKEN>");
        assert_eq!(two("xoxc-1234567890ab"), "xoxc-1234567890ab");
        assert_eq!(two("sk-learn"), "sk-learn");
        assert_eq!(two("_ghp_a1B2c3D4e5"), "_ghp_a1B2c3D4e5");
    }

    #[test]
    fn mask_repeats_to_a_fixed_point_and_keeps_astral_text() {
        assert_eq!(mask("alice@example.com-bob@example.com"), "<EMAIL><EMAIL>");
        assert_eq!(
            mask("111111111111us-east-1_AbC123"),
            "<ACCOUNT_ID><POOL_ID>"
        );
        assert_eq!(mask("\u{1f600}x\u{0}"), "\u{1f600}x\u{0}");
        assert_eq!(mask(""), "");
    }
}

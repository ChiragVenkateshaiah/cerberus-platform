//! cerberus-core-rs: the std-only differential oracle of agents/cerberus_core (ADR 0049).
//! It is a test tool. Shipped code never runs it.
//!
//! Protocol: one JSON request per input line, one JSON reply per output line.
//!   request  {"id": N, "op": "echo", "in": <any value>}
//!   reply    {"id": N, "ok": <the same value>}
//!   refused  {"id": N, "refused": "unknown_op"}       an op this build does not have
//!   refused  {"id": null, "refused": "bad_request"}   a line that is not a valid request
//!   refused  {"id": null, "refused": "line_too_long"} a line over 1 MiB
//!
//! The only argument is --version. The tool reads no environment variable and does no file
//! or network I/O. Its exit code is 0 on success and 2 for any other argument.

mod caps;
mod heal;
mod json;
mod ledger;
mod mask;
mod seal;
mod sha256;
mod unicode_tables;

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::io::{self, BufRead, Read, Write};
use std::process::ExitCode;

use json::{MAX_LINE_BYTES, Value};

const VERSION: &str = "0.0.1";

enum Line {
    End,
    TooLong,
    Text,
}

fn main() -> ExitCode {
    // args_os does not panic on a non-UTF-8 argument; such an argument takes the usage path.
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    match args.as_slice() {
        [] => match serve(io::stdin().lock(), io::stdout().lock()) {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => {
                eprintln!("cerberus-core-rs: I/O error");
                ExitCode::from(1)
            }
        },
        [arg] if arg.as_os_str() == OsStr::new("--version") => {
            println!("cerberus-core-rs {VERSION}");
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("usage: cerberus-core-rs [--version]");
            ExitCode::from(2)
        }
    }
}

/// Answers each request line with one reply line. It takes any streams, so the tests use memory.
fn serve<R: BufRead, W: Write>(mut input: R, mut output: W) -> io::Result<()> {
    let mut line = Vec::new();
    loop {
        let reply = match read_line(&mut input, &mut line)? {
            Line::End => return Ok(()),
            Line::TooLong => envelope(Value::Null, "refused", Value::Str("line_too_long".into())),
            Line::Text => answer(&line),
        };
        writeln!(output, "{}", json::encode(&reply))?;
        output.flush()?;
    }
}

/// Reads one line of at most MAX_LINE_BYTES bytes (the newline is not counted). A longer line is
/// read up to its newline and dropped, so the next line is still answered.
fn read_line<R: BufRead>(input: &mut R, buf: &mut Vec<u8>) -> io::Result<Line> {
    buf.clear();
    let limit = MAX_LINE_BYTES as u64 + 2;
    let read = (&mut *input).take(limit).read_until(b'\n', buf)?;
    if read == 0 {
        return Ok(Line::End);
    }
    if buf.last() == Some(&b'\n') {
        buf.pop();
    } else if read as u64 == limit {
        input.skip_until(b'\n')?;
        return Ok(Line::TooLong);
    }
    Ok(if buf.len() > MAX_LINE_BYTES {
        Line::TooLong
    } else {
        Line::Text
    })
}

/// The reply to one request line. A line that is not a valid request is refused as bad_request.
fn answer(line: &[u8]) -> Value {
    let bad = || envelope(Value::Null, "refused", Value::Str("bad_request".into()));
    let Ok(text) = std::str::from_utf8(line) else {
        return bad();
    };
    let Ok(Value::Obj(request)) = json::parse_with_floats(text) else {
        return bad();
    };
    if request
        .keys()
        .any(|key| !matches!(key.as_str(), "id" | "op" | "in"))
    {
        return bad();
    }
    let (Some(Value::Int(id)), Some(Value::Str(op))) = (request.get("id"), request.get("op"))
    else {
        return bad();
    };
    let id = Value::Int(id.clone());
    // A float is in the subset only as the whole `in` of a parse_money request.
    let float_ok = op == "parse_money";
    if request
        .iter()
        .any(|(key, value)| has_float(value) && !(float_ok && key == "in" && is_float(value)))
    {
        return bad();
    }
    match op.as_str() {
        "to_micro" | "format" | "parse_money" | "parse_row" | "parse" | "row_line" => {
            let Some(input) = request.get("in") else {
                return bad();
            };
            match ledger_op(op, input) {
                Ok(value) => envelope(id, "ok", value),
                Err(code) => envelope(id, "refused", Value::Str(code.into())),
            }
        }
        "sha256" | "seal_check" | "caps_check" | "heal" => {
            let Some(input) = request.get("in") else {
                return bad();
            };
            match stage2_op(op, input) {
                Ok(value) => envelope(id, "ok", value),
                Err(code) => envelope(id, "refused", Value::Str(code.into())),
            }
        }
        "echo" => match request.get("in") {
            Some(value) => envelope(id, "ok", value.clone()),
            None => bad(),
        },
        "mask" | "mask_step_one" | "mask_step_two" => {
            let f: fn(&str) -> String = match op.as_str() {
                "mask" => mask::mask,
                "mask_step_one" => mask::mask_step_one,
                _ => mask::mask_step_two,
            };
            match request.get("in") {
                Some(Value::Str(text)) => envelope(id, "ok", Value::Str(f(text))),
                Some(_) => envelope(id, "refused", Value::Str("bad_input".into())),
                None => bad(),
            }
        }
        _ => envelope(id, "refused", Value::Str("unknown_op".into())),
    }
}

fn is_float(value: &Value) -> bool {
    matches!(value, Value::Float(_))
}

fn has_float(value: &Value) -> bool {
    match value {
        Value::Float(_) => true,
        Value::Arr(items) => items.iter().any(has_float),
        Value::Obj(map) => map.values().any(has_float),
        _ => false,
    }
}

/// The ledger ops (slice 20.11d). A wrong type of `in` is refused as bad_input.
fn ledger_op(op: &str, input: &Value) -> ledger::Reply {
    match (op, input) {
        ("to_micro", Value::Str(text)) => ledger::to_micro(text),
        ("format", Value::Int(text)) => ledger::format_micro(text),
        ("parse_money", value) => ledger::parse_money(value),
        ("parse_row", Value::Str(text)) => ledger::parse_row(text),
        ("parse", Value::Str(text)) => match ledger::base64_decode(text) {
            Some(bytes) => ledger::parse(&bytes),
            None => Err("bad_input"),
        },
        ("row_line", Value::Obj(map)) => ledger::row_line(map),
        _ => Err("bad_input"),
    }
}

/// The stage 2 ops (ADR 0049 amendment 1). A wrong shape of `in` is refused as bad_input.
fn stage2_op(op: &str, input: &Value) -> ledger::Reply {
    match (op, input) {
        ("sha256", value) => sha256_op(value),
        ("seal_check", Value::Obj(map)) => seal_check_op(map),
        ("caps_check", Value::Obj(map)) => caps::run(map),
        ("heal", Value::Obj(map)) => heal_op(map),
        _ => Err("bad_input"),
    }
}

/// The most message bytes the sha256 op hashes in one request (a repeat can ask for more).
const SHA256_MAX_BYTES: u128 = 64 * 1024 * 1024;

/// `in` is base64 text, or {"b64": text, "repeat": n}: the hex digest of the bytes, repeated n times.
fn sha256_op(input: &Value) -> ledger::Reply {
    let (text, repeat) = match input {
        Value::Str(text) => (text, 1u128),
        Value::Obj(map) if map.len() == 2 => match (map.get("b64"), map.get("repeat")) {
            (Some(Value::Str(text)), Some(Value::Int(n))) => {
                (text, n.parse::<u128>().map_err(|_| "bad_input")?)
            }
            _ => return Err("bad_input"),
        },
        _ => return Err("bad_input"),
    };
    let bytes = ledger::base64_decode(text).ok_or("bad_input")?;
    // `repeat` is bounded on its own: an empty body makes the byte product 0 for any repeat, and the
    // loop below would then run up to u128 times (found by the stage 2 review).
    if repeat > SHA256_MAX_BYTES || (bytes.len() as u128).saturating_mul(repeat) > SHA256_MAX_BYTES
    {
        return Err("bad_input");
    }
    let mut hasher = sha256::Sha256::new();
    if !bytes.is_empty() {
        for _ in 0..repeat {
            hasher.update(&bytes);
        }
    }
    Ok(Value::Str(sha256::hex(&hasher.finish())))
}

/// A field that is base64 text, or null for "no such file".
fn optional_bytes(
    map: &BTreeMap<String, Value>,
    name: &str,
) -> Result<Option<Vec<u8>>, &'static str> {
    match map.get(name) {
        Some(Value::Null) => Ok(None),
        Some(Value::Str(text)) => ledger::base64_decode(text).map(Some).ok_or("bad_input"),
        _ => Err("bad_input"),
    }
}

/// `in` is {"ledger": base64 or null, "seal": base64 or null, "day": text}.
fn seal_check_op(map: &BTreeMap<String, Value>) -> ledger::Reply {
    if map.len() != 3 {
        return Err("bad_input");
    }
    let (ledger_file, seal_file) = (optional_bytes(map, "ledger")?, optional_bytes(map, "seal")?);
    let Some(Value::Str(day)) = map.get("day") else {
        return Err("bad_input");
    };
    let action = seal::seal_check(ledger_file.as_deref(), seal_file.as_deref(), day)?;
    let mut out = BTreeMap::new();
    match action {
        seal::Action::Keep => out.insert("action".to_string(), Value::Str("keep".into())),
        seal::Action::FirstStart => {
            out.insert("action".to_string(), Value::Str("first_start".into()))
        }
        seal::Action::Write(text) => {
            out.insert("seal".to_string(), Value::Str(text));
            out.insert("action".to_string(), Value::Str("write".into()))
        }
    };
    Ok(Value::Obj(out))
}

/// `in` is {"ledger": base64, "seal": base64 or null}: the reply is the base64 of the bytes left.
fn heal_op(map: &BTreeMap<String, Value>) -> ledger::Reply {
    if map.len() != 2 {
        return Err("bad_input");
    }
    let Some(Value::Str(text)) = map.get("ledger") else {
        return Err("bad_input");
    };
    let data = ledger::base64_decode(text).ok_or("bad_input")?;
    let seal_file = optional_bytes(map, "seal")?;
    let healed = heal::heal(&data, seal_file.as_deref())?;
    Ok(Value::Str(ledger::base64_encode(&healed)))
}

/// {"id": id, "<key>": body}. The writer sorts the keys.
fn envelope(id: Value, key: &str, body: Value) -> Value {
    let mut map = BTreeMap::new();
    map.insert("id".to_string(), id);
    map.insert(key.to_string(), body);
    Value::Obj(map)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn sha256_repeat_is_bounded_even_for_an_empty_body() {
        // An empty body used to make the byte product 0, so a huge repeat looped for ever.
        for repeat in ["1000000000000", "18446744073709551616", "67108865"] {
            let line = format!(
                "{{\"id\":1,\"op\":\"sha256\",\"in\":{{\"b64\":\"\",\"repeat\":{repeat}}}}}\n"
            );
            assert!(run(line.as_bytes()).contains("bad_input"), "{repeat}");
        }
        let one = "{\"id\":2,\"op\":\"sha256\",\"in\":{\"b64\":\"QQ==\",\"repeat\":67108865}}\n";
        assert!(run(one.as_bytes()).contains("bad_input"));
        let empty = "{\"id\":3,\"op\":\"sha256\",\"in\":{\"b64\":\"\",\"repeat\":5}}\n";
        assert!(
            run(empty.as_bytes())
                .contains("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
        );
    }

    fn run(input: &[u8]) -> String {
        let mut out = Vec::new();
        serve(Cursor::new(input), &mut out).unwrap();
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn echo_round_trip_sorts_keys() {
        let out = run(br#"{"id":1,"op":"echo","in":{"b":[1,"\u00e9"],"a":null}}"#);
        assert_eq!(
            out,
            "{\"id\": 1, \"ok\": {\"a\": null, \"b\": [1, \"\\u00e9\"]}}\n"
        );
    }

    #[test]
    fn echo_keeps_big_integers_and_astral_text() {
        let out =
            run(br#"{"id":2,"op":"echo","in":[123456789012345678901234567890,"\ud83d\ude00"]}"#);
        assert_eq!(
            out,
            "{\"id\": 2, \"ok\": [123456789012345678901234567890, \"\\ud83d\\ude00\"]}\n"
        );
    }

    #[test]
    fn bad_lines_are_refused_without_the_input() {
        let bad = "{\"id\": null, \"refused\": \"bad_request\"}\n";
        assert_eq!(run(b"not json\n"), bad);
        assert_eq!(run(b"\n"), bad);
        assert_eq!(run(br#"{"id":1,"op":"echo"}"#), bad);
        assert_eq!(run(br#"{"id":1,"op":"echo","in":1,"x":2}"#), bad);
        assert_eq!(run(br#"{"id":"1","op":"echo","in":1}"#), bad);
        assert_eq!(run(br#"{"id":1,"op":7,"in":1}"#), bad);
        assert_eq!(run(br#"{"id":1,"op":"echo","in":1.5}"#), bad);
    }

    #[test]
    fn unknown_op_keeps_the_id() {
        assert_eq!(
            run(br#"{"id":7,"op":"seal","in":"x"}"#),
            "{\"id\": 7, \"refused\": \"unknown_op\"}\n"
        );
    }

    #[test]
    fn mask_ops_reply_and_refuse_a_non_string() {
        assert_eq!(
            run(br#"{"id":1,"op":"mask","in":"a@b.co"}"#),
            "{\"id\": 1, \"ok\": \"<EMAIL>\"}\n"
        );
        assert_eq!(
            run(br#"{"id":2,"op":"mask_step_one","in":"123456789012"}"#),
            "{\"id\": 2, \"ok\": \"<ACCOUNT_ID>\"}\n"
        );
        assert_eq!(
            run(br#"{"id":3,"op":"mask_step_two","in":"x=1"}"#),
            "{\"id\": 3, \"ok\": \"x=1\"}\n"
        );
        let refused = "{\"id\": 4, \"refused\": \"bad_input\"}\n";
        assert_eq!(run(br#"{"id":4,"op":"mask","in":5}"#), refused);
        assert_eq!(run(br#"{"id":4,"op":"mask","in":null}"#), refused);
        assert_eq!(
            run(br#"{"id":5,"op":"mask"}"#),
            "{\"id\": null, \"refused\": \"bad_request\"}\n"
        );
    }

    #[test]
    fn each_line_gets_one_reply() {
        let out =
            run(b"{\"id\":1,\"op\":\"echo\",\"in\":\"a\"}\r\n{\"id\":2,\"op\":\"echo\",\"in\":1}");
        assert_eq!(out, "{\"id\": 1, \"ok\": \"a\"}\n{\"id\": 2, \"ok\": 1}\n");
    }

    #[test]
    fn a_line_over_one_mib_is_refused_and_the_next_line_is_answered() {
        let long = format!(
            "{{\"id\":1,\"op\":\"echo\",\"in\":\"{}\"}}\n",
            "a".repeat(MAX_LINE_BYTES)
        );
        let out = run(format!("{long}{{\"id\":2,\"op\":\"echo\",\"in\":1}}\n").as_bytes());
        assert_eq!(
            out,
            "{\"id\": null, \"refused\": \"line_too_long\"}\n{\"id\": 2, \"ok\": 1}\n"
        );
    }

    #[test]
    fn an_unterminated_line_over_one_mib_is_refused() {
        let long = "a".repeat(MAX_LINE_BYTES + 5);
        assert_eq!(
            run(long.as_bytes()),
            "{\"id\": null, \"refused\": \"line_too_long\"}\n"
        );
    }

    #[test]
    fn a_line_of_exactly_one_mib_is_answered() {
        let head = r#"{"id":3,"op":"echo","in":""#;
        let tail = r#""}"#;
        let pad = "a".repeat(MAX_LINE_BYTES - head.len() - tail.len());
        let out = run(format!("{head}{pad}{tail}\n").as_bytes());
        assert!(
            out.starts_with("{\"id\": 3, \"ok\": \""),
            "got: {}",
            out.chars().take(60).collect::<String>()
        );
    }
}

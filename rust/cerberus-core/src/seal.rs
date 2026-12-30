//! The ledger seal (ADR 0049 amendment 1, stage 2): its text, its reader and the seal check of
//! `ledger._check_seal`. Pure functions: bytes in, a decision out. The harness does the file work.
//!
//! The seal file is one JSON object with exactly four keys, `seal` (the int 1), `rows` (an int of
//! zero or more), `tail_sha256` (64 lower-case hex digits) and `opened` (a `YYYY-MM-DD` text).
//! It holds at most 4096 bytes. The ledger text has the header as line 0, and the seal's tail is
//! line `rows`. File modes, owners, links and locks are not modelled here.

use std::collections::BTreeMap;

use crate::json::{self, Value};
use crate::ledger::{Node, cps_ascii, cps_is, read_json};
use crate::sha256;

pub const SEAL_MAX_BYTES: usize = 4096;
const KEYS: [&str; 4] = ["seal", "rows", "tail_sha256", "opened"];
pub const REFUSED: &str = "ledger_error";

pub struct Seal {
    /// The row count; None when it does not fit in a usize (then it is above any real count).
    pub rows: Option<usize>,
    pub tail: String,
    pub opened: String,
}

/// The sha256 of one ledger line (no newline), as 64 hex digits.
pub fn line_hash(line: &str) -> String {
    sha256::hex_digest(line.as_bytes())
}

/// Reads a seal file. Any fault gives Err: a seal that is not exactly ours refuses.
pub fn read_seal(data: &[u8]) -> Result<Seal, ()> {
    if data.len() > SEAL_MAX_BYTES {
        return Err(());
    }
    let text = std::str::from_utf8(data).map_err(|_| ())?;
    // Python json.loads refuses a text that starts with a BOM; read_json does too (not a value).
    let Node::Obj(members) = read_json(text)? else {
        return Err(());
    };
    if members.len() != KEYS.len() {
        return Err(());
    }
    let get = |name: &str| -> Result<&Node, ()> {
        members
            .iter()
            .find(|(k, _)| cps_is(k, name))
            .map(|(_, v)| v)
            .ok_or(())
    };
    match get("seal")? {
        Node::Int(n) if n == "1" => {}
        _ => return Err(()),
    }
    let rows = match get("rows")? {
        Node::Int(n) if !n.starts_with('-') => n.parse::<usize>().ok(),
        _ => return Err(()),
    };
    let tail = match get("tail_sha256")? {
        Node::Str(s) => cps_ascii(s)
            .filter(|t| t.len() == 64 && t.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))),
        _ => None,
    }
    .ok_or(())?;
    let opened = match get("opened")? {
        Node::Str(s) => cps_ascii(s).filter(|d| date_shape(d)),
        _ => None,
    }
    .ok_or(())?;
    Ok(Seal { rows, tail, opened })
}

/// `[0-9]{4}-[0-9]{2}-[0-9]{2}` as a full match.
pub fn date_shape(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// The seal text that `_stage_seal` writes: sorted keys, `", "` and `": "` separators, a newline.
pub fn seal_text(rows: usize, tail: &str, opened: &str) -> String {
    let mut map = BTreeMap::new();
    map.insert("seal".to_string(), Value::Int("1".into()));
    map.insert("rows".to_string(), Value::Int(rows.to_string()));
    map.insert("tail_sha256".to_string(), Value::Str(tail.into()));
    map.insert("opened".to_string(), Value::Str(opened.into()));
    format!("{}\n", json::encode(&Value::Obj(map)))
}

/// The lines of a ledger text that ends with a newline: line 0 is the header.
pub fn ledger_lines(data: &[u8]) -> Option<Vec<&str>> {
    let text = std::str::from_utf8(data).ok()?;
    Some(text.strip_suffix('\n')?.split('\n').collect())
}

/// What the call must do about the seal file.
#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    /// The seal is right; nothing is written.
    Keep,
    /// Write this seal text (a rebuild, or a catch-up of one row).
    Write(String),
    /// No ledger and no seal: a first start. The ledger and the seal are created.
    FirstStart,
}

/// `ledger_missing`, a first start, or the seal check. `ledger` is None when the ledger file does
/// not exist. `seal` is None when the seal file does not exist. Err is a refusal code, or
/// "bad_input" when `ledger` is not a UTF-8 text that ends with a newline (a precondition of
/// `_check_seal`: `_parse` has read the file).
pub fn seal_check(
    ledger: Option<&[u8]>,
    seal: Option<&[u8]>,
    day: &str,
) -> Result<Action, &'static str> {
    let Some(ledger) = ledger else {
        return if seal.is_some() {
            Err("ledger_missing")
        } else {
            Ok(Action::FirstStart)
        };
    };
    let lines = ledger_lines(ledger).ok_or("bad_input")?;
    let count = lines.len() - 1;
    let Some(seal) = seal else {
        return Ok(Action::Write(seal_text(
            count,
            &line_hash(lines[count]),
            day,
        )));
    };
    let seal = read_seal(seal).map_err(|()| REFUSED)?;
    let Some(rows) = seal.rows else {
        return Err(REFUSED);
    };
    if count < rows || line_hash(lines[rows]) != seal.tail {
        return Err(REFUSED);
    }
    if count == rows {
        return Ok(Action::Keep);
    }
    if count == rows + 1 {
        return Ok(Action::Write(seal_text(
            count,
            &line_hash(lines[count]),
            &seal.opened,
        )));
    }
    Err(REFUSED)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seal_for(ledger: &str, rows: usize) -> Vec<u8> {
        let lines: Vec<&str> = ledger.strip_suffix('\n').unwrap().split('\n').collect();
        seal_text(rows, &line_hash(lines[rows]), "2026-12-01").into_bytes()
    }

    const L2: &str = "H\nr1\nr2\n";

    #[test]
    fn the_seal_text_is_sorted_with_python_separators() {
        let tail = "a".repeat(64);
        assert_eq!(
            seal_text(3, &tail, "2026-12-01"),
            format!(
                "{{\"opened\": \"2026-12-01\", \"rows\": 3, \"seal\": 1, \"tail_sha256\": \"{tail}\"}}\n"
            )
        );
    }

    #[test]
    fn a_missing_seal_is_rebuilt_with_the_day() {
        let got = seal_check(Some(L2.as_bytes()), None, "2026-12-30").unwrap();
        assert_eq!(
            got,
            Action::Write(seal_text(2, &line_hash("r2"), "2026-12-30"))
        );
    }

    #[test]
    fn a_matching_seal_is_kept() {
        let seal = seal_for(L2, 2);
        assert_eq!(
            seal_check(Some(L2.as_bytes()), Some(&seal), "d").unwrap(),
            Action::Keep
        );
    }

    #[test]
    fn one_row_ahead_is_caught_up_and_two_rows_ahead_refuse() {
        let seal = seal_for(L2, 1);
        assert_eq!(
            seal_check(Some(L2.as_bytes()), Some(&seal), "d").unwrap(),
            Action::Write(seal_text(2, &line_hash("r2"), "2026-12-01"))
        );
        let seal0 = seal_for(L2, 0);
        assert_eq!(
            seal_check(Some(L2.as_bytes()), Some(&seal0), "d"),
            Err(REFUSED)
        );
    }

    #[test]
    fn a_rollback_an_edit_and_a_bad_seal_refuse() {
        let seal = seal_for(L2, 2);
        assert_eq!(seal_check(Some(b"H\nr1\n"), Some(&seal), "d"), Err(REFUSED));
        assert_eq!(
            seal_check(Some(b"H\nr1\nEDIT\n"), Some(&seal), "d"),
            Err(REFUSED)
        );
        assert_eq!(
            seal_check(Some(L2.as_bytes()), Some(b"{}"), "d"),
            Err(REFUSED)
        );
    }

    #[test]
    fn a_missing_ledger_is_missing_with_a_seal_and_a_first_start_without() {
        assert_eq!(seal_check(None, Some(b"x"), "d"), Err("ledger_missing"));
        assert_eq!(seal_check(None, None, "d"), Ok(Action::FirstStart));
    }

    #[test]
    fn the_reader_is_strict() {
        let tail = "b".repeat(64);
        let ok = |s: String| read_seal(s.as_bytes()).is_ok();
        let body = |seal: &str, rows: &str, tail: &str, opened: &str| {
            format!(
                "{{\"seal\": {seal}, \"rows\": {rows}, \"tail_sha256\": \"{tail}\", \"opened\": \"{opened}\"}}\n"
            )
        };
        assert!(ok(body("1", "0", &tail, "2026-12-01")));
        assert!(!ok(body("true", "0", &tail, "2026-12-01")));
        assert!(!ok(body("1.0", "0", &tail, "2026-12-01")));
        assert!(!ok(body("1", "1.0", &tail, "2026-12-01")));
        assert!(!ok(body("1", "-1", &tail, "2026-12-01")));
        assert!(ok(body("1", "-0", &tail, "2026-12-01")));
        assert!(!ok(body("1", "0", &"B".repeat(64), "2026-12-01")));
        assert!(!ok(body("1", "0", &tail, "2026-12-1")));
        assert!(!ok(format!(
            "\u{feff}{}",
            body("1", "0", &tail, "2026-12-01")
        )));
        assert!(!ok(
            body("1", "0", &tail, "2026-12-01").replace(", \"opened", ", \"rows\": 0, \"opened")
        ));
        assert!(!read_seal(&vec![b' '; SEAL_MAX_BYTES + 1]).is_ok());
    }
}

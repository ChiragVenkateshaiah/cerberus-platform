//! The money and row rules of the ledger (ADR 0049 D1, stage 1, slice 20.11d). Std only.
//!
//! Ops: `to_micro`, `format`, `parse_money`, `parse_row`, `parse` and `row_line`. Every refusal
//! is the one code `ledger_error`. The port was written from the docstrings and the tests of
//! `agents/cerberus_core/ledger.py`; the differences the harness found are in the README.
//!
//! No crate, no bignum: money is carried as decimal digit text where it can exceed 64 bits.

use std::collections::{BTreeMap, HashSet};

use crate::json::{self, Value};

/// The most whole digits of a stored amount.
const MAX_WHOLE_DIGITS: usize = 12;
/// The most digits of an int literal in a row (the CPython default limit, 4300).
const MAX_INT_DIGITS: usize = 4300;
/// The deepest nesting a row text may have before it is refused.
const MAX_ROW_DEPTH: usize = 200;

/// The one refusal code of these ops.
pub const REFUSED: &str = "ledger_error";

/// The result of an op: a JSON value or a refusal.
pub type Reply = Result<Value, &'static str>;

// ---------------------------------------------------------------------------------------------
// Decimal text helpers (no bignum)

/// Strips leading zeros; an empty or all-zero text becomes "0".
fn strip_zeros(digits: &str) -> &str {
    let stripped = digits.trim_start_matches('0');
    if stripped.is_empty() { "0" } else { stripped }
}

/// Adds one to a decimal digit text.
fn increment(digits: &str) -> String {
    let mut bytes: Vec<u8> = digits.bytes().collect();
    let mut i = bytes.len();
    loop {
        if i == 0 {
            bytes.insert(0, b'1');
            break;
        }
        i -= 1;
        if bytes[i] == b'9' {
            bytes[i] = b'0';
        } else {
            bytes[i] += 1;
            break;
        }
    }
    String::from_utf8(bytes).unwrap_or_default()
}

fn signed(negative: bool, magnitude: &str) -> String {
    if negative && magnitude != "0" {
        format!("-{magnitude}")
    } else {
        magnitude.to_string()
    }
}

// ---------------------------------------------------------------------------------------------
// to_micro: ceiling of the exact decimal value of a float's repr text times one million

/// `text` is the `repr` of a Python float or int. The result is the integer text of
/// ceil(value * 10^6), exact, or a refusal for a non-finite value or text that is no number.
pub fn to_micro(text: &str) -> Reply {
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    if matches!(body, "inf" | "nan") {
        return Err(REFUSED);
    }
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    let (int_part, frac_part) = match mantissa.split_once('.') {
        Some((i, f)) => (i, f),
        None => (mantissa, ""),
    };
    let all_digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if int_part.is_empty() || !all_digits(int_part) || !all_digits(frac_part) {
        return Err(REFUSED);
    }
    let mut shift: i64 = 6 - frac_part.len() as i64;
    if let Some(exp) = exponent {
        let (sign, digits) = match exp.as_bytes().first() {
            Some(b'-') => (-1i64, &exp[1..]),
            Some(b'+') => (1, &exp[1..]),
            _ => (1, exp),
        };
        if digits.is_empty() || digits.len() > 6 || !all_digits(digits) {
            return Err(REFUSED);
        }
        shift += sign * digits.parse::<i64>().map_err(|_| REFUSED)?;
    }
    let all = format!("{int_part}{frac_part}");
    let digits = strip_zeros(&all);
    // value * 10^6 = digits * 10^shift
    let magnitude = if digits == "0" {
        "0".to_string()
    } else if shift >= 0 {
        format!("{digits}{}", "0".repeat(shift as usize))
    } else {
        let cut = (-shift) as usize;
        if cut >= digits.len() {
            // Less than one, and not zero: the ceiling of a positive is 1; of a negative, 0.
            if negative { "0".into() } else { "1".into() }
        } else {
            let (head, tail) = digits.split_at(digits.len() - cut);
            let rest_nonzero = tail.bytes().any(|b| b != b'0');
            if rest_nonzero && !negative {
                increment(head)
            } else {
                head.to_string()
            }
        }
    };
    Ok(Value::Int(signed(negative, &magnitude)))
}

// ---------------------------------------------------------------------------------------------
// format: integer micro-dollars to a six place decimal string

/// `text` is the exact integer text. The reply is the string, for example "0.019000".
pub fn format_micro(text: &str) -> Reply {
    let text = match text {
        "-0" => "0",
        other => other,
    };
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let padded = format!("{:0>7}", digits);
    let split = padded.len() - 6;
    let whole = strip_zeros(&padded[..split]);
    if whole.len() > MAX_WHOLE_DIGITS {
        return Err(REFUSED);
    }
    let sign = if negative { "-" } else { "" };
    Ok(Value::Str(format!("{sign}{whole}.{}", &padded[split..])))
}

// ---------------------------------------------------------------------------------------------
// parse_money

/// A money string: -?[0-9]{1,12}(\.[0-9]{1,6})? , the whole text. Returns the micro text.
fn money_string(text: &str) -> Reply {
    let (negative, body) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (whole, frac) = match body.split_once('.') {
        Some((w, f)) => (w, Some(f)),
        None => (body, None),
    };
    let digits = |s: &str, lo: usize, hi: usize| {
        (lo..=hi).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
    };
    if !digits(whole, 1, MAX_WHOLE_DIGITS) {
        return Err(REFUSED);
    }
    let frac = frac.unwrap_or("");
    if body.contains('.') && !digits(frac, 1, 6) {
        return Err(REFUSED);
    }
    let all = format!("{whole}{frac:0<6}");
    Ok(Value::Int(signed(negative, strip_zeros(&all))))
}

/// A JSON float, from its exact text: Python `round(value * 1_000_000)`, half to even, after the
/// double multiplication. A non-finite value, an overflow or a result of 13 whole digits is refused.
fn money_float(text: &str) -> Reply {
    let value: f64 = text.parse().map_err(|_| REFUSED)?;
    if !value.is_finite() {
        return Err(REFUSED);
    }
    let scaled = value * 1_000_000.0;
    if !scaled.is_finite() {
        return Err(REFUSED);
    }
    let rounded = scaled.round_ties_even();
    if rounded.abs() >= 1e18 {
        return Err(REFUSED);
    }
    Ok(Value::Int((rounded as i64).to_string()))
}

/// `value` is a string or a float text. Anything else is refused.
pub fn parse_money(value: &Value) -> Reply {
    match value {
        Value::Str(text) => money_string(text),
        Value::Float(text) => money_float(text),
        _ => Err(REFUSED),
    }
}

// ---------------------------------------------------------------------------------------------
// A JSON reader for ledger rows: Python json.loads rules, with code points for strings

pub(crate) type Cps = Vec<u32>;

#[derive(Debug)]
pub(crate) enum Node {
    Null,
    Bool,
    Int(String),
    Float(String),
    Str(Cps),
    Arr,
    Obj(Vec<(Cps, Node)>),
}

struct Reader<'a> {
    bytes: &'a [u8],
    text: &'a str,
    pos: usize,
}

pub(crate) type Parsed<T> = Result<T, ()>;

impl Reader<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn lit(&mut self, word: &str) -> Parsed<()> {
        if self.text[self.pos..].starts_with(word) {
            self.pos += word.len();
            Ok(())
        } else {
            Err(())
        }
    }

    fn digits(&mut self) -> Parsed<()> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        if self.pos == start { Err(()) } else { Ok(()) }
    }

    fn number(&mut self) -> Parsed<Node> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => self.digits()?,
            _ => return Err(()),
        }
        let mut float = false;
        if self.peek() == Some(b'.') {
            self.pos += 1;
            self.digits()?;
            float = true;
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            self.digits()?;
            float = true;
        }
        let text = &self.text[start..self.pos];
        // CPython refuses an int literal of more than 4300 digits (its default digit limit).
        if !float && text.trim_start_matches('-').len() > MAX_INT_DIGITS {
            return Err(());
        }
        Ok(if float {
            Node::Float(text.to_string())
        } else if text == "-0" {
            Node::Int("0".to_string())
        } else {
            Node::Int(text.to_string())
        })
    }

    fn hex4(&mut self) -> Parsed<u32> {
        let slice = self.bytes.get(self.pos..self.pos + 4).ok_or(())?;
        let mut code = 0u32;
        for &b in slice {
            code = code * 16 + (b as char).to_digit(16).ok_or(())?;
        }
        self.pos += 4;
        Ok(code)
    }

    fn string(&mut self) -> Parsed<Cps> {
        self.pos += 1; // the opening quote
        let mut out = Cps::new();
        loop {
            let c = self.text[self.pos..].chars().next().ok_or(())?;
            self.pos += c.len_utf8();
            match c {
                '"' => return Ok(out),
                '\\' => {
                    let e = self.peek().ok_or(())?;
                    self.pos += 1;
                    match e {
                        b'"' => out.push(0x22),
                        b'\\' => out.push(0x5c),
                        b'/' => out.push(0x2f),
                        b'b' => out.push(8),
                        b'f' => out.push(12),
                        b'n' => out.push(10),
                        b'r' => out.push(13),
                        b't' => out.push(9),
                        b'u' => {
                            let high = self.hex4()?;
                            // A high surrogate followed by an escaped low one is one character.
                            if (0xD800..0xDC00).contains(&high)
                                && self.bytes.get(self.pos..self.pos + 2) == Some(b"\\u")
                            {
                                let save = self.pos;
                                self.pos += 2;
                                let low = self.hex4()?;
                                if (0xDC00..0xE000).contains(&low) {
                                    out.push(0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00));
                                    continue;
                                }
                                self.pos = save;
                            }
                            out.push(high);
                        }
                        _ => return Err(()),
                    }
                }
                c if (c as u32) < 0x20 => return Err(()),
                c => out.push(c as u32),
            }
        }
    }

    fn value(&mut self, depth: usize) -> Parsed<Node> {
        if depth > MAX_ROW_DEPTH {
            return Err(());
        }
        match self.peek().ok_or(())? {
            b'"' => Ok(Node::Str(self.string()?)),
            b'{' => {
                self.pos += 1;
                let mut members: Vec<(Cps, Node)> = Vec::new();
                let mut seen: HashSet<Cps> = HashSet::new();
                self.skip_ws();
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Ok(Node::Obj(members));
                }
                loop {
                    self.skip_ws();
                    if self.peek() != Some(b'"') {
                        return Err(());
                    }
                    let key = self.string()?;
                    self.skip_ws();
                    if self.peek() != Some(b':') {
                        return Err(());
                    }
                    self.pos += 1;
                    self.skip_ws();
                    let node = self.value(depth + 1)?;
                    if !seen.insert(key.clone()) {
                        return Err(()); // a duplicate key
                    }
                    members.push((key, node));
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(Node::Obj(members));
                        }
                        _ => return Err(()),
                    }
                }
            }
            b'[' => {
                self.pos += 1;
                self.skip_ws();
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(Node::Arr);
                }
                loop {
                    self.skip_ws();
                    self.value(depth + 1)?;
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(Node::Arr);
                        }
                        _ => return Err(()),
                    }
                }
            }
            b't' => self.lit("true").map(|()| Node::Bool),
            b'f' => self.lit("false").map(|()| Node::Bool),
            b'n' => self.lit("null").map(|()| Node::Null),
            // NaN, Infinity and -Infinity are refused: they are not numbers here.
            b'-' | b'0'..=b'9' => self.number(),
            _ => Err(()),
        }
    }
}

pub(crate) fn read_json(text: &str) -> Parsed<Node> {
    let mut reader = Reader {
        bytes: text.as_bytes(),
        text,
        pos: 0,
    };
    reader.skip_ws();
    let node = reader.value(0)?;
    reader.skip_ws();
    if reader.pos == text.len() {
        Ok(node)
    } else {
        Err(())
    }
}

// ---------------------------------------------------------------------------------------------
// parse_row, parse

const ROW_KEYS: [&str; 8] = [
    "kind",
    "cost_usd",
    "date",
    "session",
    "turn",
    "model",
    "source_region",
    "region_reason",
];

pub(crate) struct Row {
    pub(crate) kind: String,
    pub(crate) micro: String,
    pub(crate) date: String,
    pub(crate) session: Cps,
    pub(crate) turn: String,
}

pub(crate) fn cps_is(cps: &[u32], word: &str) -> bool {
    cps.iter().copied().eq(word.chars().map(|c| c as u32))
}

pub(crate) fn cps_ascii(cps: &[u32]) -> Option<String> {
    cps.iter()
        .map(|&c| char::from_u32(c).filter(char::is_ascii))
        .collect()
}

fn row_from(line: &str) -> Parsed<Row> {
    let Node::Obj(members) = read_json(line)? else {
        return Err(());
    };
    if members.len() != ROW_KEYS.len() {
        return Err(());
    }
    let get = |name: &str| -> Parsed<&Node> {
        members
            .iter()
            .find(|(k, _)| cps_is(k, name))
            .map(|(_, v)| v)
            .ok_or(())
    };
    let mut strings: BTreeMap<&str, Cps> = BTreeMap::new();
    for name in ROW_KEYS {
        let node = get(name)?;
        if let (Node::Str(s), false) = (node, name == "cost_usd") {
            strings.insert(name, s.clone());
        }
    }
    let Node::Str(kind) = get("kind")? else {
        return Err(());
    };
    let kind = cps_ascii(kind).ok_or(())?;
    if kind != "reserve" && kind != "settle" {
        return Err(());
    }
    let micro = match get("cost_usd")? {
        Node::Str(s) => money_string(&cps_ascii(s).ok_or(())?),
        Node::Float(t) => money_float(t),
        _ => Err(REFUSED),
    }
    .map_err(|_| ())?;
    let Value::Int(micro) = micro else {
        return Err(());
    };
    // A reserve is a worst case booked up front: it cannot be negative.
    if kind == "reserve" && micro.starts_with('-') {
        return Err(());
    }
    let date = cps_ascii(strings.get("date").ok_or(())?).ok_or(())?;
    let shape: Vec<&[u8]> = date.split('-').map(str::as_bytes).collect();
    let digits = |p: &[u8], n: usize| p.len() == n && p.iter().all(u8::is_ascii_digit);
    if shape.len() != 3 || !digits(shape[0], 4) || !digits(shape[1], 2) || !digits(shape[2], 2) {
        return Err(());
    }
    for name in ["session", "model", "source_region", "region_reason"] {
        if !strings.contains_key(name) {
            return Err(());
        }
    }
    let Node::Int(turn) = get("turn")? else {
        return Err(());
    };
    Ok(Row {
        kind,
        micro,
        date,
        session: strings.remove("session").ok_or(())?,
        turn: turn.clone(),
    })
}

fn row_value(row: &Row) -> Value {
    let mut session = String::new();
    json::quote_cps(&row.session, &mut session);
    let mut map = BTreeMap::new();
    map.insert("date".to_string(), Value::Str(row.date.clone()));
    map.insert("kind".to_string(), Value::Str(row.kind.clone()));
    map.insert("micro".to_string(), Value::Int(row.micro.clone()));
    map.insert("session".to_string(), Value::Raw(session));
    map.insert("turn".to_string(), Value::Int(row.turn.clone()));
    Value::Obj(map)
}

/// One ledger row line.
pub fn parse_row(line: &str) -> Reply {
    row_from(line)
        .map(|row| row_value(&row))
        .map_err(|()| REFUSED)
}

/// The rows of a whole ledger file: a header line, then row lines. Every line ends with a newline.
pub(crate) fn parse_rows(data: &[u8]) -> Result<Vec<Row>, &'static str> {
    let text = std::str::from_utf8(data).map_err(|_| REFUSED)?;
    let body = text.strip_suffix('\n').ok_or(REFUSED)?;
    let mut lines = body.split('\n');
    let header = lines.next().ok_or(REFUSED)?;
    let header_ok = match read_json(header) {
        Ok(Node::Obj(members)) => {
            members.len() == 2
                && members
                    .iter()
                    .all(|(k, v)| match (v, cps_ascii(k).as_deref()) {
                        (Node::Str(s), Some("ledger_header")) => cps_is(s, "cerberus-ai-spend"),
                        // Type strict, like Python _header_ok: 3.0, 3e0 and true are refused.
                        (Node::Int(n), Some("schema")) => n == "3",
                        _ => false,
                    })
        }
        _ => false,
    };
    if !header_ok {
        return Err(REFUSED);
    }
    let mut rows = Vec::new();
    for line in lines {
        rows.push(row_from(line).map_err(|()| REFUSED)?);
    }
    Ok(rows)
}

/// A whole ledger file, as the list of its row objects.
pub fn parse(data: &[u8]) -> Reply {
    Ok(Value::Arr(
        parse_rows(data)?.iter().map(row_value).collect(),
    ))
}

// ---------------------------------------------------------------------------------------------
// row_line

/// `request` holds the eight arguments of `_row_line`. The reply is the line, as text.
pub fn row_line(request: &BTreeMap<String, Value>) -> Reply {
    let names = [
        "kind",
        "micro",
        "day",
        "session",
        "turn",
        "model",
        "source_region",
        "region_reason",
    ];
    if request.len() != names.len() || names.iter().any(|n| !request.contains_key(*n)) {
        return Err("bad_input");
    }
    let Some(Value::Int(micro)) = request.get("micro") else {
        return Err("bad_input");
    };
    let cost = format_micro(micro)?;
    let mut map = BTreeMap::new();
    map.insert("cost_usd".to_string(), cost);
    for (field, name) in [
        ("kind", "kind"),
        ("date", "day"),
        ("session", "session"),
        ("turn", "turn"),
        ("model", "model"),
        ("source_region", "source_region"),
        ("region_reason", "region_reason"),
    ] {
        map.insert(field.to_string(), request[name].clone());
    }
    Ok(Value::Str(format!("{}\n", json::encode(&Value::Obj(map)))))
}

// ---------------------------------------------------------------------------------------------
// base64 (standard alphabet, padded, strict) for the bytes of a ledger file

/// Decodes strict padded base64. None for any other text.
pub fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if bytes.len() % 4 != 0 {
        return None;
    }
    let value = |b: u8| -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a') as u32 + 26),
            b'0'..=b'9' => Some((b - b'0') as u32 + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    let chunks = bytes.len() / 4;
    for (i, chunk) in bytes.chunks(4).enumerate() {
        let last = i + 1 == chunks;
        let pad = chunk.iter().rev().take_while(|&&b| b == b'=').count();
        if pad > 2 || (pad > 0 && !last) {
            return None;
        }
        let mut acc = 0u32;
        for &b in &chunk[..4 - pad] {
            acc = (acc << 6) | value(b)?;
        }
        acc <<= 6 * pad as u32;
        let triple = [(acc >> 16) as u8, (acc >> 8) as u8, acc as u8];
        out.extend_from_slice(&triple[..3 - pad]);
    }
    Some(out)
}

/// Standard padded base64.
pub fn base64_encode(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let acc = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        out.push(DIGITS[(acc >> 18) as usize & 63] as char);
        out.push(DIGITS[(acc >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            DIGITS[(acc >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            DIGITS[acc as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn int(r: Reply) -> String {
        match r {
            Ok(Value::Int(t)) => t,
            other => panic!("not an int: {other:?}"),
        }
    }

    #[test]
    fn to_micro_rounds_up_on_the_exact_decimal() {
        assert_eq!(int(to_micro("4e-07")), "1");
        assert_eq!(int(to_micro("0.018832")), "18832");
        assert_eq!(int(to_micro("7")), "7000000");
        assert_eq!(int(to_micro("1e-07")), "1");
        assert_eq!(int(to_micro("1.5e+16")), "15000000000000000000000");
        assert_eq!(int(to_micro("-0.0")), "0");
        assert_eq!(int(to_micro("-4e-07")), "0");
        assert_eq!(int(to_micro("-1.5e-06")), "-1");
        assert_eq!(int(to_micro("2.5e-06")), "3");
        assert_eq!(int(to_micro("5e-324")), "1");
        assert_eq!(to_micro("inf"), Err(REFUSED));
        assert_eq!(to_micro("-inf"), Err(REFUSED));
        assert_eq!(to_micro("nan"), Err(REFUSED));
        assert_eq!(to_micro("abc"), Err(REFUSED));
    }

    #[test]
    fn format_writes_six_places_and_refuses_thirteen_whole_digits() {
        assert_eq!(format_micro("19000"), Ok(Value::Str("0.019000".into())));
        assert_eq!(format_micro("0"), Ok(Value::Str("0.000000".into())));
        assert_eq!(format_micro("-1"), Ok(Value::Str("-0.000001".into())));
        let top = "999999999999999999";
        assert_eq!(
            format_micro(top),
            Ok(Value::Str("999999999999.999999".into()))
        );
        assert_eq!(format_micro("1000000000000000000"), Err(REFUSED));
    }

    #[test]
    fn money_strings_and_floats() {
        let s = |t: &str| parse_money(&Value::Str(t.into()));
        let f = |t: &str| parse_money(&Value::Float(t.into()));
        assert_eq!(int(s("0.019")), "19000");
        assert_eq!(int(s("-0.5")), "-500000");
        assert_eq!(int(s("999999999999.999999")), "999999999999999999");
        assert_eq!(s("1000000000000"), Err(REFUSED));
        assert_eq!(s("1."), Err(REFUSED));
        assert_eq!(s("0.1234567"), Err(REFUSED));
        assert_eq!(int(f("0.0000005")), "0");
        assert_eq!(int(f("2.5e-06")), "2");
        assert_eq!(int(f("1.5e-06")), "2");
        assert_eq!(f("1e12"), Err(REFUSED));
        assert_eq!(f("1e308"), Err(REFUSED));
        assert_eq!(f("1e400"), Err(REFUSED));
        assert_eq!(parse_money(&Value::Bool(true)), Err(REFUSED));
    }

    #[test]
    fn rows_and_ledgers() {
        let row = r#"{"kind": "reserve", "cost_usd": "0.010000", "date": "2026-12-10", "session": "s", "turn": 1, "model": "m", "source_region": "r", "region_reason": "x"}"#;
        assert!(parse_row(row).is_ok());
        assert_eq!(
            parse_row(&row.replace("\"turn\": 1", "\"turn\": true")),
            Err(REFUSED)
        );
        let header = "{\"ledger_header\": \"cerberus-ai-spend\", \"schema\": 3}";
        let file = format!("{header}\n{row}\n");
        assert!(matches!(parse(file.as_bytes()), Ok(Value::Arr(r)) if r.len() == 1));
        assert_eq!(parse(format!("{header}\n{row}").as_bytes()), Err(REFUSED));
        assert_eq!(parse(b""), Err(REFUSED));
        // F1: a float schema equal to 3 is not the header (ADR 0049 finding F1).
        for schema in ["3.0", "3e0", "30e-1", "0.3e1", "3.00000000000000000001"] {
            let float_header =
                format!("{{\"ledger_header\": \"cerberus-ai-spend\", \"schema\": {schema}}}");
            assert_eq!(
                parse(format!("{float_header}\n{row}\n").as_bytes()),
                Err(REFUSED)
            );
        }
    }

    #[test]
    fn base64_is_strict() {
        assert_eq!(base64_decode("aGk="), Some(b"hi".to_vec()));
        assert_eq!(base64_decode("aGk"), None);
        assert_eq!(base64_decode("a=Gk"), None);
        assert_eq!(base64_decode(""), Some(Vec::new()));
    }
}

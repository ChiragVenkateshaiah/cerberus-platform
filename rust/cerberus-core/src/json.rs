//! A strict JSON subset, written by hand (ADR 0049 D3, D6). Std only.
//!
//! Accepted: objects, arrays, strings, integers, true, false and null.
//!
//! Choices (the Python harness models each one, so no difference is accepted):
//! - Integers keep their exact decimal text, with no size limit. The one change is that "-0"
//!   becomes "0", as Python's int does. Python int() has a 4300 digit limit; the harness lifts it.
//! - Numbers with a fraction or an exponent are refused. They are not in the subset.
//! - Duplicate object keys are refused.
//! - NaN, Infinity and -Infinity are refused. Leading zeros are refused.
//! - Control characters (below 0x20) inside strings are refused.
//! - A lone surrogate in a \u escape is refused, whether high or low. A high surrogate followed
//!   by a low surrogate is joined into one astral character.
//! - Nesting deeper than 64 containers is refused. The top-level container is level 1.
//! - An input longer than 1 MiB (1048576 bytes) is refused.
//! - The error is one fixed value. It never repeats the input.
//!
//! The writer outputs ASCII only, with keys sorted and the separators of Python's
//! json.dumps defaults (", " and ": "). Each code point outside 0x20 to 0x7e is escaped,
//! and astral code points become a surrogate pair. Hex digits are lower case, as in Python.

use std::collections::BTreeMap;

/// The longest accepted input, in bytes (1 MiB).
pub const MAX_LINE_BYTES: usize = 1024 * 1024;

/// The deepest accepted nesting of arrays and objects.
pub const MAX_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    Null,
    Bool(bool),
    /// The exact decimal text of an integer, for example "-12" or "123456789012345678901234567890".
    Int(String),
    /// The exact text of a number with a fraction or an exponent, for example "1e-07". Only
    /// `parse_with_floats` makes it. The caller decides what the number means.
    Float(String),
    /// Text that is already valid JSON. Only the writer reads it; the parser never makes it.
    Raw(String),
    Str(String),
    Arr(Vec<Value>),
    Obj(BTreeMap<String, Value>),
}

/// The one fixed parse error. It carries no detail, so it never repeats the input.
#[derive(Debug, PartialEq, Eq)]
pub struct ParseError;

/// Parses one JSON document from the subset above. The tests use it; the binary uses
/// `parse_with_floats`, which refuses a float where an op does not allow one.
#[cfg(test)]
pub fn parse(text: &str) -> Result<Value, ParseError> {
    parse_inner(text, false)
}

/// Like `parse`, but a number with a fraction or an exponent is kept as `Value::Float` (its exact
/// text) and not refused. The slice 20.11d money ops need the text of a float.
pub fn parse_with_floats(text: &str) -> Result<Value, ParseError> {
    parse_inner(text, true)
}

fn parse_inner(text: &str, floats: bool) -> Result<Value, ParseError> {
    if text.len() > MAX_LINE_BYTES {
        return Err(ParseError);
    }
    let mut p = Parser {
        text,
        pos: 0,
        floats,
    };
    p.skip_ws();
    let value = p.value(0)?;
    p.skip_ws();
    if p.pos != text.len() {
        return Err(ParseError);
    }
    Ok(value)
}

/// Writes a value as one line of ASCII text, like Python json.dumps(sort_keys=True).
pub fn encode(value: &Value) -> String {
    let mut out = String::new();
    write_value(value, &mut out);
    out
}

struct Parser<'a> {
    text: &'a str,
    pos: usize,
    floats: bool,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.pos).copied()
    }

    fn next_byte(&mut self) -> Option<u8> {
        let b = self.peek()?;
        self.pos += 1;
        Some(b)
    }

    fn next_char(&mut self) -> Option<char> {
        let c = self.text[self.pos..].chars().next()?;
        self.pos += c.len_utf8();
        Some(c)
    }

    fn eat(&mut self, want: u8) -> Result<(), ParseError> {
        if self.next_byte() == Some(want) {
            Ok(())
        } else {
            Err(ParseError)
        }
    }

    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, ParseError> {
        match self.peek().ok_or(ParseError)? {
            b'{' => self.object(depth + 1),
            b'[' => self.array(depth + 1),
            b'"' => Ok(Value::Str(self.string()?)),
            b't' => self.literal("true", Value::Bool(true)),
            b'f' => self.literal("false", Value::Bool(false)),
            b'n' => self.literal("null", Value::Null),
            b'-' | b'0'..=b'9' => self.integer(),
            _ => Err(ParseError),
        }
    }

    fn literal(&mut self, word: &str, value: Value) -> Result<Value, ParseError> {
        if self.text[self.pos..].starts_with(word) {
            self.pos += word.len();
            Ok(value)
        } else {
            Err(ParseError)
        }
    }

    fn integer(&mut self) -> Result<Value, ParseError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.next_byte().ok_or(ParseError)? {
            b'0' => {
                // A digit after a leading zero is a leading zero: refused.
                if matches!(self.peek(), Some(b'0'..=b'9')) {
                    return Err(ParseError);
                }
            }
            b'1'..=b'9' => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(ParseError),
        }
        // A fraction or an exponent is outside the subset, unless floats are allowed.
        if matches!(self.peek(), Some(b'.' | b'e' | b'E')) {
            if !self.floats {
                return Err(ParseError);
            }
            if self.peek() == Some(b'.') {
                self.pos += 1;
                self.digits()?;
            }
            if matches!(self.peek(), Some(b'e' | b'E')) {
                self.pos += 1;
                if matches!(self.peek(), Some(b'+' | b'-')) {
                    self.pos += 1;
                }
                self.digits()?;
            }
            return Ok(Value::Float(self.text[start..self.pos].to_string()));
        }
        let digits = &self.text[start..self.pos];
        Ok(Value::Int(if digits == "-0" {
            "0".to_string()
        } else {
            digits.to_string()
        }))
    }

    /// One or more ASCII digits.
    fn digits(&mut self) -> Result<(), ParseError> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        if self.pos == start {
            Err(ParseError)
        } else {
            Ok(())
        }
    }

    fn hex4(&mut self) -> Result<u32, ParseError> {
        let mut code = 0u32;
        for _ in 0..4 {
            let digit = self
                .next_char()
                .and_then(|c| c.to_digit(16))
                .ok_or(ParseError)?;
            code = code * 16 + digit;
        }
        Ok(code)
    }

    fn escape(&mut self) -> Result<char, ParseError> {
        match self.next_char().ok_or(ParseError)? {
            '"' => Ok('"'),
            '\\' => Ok('\\'),
            '/' => Ok('/'),
            'b' => Ok('\u{8}'),
            'f' => Ok('\u{c}'),
            'n' => Ok('\n'),
            'r' => Ok('\r'),
            't' => Ok('\t'),
            'u' => {
                let high = self.hex4()?;
                if (0xDC00..=0xDFFF).contains(&high) {
                    return Err(ParseError);
                }
                if !(0xD800..=0xDBFF).contains(&high) {
                    return char::from_u32(high).ok_or(ParseError);
                }
                self.eat(b'\\')?;
                self.eat(b'u')?;
                let low = self.hex4()?;
                if !(0xDC00..=0xDFFF).contains(&low) {
                    return Err(ParseError);
                }
                let code = 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
                char::from_u32(code).ok_or(ParseError)
            }
            _ => Err(ParseError),
        }
    }

    fn string(&mut self) -> Result<String, ParseError> {
        self.eat(b'"')?;
        let mut out = String::new();
        loop {
            match self.next_char().ok_or(ParseError)? {
                '"' => return Ok(out),
                '\\' => out.push(self.escape()?),
                c if (c as u32) < 0x20 => return Err(ParseError),
                c => out.push(c),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, ParseError> {
        if depth > MAX_DEPTH {
            return Err(ParseError);
        }
        self.eat(b'[')?;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(Value::Arr(items));
        }
        loop {
            self.skip_ws();
            items.push(self.value(depth)?);
            self.skip_ws();
            match self.next_byte() {
                Some(b',') => {}
                Some(b']') => return Ok(Value::Arr(items)),
                _ => return Err(ParseError),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, ParseError> {
        if depth > MAX_DEPTH {
            return Err(ParseError);
        }
        self.eat(b'{')?;
        let mut map = BTreeMap::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(Value::Obj(map));
        }
        loop {
            self.skip_ws();
            let key = self.string()?;
            self.skip_ws();
            self.eat(b':')?;
            self.skip_ws();
            let value = self.value(depth)?;
            if map.insert(key, value).is_some() {
                return Err(ParseError);
            }
            self.skip_ws();
            match self.next_byte() {
                Some(b',') => {}
                Some(b'}') => return Ok(Value::Obj(map)),
                _ => return Err(ParseError),
            }
        }
    }
}

fn write_value(value: &Value, out: &mut String) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Int(text) | Value::Float(text) | Value::Raw(text) => out.push_str(text),
        Value::Str(text) => write_str(text, out),
        Value::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                write_value(item, out);
            }
            out.push(']');
        }
        Value::Obj(map) => {
            out.push('{');
            for (i, (key, item)) in map.iter().enumerate() {
                if i > 0 {
                    out.push_str(", ");
                }
                write_str(key, out);
                out.push_str(": ");
                write_value(item, out);
            }
            out.push('}');
        }
    }
}

fn write_str(text: &str, out: &mut String) {
    let cps: Vec<u32> = text.chars().map(|c| c as u32).collect();
    quote_cps(&cps, out);
}

/// Writes code points as a JSON string, like Python json.dumps with ensure_ascii. A code point
/// may be a lone surrogate (Python str can hold one): it is written as its own \uXXXX escape.
pub fn quote_cps(cps: &[u32], out: &mut String) {
    out.push('"');
    for &cp in cps {
        match cp {
            0x22 => out.push_str("\\\""),
            0x5c => out.push_str("\\\\"),
            0x08 => out.push_str("\\b"),
            0x0c => out.push_str("\\f"),
            0x0a => out.push_str("\\n"),
            0x0d => out.push_str("\\r"),
            0x09 => out.push_str("\\t"),
            0x20..=0x7e => out.push(cp as u8 as char),
            0x10000.. => {
                let c = cp - 0x10000;
                let (high, low) = (0xd800 + (c >> 10), 0xdc00 + (c & 0x3ff));
                out.push_str(&format!("\\u{high:04x}\\u{low:04x}"));
            }
            _ => out.push_str(&format!("\\u{cp:04x}")),
        }
    }
    out.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(text: &str) -> Value {
        parse(text).unwrap_or_else(|_| panic!("expected accept: {text}"))
    }

    fn refused(text: &str) {
        assert_eq!(parse(text), Err(ParseError), "expected refusal: {text}");
    }

    #[test]
    fn accepts_the_subset() {
        assert_eq!(ok("null"), Value::Null);
        assert_eq!(ok(" true "), Value::Bool(true));
        assert_eq!(ok("false"), Value::Bool(false));
        assert_eq!(ok("0"), Value::Int("0".into()));
        assert_eq!(ok("-12"), Value::Int("-12".into()));
        assert_eq!(ok("[]"), Value::Arr(vec![]));
        assert_eq!(ok("{}"), Value::Obj(BTreeMap::new()));
        assert_eq!(ok("\"a\\n\\u0041\\/\""), Value::Str("a\nA/".into()));
    }

    #[test]
    fn keeps_big_integers_exact() {
        let big = "123456789012345678901234567890";
        assert_eq!(ok(big), Value::Int(big.into()));
        assert_eq!(ok("-0"), Value::Int("0".into()));
    }

    #[test]
    fn joins_surrogate_pairs() {
        assert_eq!(ok("\"\\ud83d\\ude00\""), Value::Str("\u{1F600}".into()));
    }

    #[test]
    fn refuses_each_rule() {
        refused("{\"a\":1,\"a\":2}");
        refused("NaN");
        refused("Infinity");
        refused("-Infinity");
        refused("01");
        refused("-01");
        refused("1.5");
        refused("1e3");
        refused("\"a\u{1}b\"");
        refused("\"\\ud800\"");
        refused("\"\\udc00\"");
        refused("\"\\ud800\\u0041\"");
        refused("\"\\ud800\\ud800\"");
        refused("[1,]");
        refused("{\"a\":1,}");
        refused("[1] x");
        refused("");
        refused("\u{feff}[]");
        refused("\"\\x\"");
    }

    #[test]
    fn depth_limit_is_sixty_four() {
        let ok_text = format!("{}{}", "[".repeat(64), "]".repeat(64));
        assert!(parse(&ok_text).is_ok());
        let deep = format!("{}{}", "[".repeat(65), "]".repeat(65));
        refused(&deep);
        let deep_obj = format!("{}1{}", "{\"a\":".repeat(65), "}".repeat(65));
        refused(&deep_obj);
    }

    #[test]
    fn line_limit_is_one_mib() {
        let inside = format!("\"{}\"", "a".repeat(MAX_LINE_BYTES - 2));
        assert!(parse(&inside).is_ok());
        let over = format!("\"{}\"", "a".repeat(MAX_LINE_BYTES - 1));
        refused(&over);
    }

    #[test]
    fn round_trip_keeps_the_value() {
        for text in [
            "{\"b\":[1,true,null],\"a\":\"x\\u00e9\"}",
            "[\"\\u007f\", \"\u{1F600}\", \"\\u0000\"]",
            "-0",
        ] {
            let value = ok(text);
            assert_eq!(ok(&encode(&value)), value, "round trip of {text}");
        }
    }

    #[test]
    fn encodes_ascii_with_python_escapes() {
        let value = Value::Str("\u{e9}\u{7f}\n\"\\\u{1}\u{1F600}".into());
        assert_eq!(
            encode(&value),
            "\"\\u00e9\\u007f\\n\\\"\\\\\\u0001\\ud83d\\ude00\""
        );
    }

    #[test]
    fn encodes_sorted_keys_with_python_separators() {
        let value = ok("{\"b\":1,\"a\":[2,3],\"\u{e9}\":{}}");
        assert_eq!(encode(&value), "{\"a\": [2, 3], \"b\": 1, \"\\u00e9\": {}}");
    }
}

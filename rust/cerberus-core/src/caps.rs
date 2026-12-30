//! The caps check of `ledger._check_caps` (ADR 0049 amendment 1, stage 2). Integer micro-dollar
//! arithmetic on i128: a stored row holds less than 10^18 micro-dollars and a ledger is under
//! 1 MiB, so sums stay far below the limit. A value that does not fit refuses as bad_input.
//!
//! Order of the checks: session, turn, day, month (a month that is not in the table has no room,
//! and has the same refusal code as a month over its cap).

use std::collections::BTreeMap;

use crate::json::Value;
use crate::ledger::{self, Row};

pub struct Caps {
    pub session: i128,
    pub turn: i128,
    pub day: i128,
    pub month: BTreeMap<String, i128>,
}

/// The totals after the reserve: session, turn, day and month, each with `micro` added.
pub struct Totals {
    pub session: i128,
    pub turn: i128,
    pub day: i128,
    pub month: i128,
}

/// A decimal integer text as i128; None when it does not fit.
pub fn int(text: &str) -> Option<i128> {
    text.parse::<i128>().ok()
}

/// An int text without a sign on zero: "-0" is "0". Equal ints then have equal texts.
pub fn canonical(text: &str) -> &str {
    if text == "-0" { "0" } else { text }
}

pub fn caps_check(
    rows: &[Row],
    session: &str,
    turn: &str,
    micro: i128,
    day: &str,
    month: &str,
    caps: &Caps,
) -> Result<Totals, &'static str> {
    let session_cps: Vec<u32> = session.chars().map(|c| c as u32).collect();
    let turn = canonical(turn);
    let add = |a: i128, b: i128| a.checked_add(b).ok_or("bad_input");
    let mut by_session = 0i128;
    let mut by_turn = 0i128;
    let mut by_day = 0i128;
    let mut by_month = 0i128;
    for row in rows {
        let value = int(&row.micro).ok_or("bad_input")?;
        if row.session == session_cps {
            by_session = add(by_session, value)?;
            if canonical(&row.turn) == turn {
                by_turn = add(by_turn, value)?;
            }
        }
        if row.date == day {
            by_day = add(by_day, value)?;
        }
        if row.date.get(..7) == Some(month) {
            by_month = add(by_month, value)?;
        }
    }
    let totals = Totals {
        session: add(by_session, micro)?,
        turn: add(by_turn, micro)?,
        day: add(by_day, micro)?,
        month: add(by_month, micro)?,
    };
    if totals.session > caps.session {
        return Err("cap_session");
    }
    if totals.turn > caps.turn {
        return Err("cap_turn");
    }
    if totals.day > caps.day {
        return Err("cap_day");
    }
    match caps.month.get(month) {
        Some(cap) if totals.month <= *cap => Ok(totals),
        _ => Err("cap_month"),
    }
}

/// The op: a ledger (bytes), a reserve request and a caps set. A ledger that does not parse is
/// refused as ledger_error, as `reserve` does before the caps check.
pub fn run(request: &BTreeMap<String, Value>) -> ledger::Reply {
    const NAMES: [&str; 7] = ["ledger", "session", "turn", "micro", "day", "month", "caps"];
    if request.len() != NAMES.len() || NAMES.iter().any(|n| !request.contains_key(*n)) {
        return Err("bad_input");
    }
    let (
        Some(Value::Str(data)),
        Some(Value::Str(session)),
        Some(Value::Int(turn)),
        Some(Value::Int(micro)),
        Some(Value::Str(day)),
        Some(Value::Str(month)),
        Some(Value::Obj(caps)),
    ) = (
        request.get("ledger"),
        request.get("session"),
        request.get("turn"),
        request.get("micro"),
        request.get("day"),
        request.get("month"),
        request.get("caps"),
    )
    else {
        return Err("bad_input");
    };
    let caps = read_caps(caps).ok_or("bad_input")?;
    let micro = int(micro).ok_or("bad_input")?;
    let bytes = ledger::base64_decode(data).ok_or("bad_input")?;
    let rows = ledger::parse_rows(&bytes)?;
    let totals = caps_check(&rows, session, turn, micro, day, month, &caps)?;
    let mut map = BTreeMap::new();
    for (name, value) in [
        ("session", totals.session),
        ("turn", totals.turn),
        ("day", totals.day),
        ("month", totals.month),
    ] {
        map.insert(name.to_string(), Value::Int(value.to_string()));
    }
    Ok(Value::Obj(map))
}

fn read_caps(map: &BTreeMap<String, Value>) -> Option<Caps> {
    if map.len() != 4 {
        return None;
    }
    let get = |name: &str| match map.get(name)? {
        Value::Int(text) => int(text),
        _ => None,
    };
    let Value::Obj(months) = map.get("month")? else {
        return None;
    };
    let mut month = BTreeMap::new();
    for (key, value) in months {
        let Value::Int(text) = value else {
            return None;
        };
        month.insert(key.clone(), int(text)?);
    }
    Some(Caps {
        session: get("session")?,
        turn: get("turn")?,
        day: get("day")?,
        month,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn caps() -> Caps {
        let mut month = BTreeMap::new();
        month.insert("2026-12".to_string(), 1_000_000);
        Caps {
            session: 100_000,
            turn: 60_000,
            day: 300_000,
            month,
        }
    }

    fn row(micro: &str, date: &str, session: &str, turn: &str) -> Row {
        Row {
            kind: "reserve".into(),
            micro: micro.into(),
            date: date.into(),
            session: session.chars().map(|c| c as u32).collect(),
            turn: turn.into(),
        }
    }

    #[test]
    fn the_boundary_is_inclusive_and_one_over_refuses() {
        let rows = [row("40000", "2026-12-30", "s", "1")];
        let at = caps_check(&rows, "s", "2", 60_000, "2026-12-30", "2026-12", &caps());
        assert_eq!(at.unwrap().session, 100_000);
        let over = caps_check(&rows, "s", "2", 60_001, "2026-12-30", "2026-12", &caps());
        assert_eq!(over.err(), Some("cap_session"));
    }

    #[test]
    fn the_order_is_session_turn_day_month() {
        let c = caps();
        let rows: [Row; 0] = [];
        assert_eq!(
            caps_check(&rows, "s", "1", 100_001, "2026-12-30", "2026-12", &c).err(),
            Some("cap_session")
        );
        let wide = Caps {
            session: i128::MAX,
            ..caps()
        };
        assert_eq!(
            caps_check(&rows, "s", "1", 60_001, "2026-12-30", "2026-12", &wide).err(),
            Some("cap_turn")
        );
    }

    #[test]
    fn a_month_not_in_the_table_has_no_room_even_for_zero() {
        let rows: [Row; 0] = [];
        assert_eq!(
            caps_check(&rows, "s", "1", 0, "2027-01-01", "2027-01", &caps()).err(),
            Some("cap_month")
        );
    }

    #[test]
    fn a_negative_settle_lowers_the_totals() {
        let rows = [
            row("60000", "2026-12-30", "s", "1"),
            row("-20000", "2026-12-30", "s", "1"),
        ];
        let t = caps_check(&rows, "s", "1", 20_000, "2026-12-30", "2026-12", &caps()).unwrap();
        assert_eq!(
            (t.session, t.turn, t.day, t.month),
            (60_000, 60_000, 60_000, 60_000)
        );
    }

    #[test]
    fn minus_zero_turn_equals_zero() {
        let rows = [row("60000", "2026-12-30", "s", "0")];
        let r = caps_check(&rows, "s", "-0", 1, "2026-12-30", "2026-12", &caps());
        assert_eq!(r.err(), Some("cap_turn"));
    }
}

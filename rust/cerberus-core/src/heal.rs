//! The torn-tail heal of `ledger._heal_torn_tail` (ADR 0049 amendment 1, stage 2), as a pure
//! function: the ledger bytes and the seal bytes in, the bytes that remain out. The truncate and
//! the fsync of the real function are file work; the harness checks the file size equals the
//! length of the reply.
//!
//! A torn last line is the bytes after the last newline. They are cut only when the complete
//! lines before them are exactly the sealed rows (the count and the tail hash match the seal).
//! Any other file comes back unchanged. An unreadable seal refuses with ledger_error, but only
//! when the data has a torn tail (a file that is empty or ends with a newline never reads the seal).

use crate::seal::{self, REFUSED};

pub fn heal(data: &[u8], seal_file: Option<&[u8]>) -> Result<Vec<u8>, &'static str> {
    if data.is_empty() || data.ends_with(b"\n") {
        return Ok(data.to_vec());
    }
    let cut = data.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
    let sealed = match seal_file {
        Some(bytes) => Some(seal::read_seal(bytes).map_err(|()| REFUSED)?),
        None => None,
    };
    let Some(sealed) = sealed else {
        return Ok(data.to_vec());
    };
    if cut == 0 {
        return Ok(data.to_vec());
    }
    let Some(lines) = seal::ledger_lines(&data[..cut]) else {
        return Ok(data.to_vec());
    };
    let count = lines.len() - 1;
    match sealed.rows {
        Some(rows) if rows == count && seal::line_hash(lines[rows]) == sealed.tail => {
            Ok(data[..cut].to_vec())
        }
        _ => Ok(data.to_vec()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seal_of(rows: usize, last: &str) -> Vec<u8> {
        seal::seal_text(rows, &seal::line_hash(last), "2026-12-01").into_bytes()
    }

    #[test]
    fn a_torn_tail_after_the_sealed_rows_is_cut() {
        let seal = seal_of(1, "r1");
        assert_eq!(
            heal(b"H\nr1\n{\"kind\": \"res", Some(&seal)),
            Ok(b"H\nr1\n".to_vec())
        );
    }

    #[test]
    fn no_seal_or_another_count_or_another_hash_keeps_the_bytes() {
        let torn = b"H\nr1\nr2\n{\"ki".to_vec();
        assert_eq!(heal(&torn, None), Ok(torn.clone()));
        assert_eq!(heal(&torn, Some(&seal_of(1, "r1"))), Ok(torn.clone()));
        assert_eq!(heal(&torn, Some(&seal_of(2, "other"))), Ok(torn.clone()));
    }

    #[test]
    fn a_bad_seal_refuses_only_when_the_tail_is_torn() {
        assert_eq!(heal(b"H\nr1", Some(b"bad")), Err(REFUSED));
        assert_eq!(heal(b"x", Some(b"bad")), Err(REFUSED));
        assert_eq!(heal(b"H\nr1\n", Some(b"bad")), Ok(b"H\nr1\n".to_vec()));
        assert_eq!(heal(b"", Some(b"bad")), Ok(Vec::new()));
    }

    #[test]
    fn bytes_that_are_not_utf8_before_the_cut_stay() {
        let seal = seal_of(0, "H");
        let data = b"H\n\xff\nzzz".to_vec();
        assert_eq!(heal(&data, Some(&seal)), Ok(data.clone()));
    }
}

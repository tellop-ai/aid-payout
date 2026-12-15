//! Reads fingerprints that arrive as text.
//!
//! A page can hand a call text, never raw bytes or a list. So the list's
//! fingerprint and a line's proof arrive as text: two characters (0 to 9, a to
//! f) for each byte, 64 characters for each fingerprint of 32 bytes. This file
//! turns that text back into fingerprints, and answers nothing for any text
//! that is not exactly that.

use soroban_sdk::{BytesN, Env, String, Vec};

/// One fingerprint is 32 bytes.
const FINGERPRINT_BYTES: usize = 32;
/// One fingerprint as text is 64 characters.
const FINGERPRINT_CHARACTERS: usize = 2 * FINGERPRINT_BYTES;
/// The most steps a proof may have. Sixteen steps cover a list of 65,536 lines.
pub const MOST_PROOF_STEPS: u32 = 16;
/// The longest text read: a proof with the most steps.
const MOST_CHARACTERS: usize = MOST_PROOF_STEPS as usize * FINGERPRINT_CHARACTERS;

/// The list's fingerprint from its text: exactly 64 characters, or nothing.
pub fn read_fingerprint(e: &Env, text: &String) -> Option<BytesN<32>> {
    if text.len() as usize != FINGERPRINT_CHARACTERS {
        return None;
    }
    read_steps(e, text)?.get(0)
}

/// A proof's steps from its text: 64 characters for each step, from no step up
/// to `MOST_PROOF_STEPS`, or nothing.
pub fn read_proof(e: &Env, text: &String) -> Option<Vec<BytesN<32>>> {
    read_steps(e, text)
}

/// Every fingerprint in `text`, in order, or nothing when the text is too
/// long, is not whole fingerprints, or holds any other character.
fn read_steps(e: &Env, text: &String) -> Option<Vec<BytesN<32>>> {
    let length = text.len() as usize;
    if length > MOST_CHARACTERS || length % FINGERPRINT_CHARACTERS != 0 {
        return None;
    }
    let mut characters = [0u8; MOST_CHARACTERS];
    text.copy_into_slice(&mut characters[..length]);
    let mut steps = Vec::new(e);
    for written in characters[..length].chunks(FINGERPRINT_CHARACTERS) {
        let mut fingerprint = [0u8; FINGERPRINT_BYTES];
        for (at, pair) in written.chunks(2).enumerate() {
            fingerprint[at] = digit(pair[0])? * 16 + digit(pair[1])?;
        }
        steps.push_back(BytesN::from_array(e, &fingerprint));
    }
    Some(steps)
}

/// The value of one character, 0 to 9 or a to f (small letters only).
fn digit(character: u8) -> Option<u8> {
    match character {
        b'0'..=b'9' => Some(character - b'0'),
        b'a'..=b'f' => Some(character - b'a' + 10),
        _ => None,
    }
}

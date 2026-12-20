//! Locked family files.
//!
//! ```text
//! "VAMSAMX" 0x01 | header length (u32 LE) | header JSON | chunk | chunk | …
//! chunk = nonce (24 bytes) | ciphertext of up to CHUNK bytes + 16-byte tag
//! ```
//!
//! The key comes from the family password with Argon2id (salt and cost in the header).
//! Each chunk is sealed with XChaCha20-Poly1305; its associated data binds the header, the chunk's
//! place in the file and whether it is the last one, so chunks can't be swapped, dropped or cut off.
//! The header holds only the key id (which password), salt and cost: no names, nothing about the family.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, AeadCore, KeyInit, OsRng, Payload};
use chacha20poly1305::aead::rand_core::RngCore;
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::Path;

pub const MAGIC: &[u8; 8] = b"VAMSAMX\x01";
const CHUNK: usize = 1 << 20;
const TAG: usize = 16;
const NONCE: usize = 24;
/// Argon2id cost: 64 MiB, 3 passes. About half a second on an ordinary laptop.
const MEM_KIB: u32 = 64 * 1024;
const PASSES: u32 = 3;

pub const WRONG_PASSWORD: &str = "WRONG_PASSWORD";

type Res<T> = Result<T, String>;
fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Header {
    pub v: u32,
    /// Which family password: a random id, the same for every file locked with it.
    pub kid: String,
    salt: String,
    m: u32,
    t: u32,
    p: u32,
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn unhex(s: &str) -> Res<Vec<u8>> {
    if s.len() % 2 != 0 {
        return Err("bad header".into());
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(e)).collect()
}

fn derive(password: &str, salt: &[u8], m: u32, t: u32, p: u32) -> Res<[u8; 32]> {
    // a file can't ask for an absurd amount of memory or time
    if m > 1024 * 1024 || t > 20 || p > 16 {
        return Err("This family file asks for more than this computer can give.".into());
    }
    let params = Params::new(m, t, p, Some(32)).map_err(e)?;
    let mut key = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(e)?;
    Ok(key)
}

fn new_salt() -> [u8; 16] {
    let mut s = [0u8; 16];
    OsRng.fill_bytes(&mut s);
    s
}

fn aad(header: &[u8], index: u64, last: bool) -> Vec<u8> {
    let mut a = Vec::with_capacity(header.len() + 9);
    a.extend_from_slice(header);
    a.extend_from_slice(&index.to_le_bytes());
    a.push(last as u8);
    a
}

/// Is this file locked? Returns its header if so.
pub fn header_of(path: &Path) -> Res<Option<Header>> {
    let mut f = File::open(path).map_err(|_| "That file can’t be opened.".to_string())?;
    let mut magic = [0u8; 8];
    if f.read(&mut magic).map_err(e)? < 8 || &magic[..7] != &MAGIC[..7] {
        return Ok(None);
    }
    if magic[7] != MAGIC[7] {
        return Err("This family file was locked by a newer Vamsam. Update Vamsam to open it.".into());
    }
    let (h, _) = read_header(&mut f)?;
    Ok(Some(h))
}

fn read_header(f: &mut impl Read) -> Res<(Header, Vec<u8>)> {
    let mut len = [0u8; 4];
    f.read_exact(&mut len).map_err(|_| "That family file is damaged.".to_string())?;
    let len = u32::from_le_bytes(len) as usize;
    if len > 64 * 1024 {
        return Err("That family file is damaged.".into());
    }
    let mut raw = vec![0u8; len];
    f.read_exact(&mut raw).map_err(|_| "That family file is damaged.".to_string())?;
    let h: Header = serde_json::from_slice(&raw).map_err(|_| "That family file is damaged.".to_string())?;
    Ok((h, raw))
}

/// Locks `src` into `dest` with the family password `kid`/`password`.
pub fn encrypt_file(src: &Path, dest: &Path, kid: &str, password: &str) -> Res<()> {
    let salt = new_salt();
    let header = Header { v: 1, kid: kid.into(), salt: hex(&salt), m: MEM_KIB, t: PASSES, p: 1 };
    let raw = serde_json::to_vec(&header).map_err(e)?;
    let key = derive(password, &salt, header.m, header.t, header.p)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let mut input = BufReader::new(File::open(src).map_err(e)?);
    let tmp = dest.with_extension("vamsam-part");
    let result = (|| -> Res<()> {
        let mut out = BufWriter::new(File::create(&tmp).map_err(e)?);
        out.write_all(MAGIC).map_err(e)?;
        out.write_all(&(raw.len() as u32).to_le_bytes()).map_err(e)?;
        out.write_all(&raw).map_err(e)?;
        let mut buf = vec![0u8; CHUNK];
        let mut next = vec![0u8; CHUNK];
        let mut n = read_full(&mut input, &mut buf)?;
        let mut index = 0u64;
        loop {
            // read one chunk ahead to know whether this one is the last
            let m = if n == CHUNK { read_full(&mut input, &mut next)? } else { 0 };
            let last = m == 0;
            let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
            let ct = cipher
                .encrypt(&nonce, Payload { msg: &buf[..n], aad: &aad(&raw, index, last) })
                .map_err(|_| "Couldn’t lock the file.".to_string())?;
            out.write_all(&nonce).map_err(e)?;
            out.write_all(&ct).map_err(e)?;
            if last {
                break;
            }
            std::mem::swap(&mut buf, &mut next);
            n = m;
            index += 1;
        }
        out.flush().map_err(e)?;
        Ok(())
    })();
    if let Err(err) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(err);
    }
    if dest.exists() {
        std::fs::remove_file(dest).map_err(e)?;
    }
    std::fs::rename(&tmp, dest).map_err(e)
}

fn read_full(r: &mut impl Read, buf: &mut [u8]) -> Res<usize> {
    let mut n = 0;
    while n < buf.len() {
        let k = r.read(&mut buf[n..]).map_err(e)?;
        if k == 0 {
            break;
        }
        n += k;
    }
    Ok(n)
}

/// Unlocks `src` into `dest`. A wrong password fails with [`WRONG_PASSWORD`] before anything is written.
pub fn decrypt_file(src: &Path, dest: &Path, password: &str) -> Res<Header> {
    let mut input = BufReader::new(File::open(src).map_err(e)?);
    let mut magic = [0u8; 8];
    input.read_exact(&mut magic).map_err(|_| "That file isn’t a locked family file.".to_string())?;
    if &magic != MAGIC {
        return Err("That file isn’t a locked family file.".into());
    }
    let (header, raw) = read_header(&mut input)?;
    let key = derive(password, &unhex(&header.salt)?, header.m, header.t, header.p)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let damaged = || "That family file is damaged or incomplete.".to_string();
    let step = NONCE + CHUNK + TAG;
    let mut cur = vec![0u8; step];
    let mut next = vec![0u8; step];
    let mut n = read_full(&mut input, &mut cur)?;
    let mut out: Option<BufWriter<File>> = None;
    let mut index = 0u64;
    let result = (|| -> Res<()> {
        loop {
            // read one sealed chunk ahead to know whether this one is the last
            let m = if n == step { read_full(&mut input, &mut next)? } else { 0 };
            let last = m == 0;
            let pt = open_chunk(&cipher, &cur[..n], &raw, index, last)
                .map_err(|_| if index == 0 { WRONG_PASSWORD.to_string() } else { damaged() })?;
            let w = match out.as_mut() {
                Some(w) => w,
                None => out.insert(BufWriter::new(File::create(dest).map_err(e)?)),
            };
            w.write_all(&pt).map_err(e)?;
            if last {
                return w.flush().map_err(e);
            }
            std::mem::swap(&mut cur, &mut next);
            n = m;
            index += 1;
        }
    })();
    if let Err(err) = result {
        drop(out);
        let _ = std::fs::remove_file(dest);
        return Err(err);
    }
    Ok(header)
}

fn open_chunk(cipher: &XChaCha20Poly1305, part: &[u8], header: &[u8], index: u64, last: bool) -> Result<Vec<u8>, ()> {
    if part.len() < NONCE + TAG {
        return Err(());
    }
    let nonce = XNonce::from_slice(&part[..NONCE]);
    cipher.decrypt(nonce, Payload { msg: &part[NONCE..], aad: &aad(header, index, last) }).map_err(|_| ())
}

/// A small sealed note kept in a tree so a password typed later can be checked without a file.
pub fn make_check(kid: &str, password: &str) -> Res<String> {
    let salt = new_salt();
    let key = derive(password, &salt, MEM_KIB, PASSES, 1)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let ct = cipher.encrypt(&nonce, Payload { msg: b"vamsam", aad: kid.as_bytes() }).map_err(|_| "Couldn’t save the password.".to_string())?;
    Ok(format!("{}.{}.{}", hex(&salt), hex(&nonce), hex(&ct)))
}

pub fn check_password(kid: &str, check: &str, password: &str) -> bool {
    let parts: Vec<&str> = check.split('.').collect();
    let [salt, nonce, ct] = parts[..] else { return false };
    let (Ok(salt), Ok(nonce), Ok(ct)) = (unhex(salt), unhex(nonce), unhex(ct)) else { return false };
    if nonce.len() != NONCE {
        return false;
    }
    let Ok(key) = derive(password, &salt, MEM_KIB, PASSES, 1) else { return false };
    XChaCha20Poly1305::new((&key).into())
        .decrypt(XNonce::from_slice(&nonce), Payload { msg: &ct, aad: kid.as_bytes() })
        .map(|pt| pt == b"vamsam")
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> std::path::PathBuf {
        let d = std::env::temp_dir().join("vamsam-tests").join(format!("crypt-{}", crate::store::new_id()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn round_trip(len: usize) {
        let d = dir();
        let data: Vec<u8> = (0..len).map(|i| (i * 7 % 251) as u8).collect();
        let (src, enc, dec) = (d.join("a.db"), d.join("a.vamsam"), d.join("b.db"));
        std::fs::write(&src, &data).unwrap();
        encrypt_file(&src, &enc, "kid1", "mango tree").unwrap();
        let locked = std::fs::read(&enc).unwrap();
        assert!(locked.starts_with(MAGIC));
        assert_eq!(header_of(&enc).unwrap().unwrap().kid, "kid1");
        assert!(len < 64 || !locked.windows(32).any(|w| w == &data[..32]), "plain bytes leaked");
        assert_eq!(decrypt_file(&enc, &dec, "wrong").unwrap_err(), WRONG_PASSWORD);
        assert!(!dec.exists(), "nothing written for a wrong password");
        decrypt_file(&enc, &dec, "mango tree").unwrap();
        assert_eq!(std::fs::read(&dec).unwrap(), data, "length {len}");
    }

    #[test]
    fn locks_and_unlocks_files_of_any_size() {
        for len in [0, 1, 100, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK, 2 * CHUNK + 5, 3 * CHUNK + 9] {
            round_trip(len);
        }
    }

    #[test]
    fn cut_or_changed_files_are_refused() {
        let d = dir();
        let data = vec![9u8; CHUNK + 500];
        let (src, enc, dec) = (d.join("a.db"), d.join("a.vamsam"), d.join("b.db"));
        std::fs::write(&src, &data).unwrap();
        encrypt_file(&src, &enc, "k", "pw").unwrap();
        let full = std::fs::read(&enc).unwrap();
        // drop the last chunk: the one before it wasn't sealed as last
        let cut = d.join("cut.vamsam");
        std::fs::write(&cut, &full[..full.len() - 540]).unwrap();
        assert!(decrypt_file(&cut, &dec, "pw").is_err());
        let mut flipped = full.clone();
        let n = flipped.len();
        flipped[n - 3] ^= 1;
        let bad = d.join("bad.vamsam");
        std::fs::write(&bad, &flipped).unwrap();
        assert!(decrypt_file(&bad, &dec, "pw").is_err());
        assert_eq!(header_of(&src).unwrap().map(|h| h.kid), None, "plain files aren't locked");
    }

    #[test]
    fn password_checks() {
        let c = make_check("k", "secret words").unwrap();
        assert!(check_password("k", &c, "secret words"));
        assert!(!check_password("k", &c, "secret word"));
        assert!(!check_password("other", &c, "secret words"));
    }
}

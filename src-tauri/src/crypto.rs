//! Streaming AES-128-CTR decryption for Yandex `encraw` files, from any byte offset.

#[derive(Debug, thiserror::Error)]
pub enum CryptoError {
    #[error("invalid key: {0}")]
    Key(String),
}

use ctr::cipher::{KeyIvInit, StreamCipher, StreamCipherSeek};

type Aes128Ctr = ctr::Ctr128BE<aes::Aes128>;

/// AES-128-CTR with a zero initial counter, positioned at `offset`: the keystream for byte `o`
/// is block `o / 16`, skipping `o % 16` bytes. Feed consecutive chunks to `apply`.
pub struct CtrDecryptor(Aes128Ctr);

impl CtrDecryptor {
    pub fn new(key_hex: &str, offset: u64) -> Result<Self, CryptoError> {
        let key: [u8; 16] = hex::decode(key_hex)
            .map_err(|e| CryptoError::Key(e.to_string()))?
            .try_into()
            .map_err(|_| CryptoError::Key("expected 16 bytes".into()))?;
        let mut cipher = Aes128Ctr::new(&key.into(), &[0u8; 16].into());
        cipher.seek(offset);
        Ok(Self(cipher))
    }

    pub fn apply(&mut self, buf: &mut [u8]) {
        self.0.apply_keystream(buf);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "000102030405060708090a0b0c0d0e0f";
    const CT: &str = "c6a03934838a5d8567468b69adc5d6766357018681d5a2095162a7f879e9331569f7a570bdbe80abcba050434cac9eb2899c191d005ff40f68640c65a08ac269";

    fn plain(range: std::ops::Range<u8>) -> Vec<u8> {
        range.collect()
    }

    #[test]
    fn decrypt_from_zero() {
        let mut buf = hex::decode(CT).unwrap();
        CtrDecryptor::new(KEY, 0).unwrap().apply(&mut buf);
        assert_eq!(buf, plain(0..64));
    }

    #[test]
    fn decrypt_from_unaligned_offset_in_chunks() {
        let ct = hex::decode(CT).unwrap();
        let mut d = CtrDecryptor::new(KEY, 7).unwrap();
        let mut a = ct[7..12].to_vec();
        let mut b = ct[12..42].to_vec();
        d.apply(&mut a);
        d.apply(&mut b);
        a.extend(b);
        assert_eq!(a, plain(7..42));
    }

    #[test]
    fn rejects_bad_key() {
        assert!(CtrDecryptor::new("zz", 0).is_err());
    }
}

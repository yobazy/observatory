//! Web Push's crypto (S45): the server's VAPID key and its signed token (RFC
//! 8292), and a message encrypted for one subscription (RFC 8291, the
//! `aes128gcm` content coding of RFC 8188), all with `ring`, which the TLS
//! stack already builds. push.rs decides what to send and sends it.

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING};
use ring::{aead, agreement, hkdf};

/// The one record a push holds: RFC 8291 says 4096.
const RECORD_SIZE: u32 = 4096;
/// What fits in that record: 4096 less the 16-byte tag and the delimiter.
pub const MAX_PLAINTEXT: usize = 3993;

/// The server's VAPID key pair, kept as PKCS#8.
pub struct Vapid {
    pair: EcdsaKeyPair,
    pkcs8: Vec<u8>,
}

impl Vapid {
    pub fn generate() -> Result<Vapid, String> {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
            .map_err(|_| "Couldn't make a VAPID key".to_string())?;
        Vapid::from_pkcs8(pkcs8.as_ref())
    }

    pub fn from_pkcs8(pkcs8: &[u8]) -> Result<Vapid, String> {
        let pair = EcdsaKeyPair::from_pkcs8(
            &ECDSA_P256_SHA256_FIXED_SIGNING,
            pkcs8,
            &SystemRandom::new(),
        )
        .map_err(|e| format!("Not a VAPID key: {e}"))?;
        Ok(Vapid {
            pair,
            pkcs8: pkcs8.to_vec(),
        })
    }

    pub fn pkcs8(&self) -> &[u8] {
        &self.pkcs8
    }

    /// The public key as the page's `applicationServerKey` takes it: the
    /// uncompressed point, base64url.
    pub fn public_key(&self) -> String {
        B64URL.encode(self.pair.public_key().as_ref())
    }

    /// The `Authorization` header for a push to `endpoint`: a token for the
    /// push service's origin, good for 12 hours, and the key it's signed with.
    pub fn authorization(
        &self,
        endpoint: &str,
        now_secs: u64,
        contact: &str,
    ) -> Result<String, String> {
        let aud = origin(endpoint).ok_or_else(|| format!("Not a push endpoint: {endpoint}"))?;
        let header = B64URL.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = serde_json::json!({ "aud": aud, "exp": now_secs + 12 * 3600, "sub": contact });
        let claims = B64URL.encode(claims.to_string());
        let signing_input = format!("{header}.{claims}");
        let sig = self
            .pair
            .sign(&SystemRandom::new(), signing_input.as_bytes())
            .map_err(|_| "Couldn't sign the VAPID token".to_string())?;
        Ok(format!(
            "vapid t={signing_input}.{}, k={}",
            B64URL.encode(sig.as_ref()),
            self.public_key()
        ))
    }
}

/// `https://host[:port]` of a URL, the token's audience.
pub fn origin(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.is_empty() && (scheme == "https" || scheme == "http"))
        .then(|| format!("{scheme}://{host}"))
}

struct Len(usize);

impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn hkdf(salt: &[u8], ikm: &[u8], info: &[u8], len: usize) -> Result<Vec<u8>, String> {
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, salt).extract(ikm);
    let info = [info];
    let okm = prk
        .expand(&info, Len(len))
        .map_err(|_| "HKDF failed".to_string())?;
    let mut out = vec![0u8; len];
    okm.fill(&mut out).map_err(|_| "HKDF failed".to_string())?;
    Ok(out)
}

/// The content key and nonce for a message, from the ECDH secret and the
/// subscription's auth secret (RFC 8291 §3.3–3.4).
fn derive(
    ecdh_secret: &[u8],
    auth: &[u8],
    ua_public: &[u8],
    as_public: &[u8],
    salt: &[u8],
) -> Result<([u8; 16], [u8; 12]), String> {
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public);
    let ikm = hkdf(auth, ecdh_secret, &key_info, 32)?;
    let mut cek = [0u8; 16];
    cek.copy_from_slice(&hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", 16)?);
    let mut nonce = [0u8; 12];
    nonce.copy_from_slice(&hkdf(salt, &ikm, b"Content-Encoding: nonce\0", 12)?);
    Ok((cek, nonce))
}

/// The body: the header (salt, record size, the sender's key) and the one
/// record, `plaintext` with its delimiter, sealed.
fn seal(
    cek: &[u8; 16],
    nonce: [u8; 12],
    salt: &[u8; 16],
    as_public: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, String> {
    let key = aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_128_GCM, cek)
            .map_err(|_| "Bad content key".to_string())?,
    );
    let mut record = plaintext.to_vec();
    record.push(0x02);
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(nonce),
        aead::Aad::empty(),
        &mut record,
    )
    .map_err(|_| "Couldn't encrypt the push".to_string())?;
    let mut body = salt.to_vec();
    body.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    body.push(as_public.len() as u8);
    body.extend_from_slice(as_public);
    body.extend_from_slice(&record);
    Ok(body)
}

/// `plaintext` encrypted for the subscription whose keys are `p256dh` and
/// `auth` (base64url, as the page's `PushSubscription.toJSON()` gives them),
/// with a fresh sender key and salt.
pub fn encrypt(p256dh: &str, auth: &str, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    if plaintext.len() > MAX_PLAINTEXT {
        return Err("A push holds at most 3993 bytes".into());
    }
    let ua_public = B64URL
        .decode(p256dh.trim_end_matches('='))
        .map_err(|_| "The subscription's p256dh isn't base64url".to_string())?;
    let auth = B64URL
        .decode(auth.trim_end_matches('='))
        .map_err(|_| "The subscription's auth isn't base64url".to_string())?;
    let rng = SystemRandom::new();
    let mut salt = [0u8; 16];
    rng.fill(&mut salt)
        .map_err(|_| "No randomness".to_string())?;
    let as_private = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng)
        .map_err(|_| "Couldn't make a key".to_string())?;
    let as_public = as_private
        .compute_public_key()
        .map_err(|_| "Couldn't make a key".to_string())?;
    let peer = agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &ua_public);
    let secret = agreement::agree_ephemeral(as_private, &peer, |s| s.to_vec())
        .map_err(|_| "The subscription's p256dh isn't a P-256 key".to_string())?;
    let (cek, nonce) = derive(&secret, &auth, &ua_public, as_public.as_ref(), &salt)?;
    seal(&cek, nonce, &salt, as_public.as_ref(), plaintext)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    fn b64(s: &str) -> Vec<u8> {
        B64URL.decode(s.replace([' ', '\n'], "")).unwrap()
    }

    /// RFC 8291 Appendix A: the same inputs give the same body, byte for byte.
    #[test]
    fn a_message_encrypts_as_rfc_8291s_example() {
        let ua_public = b64("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let as_public = b64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
        let auth = b64("BTBZMqHH6r4Tts7J_aSIgg");
        let ecdh = b64("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs");
        let salt: [u8; 16] = b64("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let (cek, nonce) = derive(&ecdh, &auth, &ua_public, &as_public, &salt).unwrap();
        assert_eq!(B64URL.encode(cek), "oIhVW04MRdy2XN9CiKLxTg");
        assert_eq!(B64URL.encode(nonce), "4h_95klXJ5E_qnoN");
        let body = seal(
            &cek,
            nonce,
            &salt,
            &as_public,
            b"When I grow up, I want to be a watermelon",
        )
        .unwrap();
        assert_eq!(
            B64URL.encode(body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml\
             mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT\
             pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    /// What a browser does with a push: the receiving side of RFC 8291, for
    /// the tests here and in push.rs.
    pub fn decrypt(
        ua_private: agreement::EphemeralPrivateKey,
        ua_public: &[u8],
        auth: &[u8],
        body: &[u8],
    ) -> Vec<u8> {
        let salt = &body[..16];
        let id_len = body[20] as usize;
        let as_public = &body[21..21 + id_len];
        let peer = agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, as_public);
        let secret = agreement::agree_ephemeral(ua_private, &peer, |s| s.to_vec()).unwrap();
        let (cek, nonce) = derive(&secret, auth, ua_public, as_public, salt).unwrap();
        let key = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &cek).unwrap());
        let mut record = body[21 + id_len..].to_vec();
        let plain = key
            .open_in_place(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::empty(),
                &mut record,
            )
            .unwrap();
        assert_eq!(
            plain.last(),
            Some(&0x02),
            "the last record ends with its delimiter"
        );
        plain[..plain.len() - 1].to_vec()
    }

    /// A browser's subscription keys: its private key, and p256dh and auth as
    /// the page sends them.
    pub fn browser_keys() -> (agreement::EphemeralPrivateKey, String, String, Vec<u8>) {
        let rng = SystemRandom::new();
        let private =
            agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).unwrap();
        let public = private.compute_public_key().unwrap().as_ref().to_vec();
        let auth = [7u8; 16];
        (
            private,
            B64URL.encode(&public),
            B64URL.encode(auth),
            auth.to_vec(),
        )
    }

    #[test]
    fn a_browser_reads_what_was_sent_to_it() {
        let (private, p256dh, auth, auth_bytes) = browser_keys();
        let body = encrypt(&p256dh, &auth, br#"{"title":"agent-1 is waiting on you"}"#).unwrap();
        let public = B64URL.decode(&p256dh).unwrap();
        assert_eq!(
            decrypt(private, &public, &auth_bytes, &body),
            br#"{"title":"agent-1 is waiting on you"}"#
        );
    }

    #[test]
    fn a_bad_subscription_key_is_refused() {
        assert!(encrypt("not a key", "BTBZMqHH6r4Tts7J_aSIgg", b"hi").is_err());
        assert!(encrypt("BTBZMqHH6r4Tts7J_aSIgg", "BTBZMqHH6r4Tts7J_aSIgg", b"hi").is_err());
        assert!(encrypt(&browser_keys().1, "BTBZMqHH6r4Tts7J_aSIgg", &[b'x'; 4000]).is_err());
    }

    #[test]
    fn the_token_is_for_the_push_services_origin_and_verifies() {
        let vapid = Vapid::generate().unwrap();
        let again = Vapid::from_pkcs8(vapid.pkcs8()).unwrap();
        assert_eq!(again.public_key(), vapid.public_key());
        let auth = vapid
            .authorization(
                "https://web.push.apple.com/QGuQyavXut/abc?x=1",
                1_000,
                "mailto:me@example.com",
            )
            .unwrap();
        let (t, k) = auth
            .strip_prefix("vapid t=")
            .and_then(|r| r.split_once(", k="))
            .unwrap();
        assert_eq!(k, vapid.public_key());
        let parts: Vec<&str> = t.split('.').collect();
        let claims: serde_json::Value = serde_json::from_slice(&b64(parts[1])).unwrap();
        assert_eq!(
            claims,
            serde_json::json!({ "aud": "https://web.push.apple.com", "exp": 1_000 + 43_200, "sub": "mailto:me@example.com" })
        );
        let key = ring::signature::UnparsedPublicKey::new(
            &ring::signature::ECDSA_P256_SHA256_FIXED,
            b64(k),
        );
        key.verify(
            format!("{}.{}", parts[0], parts[1]).as_bytes(),
            &b64(parts[2]),
        )
        .unwrap();
    }
}

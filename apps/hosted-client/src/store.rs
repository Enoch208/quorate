use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use anyhow::{Result, anyhow, ensure};
use fiber_lsp_sdk::{HostedSessionState, OpeningPersistence, SessionError, SignerStore};
use rustix::{fs::OFlags, process::geteuid};
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use zeroize::Zeroizing;

pub fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| anyhow!("random source unavailable"))?;
    Ok(bytes)
}

pub fn private_file(path: &Path) -> Result<Zeroizing<Vec<u8>>> {
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
        .open(path)?;
    let info = file.metadata()?;
    ensure!(
        path.is_absolute()
            && info.file_type().is_file()
            && info.uid() == geteuid().as_raw()
            && info.mode() & 0o077 == 0
            && info.nlink() == 1
            && info.len() < 2_000_000,
        "expected a private absolute file"
    );
    let mut bytes = Zeroizing::new(Vec::new());
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

struct Vault {
    directory: PathBuf,
    cipher: Aes256Gcm,
    _lock: File,
}

impl Vault {
    fn path(&self, key: &[u8]) -> PathBuf {
        self.directory.join(hex::encode(Sha256::digest(key)))
    }
    fn read(&self, key: &[u8]) -> Result<Option<Vec<u8>>> {
        let path = self.path(key);
        if !path.try_exists()? {
            return Ok(None);
        }
        let bytes = private_file(&path)?;
        ensure!(bytes.len() >= 28, "wallet data truncated");
        let data = self
            .cipher
            .decrypt(
                Nonce::from_slice(&bytes[..12]),
                Payload {
                    aad: key,
                    msg: &bytes[12..],
                },
            )
            .map_err(|_| anyhow!("wallet integrity check failed"))?;
        Ok(Some(data))
    }
    fn write(&self, key: &[u8], value: &[u8]) -> Result<()> {
        let iv = random::<12>()?;
        let ciphertext = self
            .cipher
            .encrypt(
                Nonce::from_slice(&iv),
                Payload {
                    aad: key,
                    msg: value,
                },
            )
            .map_err(|_| anyhow!("wallet encryption failed"))?;
        let tmp = self.directory.join(format!("write-{}", hex::encode(iv)));
        let mut f = OpenOptions::new()
            .create_new(true)
            .mode(0o600)
            .write(true)
            .open(&tmp)?;
        f.write_all(&iv)?;
        f.write_all(&ciphertext)?;
        f.sync_all()?;
        fs::rename(tmp, self.path(key))?;
        File::open(&self.directory)?.sync_all()?;
        Ok(())
    }
}

#[derive(Clone)]
pub struct Local(Arc<Mutex<Vault>>);

impl Local {
    pub fn open(directory: &Path, key: &[u8]) -> Result<Self> {
        let meta = directory.symlink_metadata()?;
        ensure!(
            directory.is_absolute()
                && meta.is_dir()
                && meta.uid() == geteuid().as_raw()
                && meta.mode() & 0o077 == 0,
            "private wallet directory required"
        );
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
            .mode(0o600)
            .open(directory.join("writer.lock"))?;
        let info = lock.metadata()?;
        ensure!(
            info.is_file()
                && info.uid() == geteuid().as_raw()
                && info.mode() & 0o077 == 0
                && info.nlink() == 1,
            "unsafe wallet writer lock"
        );
        lock.try_lock()
            .map_err(|_| anyhow!("wallet already in use"))?;
        let cipher =
            Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("expected a 32-byte wallet key"))?;
        Ok(Self(Arc::new(Mutex::new(Vault {
            directory: directory.into(),
            cipher,
            _lock: lock,
        }))))
    }
    fn vault(&self) -> Result<std::sync::MutexGuard<'_, Vault>> {
        self.0.lock().map_err(|_| anyhow!("wallet lock failed"))
    }
    pub fn load<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>> {
        self.vault()?
            .read(format!("qr.v1:{name}").as_bytes())?
            .map(|x| {
                serde_json::from_slice(&Zeroizing::new(x))
                    .map_err(|_| anyhow!("wallet data invalid"))
            })
            .transpose()
    }
    pub fn save<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        self.vault()?.write(
            format!("qr.v1:{name}").as_bytes(),
            &Zeroizing::new(serde_json::to_vec(value)?),
        )
    }
}

#[async_trait::async_trait]
impl SignerStore for Local {
    type Error = anyhow::Error;
    async fn get(&self, key: &[u8]) -> Result<Option<Vec<u8>>> {
        self.vault()?.read(key)
    }
    async fn insert_if_absent(&self, key: &[u8], value: &[u8]) -> Result<bool> {
        self.compare_and_swap(key, None, value).await
    }
    async fn compare_and_swap(
        &self,
        key: &[u8],
        expected: Option<&[u8]>,
        replacement: &[u8],
    ) -> Result<bool> {
        let vault = self.vault()?;
        if vault.read(key)?.as_deref() != expected {
            return Ok(false);
        }
        vault.write(key, replacement)?;
        Ok(true)
    }
    async fn put(&self, key: &[u8], value: &[u8]) -> Result<()> {
        self.vault()?.write(key, value)
    }
    async fn delete(&self, key: &[u8]) -> Result<()> {
        let v = self.vault()?;
        if v.read(key)?.is_some() {
            fs::remove_file(v.path(key))?;
            File::open(&v.directory)?.sync_all()?;
        }
        Ok(())
    }
}

#[async_trait::async_trait]
impl OpeningPersistence for Local {
    async fn save_session(&self, state: &HostedSessionState) -> Result<(), SessionError> {
        self.save("session", state)
            .map_err(|_| SessionError::Invalid("session persistence failed".into()))
    }
}

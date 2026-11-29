//! Where sign-ins are kept on Android: the system has no keychain the `keyring` crate can reach
//! (it would fall back to a store that forgets everything on restart), so each secret is a file
//! in the app's own private folder. Only this app can read that folder, and the manifest keeps
//! it out of cloud backups.
use std::any::Any;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};
use keyring::Error;

/// Makes every `keyring::Entry` of the app a file under `dir`.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn install(dir: impl Into<PathBuf>) {
    keyring::set_default_credential_builder(Box::new(FileStore { dir: dir.into() }));
}

#[derive(Debug)]
pub struct FileStore {
    pub dir: PathBuf,
}

#[derive(Debug)]
pub struct FileSecret {
    path: PathBuf,
}

/// Service and user as a file name nobody can steer out of the folder.
fn name(service: &str, user: &str) -> String {
    format!("{}.{}", hex::encode(service), hex::encode(user))
}

fn failure(e: std::io::Error) -> Error {
    Error::PlatformFailure(Box::new(e))
}

impl CredentialBuilderApi for FileStore {
    fn build(&self, _target: Option<&str>, service: &str, user: &str) -> keyring::Result<Box<Credential>> {
        Ok(Box::new(FileSecret { path: self.dir.join(name(service, user)) }))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    // written beside it and moved in: a crash never leaves half a token
    let tmp = path.with_extension("tmp");
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    fs::rename(&tmp, path)
}

impl CredentialApi for FileSecret {
    fn set_secret(&self, secret: &[u8]) -> keyring::Result<()> {
        write_private(&self.path, secret).map_err(failure)
    }

    fn get_secret(&self) -> keyring::Result<Vec<u8>> {
        match fs::read(&self.path) {
            Ok(b) => Ok(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Error::NoEntry),
            Err(e) => Err(failure(e)),
        }
    }

    fn delete_credential(&self) -> keyring::Result<()> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Error::NoEntry),
            Err(e) => Err(failure(e)),
        }
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_survive_a_new_entry_and_stay_in_their_folder() {
        let dir = std::env::temp_dir().join(format!("storm-store-{}", std::process::id()));
        let store = FileStore { dir: dir.clone() };
        let a = store.build(None, "storm-player", "soundcloud").unwrap();
        assert!(matches!(a.get_password(), Err(Error::NoEntry)));
        a.set_password("tok-1").unwrap();
        // a fresh entry (as after a restart) reads what the last one kept
        let b = store.build(None, "storm-player", "soundcloud").unwrap();
        assert_eq!(b.get_password().unwrap(), "tok-1");
        // a user name cannot climb out of the folder
        let evil = store.build(None, "storm-player", "../../etc/passwd").unwrap();
        evil.set_password("x").unwrap();
        assert!(fs::read_dir(&dir).unwrap().all(|e| e.unwrap().path().parent() == Some(dir.as_path())));
        b.delete_credential().unwrap();
        assert!(matches!(a.get_password(), Err(Error::NoEntry)));
        let _ = fs::remove_dir_all(dir);
    }
}

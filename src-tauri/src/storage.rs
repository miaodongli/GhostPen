//! Shared native-file writes for the desktop and the offline CLI.
//! A revision identifies the exact bytes read, independently of the file format version.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

const MAX_BYTES: usize = 64 * 1024 * 1024;

fn io_error(error: impl std::fmt::Display) -> String {
    format!("IO_ERROR: 文件读写失败（{error}）")
}

fn backup_error(error: impl std::fmt::Display) -> String {
    format!("BACKUP_FAILED: 备份失败（{error}）。原稿未被替换。")
}

pub fn revision(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut digest = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(&mut digest, "{byte:02x}").expect("format into a String");
    }
    digest
}

pub fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".bak");
    name.into()
}

fn size_check(size: usize) -> Result<(), String> {
    if size > MAX_BYTES {
        return Err(io_error("图稿超过 64 MiB 上限。"));
    }
    Ok(())
}

pub fn read(path: &Path) -> Result<Vec<u8>, String> {
    if !fs::metadata(path).map_err(io_error)?.is_file() {
        return Err(io_error("请选择普通图稿文件。"));
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(io_error)?
        .take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    size_check(bytes.len())?;
    Ok(bytes)
}

// Lock an object that survives the atomic replacement of the file. Locking the
// old drawing's inode would allow a concurrent writer to lock its replacement.
fn write_lock(folder: &Path) -> Result<File, String> {
    #[cfg(unix)]
    let lock = File::open(folder).map_err(io_error)?;
    #[cfg(not(unix))]
    let lock = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(folder.join(".ghostpen.lock"))
        .map_err(io_error)?;
    lock.lock().map_err(io_error)?;
    Ok(lock)
}

fn stage(folder: &Path, bytes: &[u8]) -> io::Result<NamedTempFile> {
    let mut file = NamedTempFile::new_in(folder)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    Ok(file)
}

fn existing(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_error(e)),
        Ok(info) if info.is_file() => read(path).map(Some),
        Ok(_) => Err(io_error("不能替换符号链接或非常规文件。")),
    }
}

// Backups are ordinary native documents. Refuse to reuse a .bak slot that
// contains unrelated data, and stage its rollback before touching either file.
fn rotate_backup(
    folder: &Path,
    path: &Path,
    previous: &[u8],
) -> Result<Option<NamedTempFile>, String> {
    let backup = existing(path).map_err(backup_error)?;
    let rollback = match backup {
        Some(bytes) => {
            let valid = serde_json::from_slice::<serde_json::Value>(&bytes).is_ok_and(|v| {
                v["format"] == "ghostpen"
                    && v["drawing"].is_object()
                    && matches!(v["version"].as_u64(), Some(1..=4))
            });
            if !valid {
                return Err(backup_error(".bak 备份路径被其他文件占用"));
            }
            Some(stage(folder, &bytes).map_err(backup_error)?)
        }
        None => None,
    };
    let next = stage(folder, previous).map_err(backup_error)?;
    if rollback.is_some() {
        next.persist(path).map_err(backup_error)?;
    } else {
        next.persist_noclobber(path).map_err(backup_error)?;
    }
    Ok(rollback)
}

/// None means create exclusively. Existing paths require the revision that was read.
pub fn save(path: &Path, bytes: &[u8], expected: Option<&str>, backup: bool) -> Result<(), String> {
    save_inner(path, bytes, expected, backup, false)
}

/// Only a desktop Save As dialog may select another existing destination. Even
/// Save As must match the opened revision if the user chose the original path.
#[cfg(any(feature = "desktop-app", test))]
pub fn save_gui(
    path: &Path,
    bytes: &[u8],
    expected: Option<&str>,
    save_as: bool,
) -> Result<(), String> {
    let native = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("ghostpen"));
    save_inner(path, bytes, expected, native, save_as)
}

fn save_inner(
    path: &Path,
    bytes: &[u8],
    expected: Option<&str>,
    backup: bool,
    save_as: bool,
) -> Result<(), String> {
    size_check(bytes.len())?;
    if path.file_name().is_some_and(|n| {
        n.to_string_lossy()
            .to_ascii_lowercase()
            .ends_with(".ghostpen.bak")
    }) {
        return Err(io_error(
            "备份为只读。请将恢复的副本另存为 .ghostpen 文件。",
        ));
    }
    let folder = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let _lock = write_lock(folder)?;
    let current = existing(path)?;
    let Some(old) = current else {
        if expected.is_some() {
            return Err("REVISION_CONFLICT: 原文件已不存在，请另存副本或重新打开。".into());
        }
        let file = stage(folder, bytes).map_err(io_error)?;
        file.persist_noclobber(path).map_err(|err| {
            if err.error.kind() == io::ErrorKind::AlreadyExists {
                "ALREADY_EXISTS: 文件已存在，请选择新路径。".to_string()
            } else {
                io_error(err)
            }
        })?;
        return Ok(());
    };
    if let Some(expected) = expected {
        let actual = revision(&old);
        if expected != actual {
            return Err(format!(
                "REVISION_CONFLICT: 磁盘文件已更改，请另存副本或重新打开。当前版本为 {actual}"
            ));
        }
    } else if !save_as {
        return Err("ALREADY_EXISTS: 文件已存在，请选择新路径。".into());
    }
    if old == bytes {
        return Ok(());
    }
    let file = stage(folder, bytes).map_err(io_error)?;
    if !backup {
        file.persist(path).map_err(io_error)?;
        return Ok(());
    }
    with_backup(folder, path, &old, || {
        // Persist the backup directory entry before changing the primary name.
        #[cfg(unix)]
        _lock.sync_all()?;
        file.persist(path).map(|_| ()).map_err(|err| err.error)
    })
}

fn with_backup(
    folder: &Path,
    path: &Path,
    old: &[u8],
    commit: impl FnOnce() -> io::Result<()>,
) -> Result<(), String> {
    let bak = backup_path(path);
    let rollback = rotate_backup(folder, &bak, old)?;
    if let Err(error) = commit() {
        let restore = match rollback {
            Some(file) => file.persist(&bak).map(|_| ()).map_err(|err| err.error),
            None => fs::remove_file(&bak),
        };
        if let Err(restore) = restore {
            return Err(io_error(format!(
                "保存失败（{error}），回滚备份也失败（{restore}）。原稿未改变。"
            )));
        }
        return Err(io_error(error));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    const R1: &[u8] = br#"{"format":"ghostpen","version":2,"drawing":{"atoms":[],"bonds":[]},"editor":{"atoms":[],"bonds":[],"arrows":[]}}"#;
    const R2: &[u8] = br#"{"format":"ghostpen","version":2,"drawing":{"atoms":[],"bonds":[]},"editor":{"atoms":[],"bonds":[],"arrows":[]} }"#;
    const R3: &[u8] = br#"{"format":"ghostpen","version":2,"drawing":{"atoms":[],"bonds":[]},"editor":{"atoms":[],"bonds":[],"arrows":[]}  }"#;

    #[test]
    fn exact_revision_create_and_no_clobber() {
        assert_eq!(
            revision(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("新图.ghostpen");
        save(&path, R1, None, true).unwrap();
        assert!(!backup_path(&path).exists());
        assert!(save(&path, R2, None, false)
            .unwrap_err()
            .starts_with("ALREADY_EXISTS:"));
        assert_eq!(read(&path).unwrap(), R1);
        fs::remove_file(&path).unwrap();
        assert!(save(&path, R2, Some(&revision(R1)), true)
            .unwrap_err()
            .starts_with("REVISION_CONFLICT:"));
        assert!(!path.exists());
    }

    #[test]
    fn stale_desktop_and_retries_cannot_replace_newer_edits_or_rotate_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.ghostpen");
        let backup = dir.path().join("a.ghostpen.bak");
        save_gui(&path, R1, None, true).unwrap();
        let desktop = revision(&read(&path).unwrap());
        save(&path, R2, Some(&desktop), true).unwrap();
        for save_as in [false, true] {
            let conflict = save_gui(&path, R3, Some(&desktop), save_as).unwrap_err();
            assert!(conflict.starts_with("REVISION_CONFLICT:") && conflict.contains(&revision(R2)));
        }
        save(&path, R2, Some(&revision(R2)), true).unwrap();
        assert_eq!(read(&path).unwrap(), R2);
        assert_eq!(read(&backup).unwrap(), R1);
        save_gui(&path, R3, Some(&revision(R2)), false).unwrap();
        assert!(save(&path, R1, Some(&revision(R2)), true).is_err());
        assert_eq!(read(&path).unwrap(), R3);
        assert_eq!(read(&backup).unwrap(), R2);
        assert!(save_gui(&backup, R3, None, true).is_err());
        assert!(save(&backup, R3, Some(&revision(R2)), false).is_err());
        assert_eq!(read(&backup).unwrap(), R2);
        assert_eq!(
            fs::read_dir(&dir)
                .unwrap()
                .filter(|e| e.as_ref().unwrap().file_name() != ".ghostpen.lock")
                .count(),
            2
        );
    }

    #[test]
    fn failed_backup_keeps_primary_and_unrelated_data_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.ghostpen");
        let backup = backup_path(&path);
        save(&path, R1, None, false).unwrap();
        fs::write(&backup, b"other application").unwrap();
        let attempt = || save(&path, R2, Some(&revision(R1)), true);
        assert!(attempt().unwrap_err().starts_with("BACKUP_FAILED:"));
        assert_eq!(read(&backup).unwrap(), b"other application");
        assert_eq!(read(&path).unwrap(), R1);
        fs::remove_file(&backup).unwrap();
        fs::create_dir(&backup).unwrap();
        assert!(attempt().unwrap_err().starts_with("BACKUP_FAILED:"));
        assert!(backup.is_dir());
        assert_eq!(read(&path).unwrap(), R1);
    }

    #[test]
    fn two_writers_of_one_revision_can_commit_only_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("race.ghostpen");
        save(&path, R1, None, false).unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let threads = [R2, R3].map(|next| {
            let barrier = Arc::clone(&barrier);
            let path = path.clone();
            std::thread::spawn(move || {
                barrier.wait();
                save(&path, next, Some(&revision(R1)), true)
            })
        });
        let results = threads.map(|t| t.join().unwrap());
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert!(results
            .iter()
            .find_map(|r| r.as_ref().err())
            .unwrap()
            .starts_with("REVISION_CONFLICT:"));
        assert_eq!(read(&backup_path(&path)).unwrap(), R1);
        assert!([R2, R3].contains(&read(&path).unwrap().as_slice()));
    }

    #[test]
    fn interrupted_or_full_disk_after_backup_preserves_both_old_files() {
        for error in [io::ErrorKind::Interrupted, io::ErrorKind::StorageFull] {
            for prior in [false, true] {
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().join("drawing.ghostpen");
                let backup = backup_path(&path);
                fs::write(&path, R2).unwrap();
                if prior {
                    fs::write(&backup, R1).unwrap();
                }
                let result = with_backup(dir.path(), &path, R2, || {
                    // Inject the I/O failure after the backup was actually
                    // installed and before replacing the main file.
                    assert_eq!(read(&backup).unwrap(), R2);
                    assert_eq!(read(&path).unwrap(), R2);
                    Err(error.into())
                });
                assert!(result.is_err());
                assert_eq!(read(&path).unwrap(), R2);
                assert_eq!(existing(&backup).unwrap().as_deref(), prior.then_some(R1));
                save(&path, R3, Some(&revision(R2)), true).unwrap();
                assert_eq!(read(&path).unwrap(), R3);
                assert_eq!(read(&backup).unwrap(), R2);
            }
        }
    }

    #[test]
    fn export_does_not_make_a_native_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.svg");
        save_gui(&path, b"<svg/>", None, true).unwrap();
        save_gui(&path, b"<svg></svg>", None, true).unwrap();
        assert!(!backup_path(&path).exists());
        assert_eq!(read(&path).unwrap(), b"<svg></svg>");
    }

    #[cfg(unix)]
    #[test]
    fn never_replace_symlink_or_follow_an_unrelated_backup_target() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.ghostpen");
        let unrelated = dir.path().join("b.ghostpen");
        save(&path, R1, None, false).unwrap();
        save(&unrelated, R2, None, false).unwrap();
        std::os::unix::fs::symlink(&unrelated, backup_path(&path)).unwrap();
        assert!(save(&path, R3, Some(&revision(R1)), true).is_err());
        assert!(save(&backup_path(&path), R3, Some(&revision(R2)), false).is_err());
        assert!(backup_path(&path).is_symlink());
        assert_eq!(read(&path).unwrap(), R1);
        assert_eq!(read(&unrelated).unwrap(), R2);
    }
}

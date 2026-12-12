use rand::RngCore;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ExportError {
    #[error("Invalid target path")]
    InvalidPath,
    #[error("I/O error during atomic export: {0}")]
    Io(#[from] std::io::Error),
}

/// Writes exported bytes (`.docx`, `.pdf`, `.csv`, `.md`, `.txt`, `.srt`, `.vtt`) atomically:
/// 1. Writes to a temporary sibling file inside the target directory.
/// 2. Calls `sync_all()` (`fsync`) to guarantee bytes hit disk cleanly.
/// 3. Atomically renames into place so files are never half-written or corrupted on interruption.
pub fn atomic_write_export(target: &Path, bytes: &[u8]) -> Result<(), ExportError> {
    let parent = target.parent().ok_or(ExportError::InvalidPath)?;
    fs::create_dir_all(parent)?;

    let mut suffix = [0u8; 6];
    rand::thread_rng().fill_bytes(&mut suffix);
    let hex: String = suffix.iter().map(|b| format!("{b:02x}")).collect();
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(ExportError::InvalidPath)?;
    let tmp_path = parent.join(format!(".{file_name}.auritolk-tmp-{hex}"));

    let write_res = (|| -> Result<(), std::io::Error> {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(ExportError::Io(err));
    }

    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ExportError::Io(err));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn writes_multilingual_bytes_atomically_with_zero_temp_leftovers() {
        let dir = tempdir().unwrap();
        let target = dir.path().join("summary.csv");
        let utf8_bom_csv = "\u{FEFF}Speaker,Text\r\nMeeting,பாதுகாப்பு சோதனை · 来週の火曜日\r\n";

        atomic_write_export(&target, utf8_bom_csv.as_bytes()).unwrap();
        assert_eq!(fs::read(&target).unwrap(), utf8_bom_csv.as_bytes());

        // Ensure zero `.auritolk-tmp-*` files remain in directory
        let entries: Vec<_> = fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(entries.len(), 1);
    }
}

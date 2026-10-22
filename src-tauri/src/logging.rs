//! `~/Library/Logs/Inkboard/inkboard.log`, rotating at 2 MB with 5 files kept (03 §1).
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tracing_subscriber::fmt::MakeWriter;
use tracing_subscriber::EnvFilter;

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const KEEP_FILES: usize = 5;
const FILE_NAME: &str = "inkboard.log";

pub fn log_dir() -> PathBuf {
    crate::paths::home_dir().join("Library/Logs/Inkboard")
}

struct Rotating {
    dir: PathBuf,
    file: Option<File>,
    written: u64,
}

impl Rotating {
    fn open(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let path = dir.join(FILE_NAME);
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        let written = file.metadata().map(|m| m.len()).unwrap_or(0);
        Ok(Self { dir: dir.to_path_buf(), file: Some(file), written })
    }

    fn rotate(&mut self) -> io::Result<()> {
        self.file = None;
        let name = |n: usize| self.dir.join(if n == 0 { FILE_NAME.to_string() } else { format!("{FILE_NAME}.{n}") });
        let _ = fs::remove_file(name(KEEP_FILES - 1));
        for n in (0..KEEP_FILES - 1).rev() {
            let _ = fs::rename(name(n), name(n + 1));
        }
        self.file = Some(OpenOptions::new().create(true).append(true).open(name(0))?);
        self.written = 0;
        Ok(())
    }

    fn write_line(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.written + buf.len() as u64 > MAX_BYTES {
            self.rotate()?;
        }
        let file = self.file.as_mut().ok_or_else(|| io::Error::other("log file closed"))?;
        file.write_all(buf)?;
        self.written += buf.len() as u64;
        Ok(buf.len())
    }
}

#[derive(Clone)]
pub struct LogWriter(Arc<Mutex<Rotating>>);

impl Write for LogWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.lock().map_err(|_| io::Error::other("log lock poisoned"))?.write_line(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for LogWriter {
    type Writer = LogWriter;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// `info` by default, `INKBOARD_LOG=debug` for more. Falls back to stderr if the folder is unwritable.
pub fn init() {
    let filter = EnvFilter::try_from_env("INKBOARD_LOG").unwrap_or_else(|_| EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter).with_ansi(false);
    match Rotating::open(&log_dir()) {
        Ok(rotating) => {
            let _ = builder.with_writer(LogWriter(Arc::new(Mutex::new(rotating)))).try_init();
        }
        Err(err) => {
            let _ = builder.with_writer(io::stderr).try_init();
            tracing::error!(error = %err, "could not open the log file");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotates_and_keeps_five_files() {
        let dir = tempfile::tempdir().unwrap();
        let mut log = Rotating::open(dir.path()).unwrap();
        let line = vec![b'x'; 512 * 1024];
        for _ in 0..30 {
            log.write_line(&line).unwrap();
        }
        let count = fs::read_dir(dir.path()).unwrap().count();
        assert_eq!(count, KEEP_FILES);
        assert!(fs::metadata(dir.path().join(FILE_NAME)).unwrap().len() <= MAX_BYTES);
    }
}

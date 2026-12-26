//! Holds a file while its upload arrives. A slow upload of a large file keeps its bytes on disk
//! instead of in memory; only the files being checked are read back in full.

use std::path::{Path, PathBuf};

use axum::body::Bytes;
use tokio::{fs, io::AsyncWriteExt};
use uuid::Uuid;

use crate::errors::AppError;

/// Files up to this size stay in memory.
const MEMORY_BYTES: usize = 1024 * 1024;

pub struct UploadSpool {
    dir: PathBuf,
    memory: Vec<u8>,
    file: Option<SpoolFile>,
    size: usize,
}

struct SpoolFile {
    path: PathBuf,
    writer: fs::File,
}

impl Drop for SpoolFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn spool_error(error: std::io::Error) -> AppError {
    AppError::Internal(format!("Failed to keep an arriving upload: {error}"))
}

impl UploadSpool {
    pub fn new(dir: &Path) -> Self {
        Self {
            dir: dir.to_path_buf(),
            memory: Vec::new(),
            file: None,
            size: 0,
        }
    }

    pub fn size(&self) -> usize {
        self.size
    }

    pub async fn push(&mut self, chunk: &[u8]) -> Result<(), AppError> {
        self.size += chunk.len();
        self.memory.extend_from_slice(chunk);
        if self.memory.len() > MEMORY_BYTES {
            let file = match &mut self.file {
                Some(file) => file,
                None => {
                    let path = self.dir.join(format!("arriving-{}", Uuid::new_v4()));
                    let writer = fs::OpenOptions::new()
                        .create_new(true)
                        .write(true)
                        .open(&path)
                        .await
                        .map_err(spool_error)?;
                    self.file.insert(SpoolFile { path, writer })
                }
            };
            file.writer
                .write_all(&self.memory)
                .await
                .map_err(spool_error)?;
            // A new buffer, so a file that waits its turn holds no memory.
            self.memory = Vec::new();
        }
        Ok(())
    }

    /// The whole file, in memory.
    pub async fn into_bytes(self) -> Result<Bytes, AppError> {
        let Some(mut file) = self.file else {
            return Ok(self.memory.into());
        };
        file.writer
            .write_all(&self.memory)
            .await
            .map_err(spool_error)?;
        file.writer.flush().await.map_err(spool_error)?;
        Ok(fs::read(&file.path).await.map_err(spool_error)?.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn keeps_every_byte_and_leaves_no_file_behind() {
        let dir = std::env::temp_dir().join(format!("voxpery-spool-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).await.unwrap();
        for size in [10, MEMORY_BYTES, 3 * MEMORY_BYTES + 7] {
            let content: Vec<u8> = (0..size).map(|index| (index % 251) as u8).collect();
            let mut spool = UploadSpool::new(&dir);
            for chunk in content.chunks(60_000) {
                spool.push(chunk).await.unwrap();
            }
            assert_eq!(spool.size(), size);
            assert!(spool.into_bytes().await.unwrap() == content, "{size}");
        }
        let mut abandoned = UploadSpool::new(&dir);
        abandoned.push(&vec![1; 2 * MEMORY_BYTES]).await.unwrap();
        drop(abandoned);
        assert!(std::fs::read_dir(&dir).unwrap().next().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

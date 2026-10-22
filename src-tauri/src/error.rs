//! The one error type every command returns. It serializes to `{ code, message, detail? }` for the UI.
use serde::Serialize;

#[derive(Debug, thiserror::Error, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
#[error("{code}: {message}")]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.to_string(), message: message.into(), detail: None }
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid_input", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    pub fn io(context: &str, err: &std::io::Error) -> Self {
        Self::new("io", format!("Could not {context}")).with_detail(err.to_string())
    }

    pub fn corrupt(message: impl Into<String>) -> Self {
        Self::new("corrupt", message)
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::new("json", "A file could not be read").with_detail(err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_without_empty_detail() {
        let json = serde_json::to_value(AppError::not_found("Tab not found")).unwrap();
        assert_eq!(json, serde_json::json!({ "code": "not_found", "message": "Tab not found" }));
    }

    #[test]
    fn io_error_keeps_the_os_message_as_detail() {
        let err = AppError::io("write the tab", &std::io::Error::other("disk full"));
        assert_eq!(err.code, "io");
        assert_eq!(err.detail.as_deref(), Some("disk full"));
    }
}

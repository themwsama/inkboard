//! Events from the core to the UI, behind a trait so tests can record them.
use serde_json::Value;

pub trait EventSink: Send + Sync {
    fn emit(&self, event: &str, payload: Value);
}

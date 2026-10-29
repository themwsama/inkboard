//! YouTube import (06): turn a video into `videos/<id>/` inside the inkboard, and optionally a
//! notes tab written by an agent. The pipeline lives here; the queue and the notes step are in
//! `core::video`.
pub mod context;
pub mod job;
pub mod keyframes;
pub mod process;
pub mod sidecars;
pub mod transcript;
pub mod url;

pub use job::Step;

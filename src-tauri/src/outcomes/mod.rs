//! What became of each task (S179): whether it merged and how long that took,
//! what it waited on, how its reviews and checks went, and whether you had to
//! send it back. Metrics counts them (metrics/tasks.rs).
//!
//! Each machine notes its own threads' work, from what nebula and GitHub say
//! and nothing the threads do for it. `observatory serve` and the desktop app
//! both run the watcher (watch.rs); only the holder of the `outcomes` lease
//! (health/lease.rs) counts. book.rs is the counting, github.rs what GitHub
//! says, sent.rs who wrote a message. No words, names or titles are kept.

mod book;
mod github;
pub(crate) mod sent;
#[cfg(test)]
mod tests;
mod verdict;
pub mod watch;

pub use book::hash;

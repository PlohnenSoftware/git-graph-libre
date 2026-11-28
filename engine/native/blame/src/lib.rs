// SPDX-License-Identifier: AGPL-3.0-or-later AND (MIT OR Apache-2.0)

//! Blame algorithm derived from `gix-blame` (`MIT OR Apache-2.0`, gitoxide
//! `55b8042cb50039bb78609ed8c3ab4952b6336980`), with Git Graph Libre optimizations
//! (`AGPL-3.0-or-later`): persistent arena line interning, Myers/Histogram common-tail
//! trimming, linear hunk progression, per-commit hunk bucketing, intermediate directory
//! tree caching, `previous`/`boundary` tracking, and a clean-room `BIDX`/`BDAT`
//! changed-path Bloom filter reader.
//!
//! ### Terminology
//!
//! * **Blamed File**
//!    - The file at the starting revision (or supplied buffer).
//!    - The initial state with all lines that must be associated with a *Source File*.
//! * **Source File**
//!    - A file at a historical revision that introduces hunks into the *Blamed File*.
//! * **Suspects**
//!    - Historical commits that may still hold unblamed ranges of the *Blamed File*.
#![deny(missing_docs)]
#![forbid(unsafe_code)]

mod bloom;
pub use bloom::{BloomIndex, BloomKey, BloomPathKeys};

mod types;
pub use types::{BlameEntry, BlamePathEntry, BlameRanges, Options, Outcome, Start, Statistics};

mod file;
pub use file::function::{file, file_with_bloom, CommitMetadata};

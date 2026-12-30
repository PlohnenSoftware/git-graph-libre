//! The `--author` match, with its patterns prepared once per walk.

use crate::error::{Result, ResultExt};
use crate::stats::Mailmap;
use crate::text::CommitText;

/// The patterns of an author filter, lowered once.
///
/// A filtered walk matches every commit it reads, up to its safety limit, so building `"name <"`
/// for every author on every commit is two fresh allocations per author inside that loop. The
/// patterns depend only on the filter, so a walk builds them once and the per-commit match only
/// builds the commit's own text.
///
/// `git log --author=<name>` runs as `--author=<name> <`, so the CLI backend matches a literal
/// "Name <" prefix of "Name <email>" rather than "Name" as a free-floating substring: without the
/// trailing "<", a name that is a textual prefix of another author's name (e.g. "Bob" inside
/// "Bobby <bobby@x.com>") would match commits it should not. This mirrors that exactly,
/// case-insensitively (case sensitivity is the one place this still deviates from a bare
/// `git log`).
///
/// With a mailmap the patterns match the mapped identity, as `git log --use-mailmap --author`
/// does.
pub(crate) struct AuthorPatterns<'m> {
    patterns: Vec<String>,
    mailmap: Option<&'m Mailmap>,
}

impl<'m> AuthorPatterns<'m> {
    pub(crate) fn new(authors: &[String], mailmap: Option<&'m Mailmap>) -> Self {
        Self {
            patterns: authors
                .iter()
                .map(|author| format!("{} <", author.to_lowercase()))
                .collect(),
            mailmap,
        }
    }

    pub(crate) fn matches(&self, commit: &gix::Commit<'_>) -> Result<bool> {
        let author = commit
            .author()
            .or_decline("Could not decode the commit author")?;
        let text = CommitText::of(commit)?;
        let mut name = text.decode(author.name)?.into_owned();
        let mut email = text.decode(author.email)?.into_owned();
        if let Some(mailmap) = self.mailmap {
            (name, email) = mailmap.apply(name, email)?;
        }
        let haystack = format!("{name} <{email}>").to_lowercase();
        Ok(self
            .patterns
            .iter()
            .any(|pattern| haystack.contains(pattern)))
    }
}

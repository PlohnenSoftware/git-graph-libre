// SPDX-License-Identifier: AGPL-3.0-or-later
//! Start program of the website image, which has no shell.
//!
//! `site-entry` adds the optional `CUSTOM_SCRIPT_SRC` script to the pages and
//! becomes Static Web Server. `site-entry health` asks that server whether it
//! is up, because the image has no curl or wget.

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Command, ExitCode};
use std::time::Duration;
use std::{env, fs};

const SERVER: &str = "/static-web-server";
const PAGES: &str = "/public";
/// Writable copy of the pages, used only when there is a script to add.
const COPY: &str = "/run/site";

fn main() -> ExitCode {
    let result = if env::args().nth(1).as_deref() == Some("health") {
        health()
    } else {
        serve()
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("site-entry: {error}");
            ExitCode::FAILURE
        }
    }
}

fn serve() -> io::Result<()> {
    let source = env::var("CUSTOM_SCRIPT_SRC").unwrap_or_default();
    let source = source.trim();
    let mut root = PAGES;
    if !source.is_empty() {
        if !is_script_address(source) {
            return Err(io::Error::other(
                "CUSTOM_SCRIPT_SRC must be a full http:// or https:// address",
            ));
        }
        copy_pages(Path::new(PAGES), Path::new(COPY), &script_element(source))?;
        root = COPY;
    }
    let mut server = Command::new(SERVER);
    server
        .env("SERVER_ROOT", root)
        .env("SERVER_ERROR_PAGE_404", format!("{root}/404.html"));
    run(server)
}

#[cfg(unix)]
fn run(mut server: Command) -> io::Result<()> {
    // Replaces this process, so the server gets the stop signals itself.
    Err(std::os::unix::process::CommandExt::exec(&mut server))
}

#[cfg(not(unix))]
fn run(mut server: Command) -> io::Result<()> {
    server.status().map(|_| ())
}

fn health() -> io::Result<()> {
    let port = env::var("SERVER_PORT")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(3000);
    let limit = Duration::from_secs(3);
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, limit)?;
    stream.set_read_timeout(Some(limit))?;
    stream.write_all(b"GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n")?;
    let mut status = [0; 12];
    stream.read_exact(&mut status)?;
    if status.ends_with(b" 200") {
        Ok(())
    } else {
        Err(io::Error::other("the server is not healthy"))
    }
}

/// An absolute web address with a plain host, and nothing that could end the
/// attribute it is written into.
fn is_script_address(source: &str) -> bool {
    let Some(rest) = source
        .strip_prefix("https://")
        .or_else(|| source.strip_prefix("http://"))
    else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    !host.is_empty()
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        && port.is_none_or(|p| p.parse::<u16>().is_ok())
        && source
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"\"'<>\\`".contains(&b))
}

fn script_element(source: &str) -> String {
    let source = source.replace('&', "&amp;");
    format!("<script src=\"{source}\" defer></script>")
}

fn add_to_head(page: &str, element: &str) -> String {
    page.replacen("</head>", &format!("{element}</head>"), 1)
}

fn copy_pages(from: &Path, to: &Path, element: &str) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_pages(&source, &target, element)?;
        } else if source.extension().is_some_and(|e| e == "html") {
            fs::write(&target, add_to_head(&fs::read_to_string(&source)?, element))?;
        } else {
            fs::copy(&source, &target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_web_addresses() {
        assert!(is_script_address(
            "https://stats.example.com/s.js?site=1&a=2"
        ));
        assert!(is_script_address("http://10.0.0.1:8080/s.js"));
    }

    #[test]
    fn refuses_everything_else() {
        for bad in [
            "",
            "/local.js",
            "javascript:alert(1)",
            "https://",
            "https://user@example.com/s.js",
            "https://example.com:99999/s.js",
            "https://example.com/\"><script>",
            "https://example.com/a b.js",
        ] {
            assert!(!is_script_address(bad), "{bad}");
        }
    }

    #[test]
    fn adds_the_escaped_script_at_the_end_of_the_head() {
        let element = script_element("https://example.com/s.js?a=1&b=2");
        assert_eq!(
            add_to_head("<head></head><body></head>", &element),
            "<head><script src=\"https://example.com/s.js?a=1&amp;b=2\" defer></script></head><body></head>"
        );
    }

    #[test]
    fn copies_pages_and_other_files() {
        let base = env::temp_dir().join(format!("site-entry-{}", std::process::id()));
        let (from, to) = (base.join("from"), base.join("to"));
        fs::create_dir_all(from.join("docs")).unwrap();
        fs::write(from.join("docs/index.html"), "<head></head>").unwrap();
        fs::write(from.join("a.css"), "</head>").unwrap();
        copy_pages(&from, &to, "<x>").unwrap();
        assert_eq!(
            fs::read_to_string(to.join("docs/index.html")).unwrap(),
            "<head><x></head>"
        );
        assert_eq!(fs::read_to_string(to.join("a.css")).unwrap(), "</head>");
        fs::remove_dir_all(base).unwrap();
    }
}

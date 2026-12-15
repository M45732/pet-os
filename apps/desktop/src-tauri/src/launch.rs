//! Command-line flags. `--demo` renders a local pet without network access
//! (used by the reproducible benchmark, docs/DESKTOP_CAPABILITIES.md).

use serde::Serialize;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOptions {
    /// Local demo pet, no sign-in, no network.
    pub demo: bool,
    /// Started by the OS at login (autostart).
    pub autostart: bool,
    /// Overrides the stored performance mode for this run: off, reduced or hidden.
    pub performance: Option<String>,
}

pub fn parse<I: IntoIterator<Item = String>>(args: I) -> LaunchOptions {
    let mut opts = LaunchOptions::default();
    for arg in args.into_iter().skip(1) {
        match arg.as_str() {
            "--demo" => opts.demo = true,
            "--autostart" => opts.autostart = true,
            other => {
                if let Some(mode) = other.strip_prefix("--performance=") {
                    if matches!(mode, "off" | "reduced" | "hidden") {
                        opts.performance = Some(mode.to_string());
                    }
                }
            }
        }
    }
    opts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        std::iter::once("pet-agent-desktop")
            .chain(list.iter().copied())
            .map(String::from)
            .collect()
    }

    #[test]
    fn parses_known_flags_and_ignores_the_rest() {
        assert_eq!(parse(args(&[])), LaunchOptions::default());
        let o = parse(args(&[
            "--demo",
            "--performance=reduced",
            "--autostart",
            "--x",
        ]));
        assert!(o.demo && o.autostart);
        assert_eq!(o.performance.as_deref(), Some("reduced"));
        assert_eq!(parse(args(&["--performance=turbo"])).performance, None);
        // The program name itself is never a flag.
        assert!(!parse(vec!["--demo".to_string()]).demo);
    }
}

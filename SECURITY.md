# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub Security Advisories: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue or pull request for a security problem.

## Scope

Inkboard is a local, single-user macOS app. The security-relevant surfaces are:

- **Local MCP server.** Listens on `127.0.0.1` on a random port, requires a per-launch bearer token, and rejects unexpected `Host` and `Origin` headers. Paths are resolved only inside the open inkboard folder.
- **Agent processes.** Claude Code and Codex run with the inkboard folder as their working directory and with the permission settings described in the architecture document.
- **Linked files.** Files dropped onto a board are linked, not copied. The `inklink://` scheme serves only linked entries recorded in the open inkboard's `links.json`.

The full threat model and the controls for each surface are in the [security model](docs/02-architecture.md#8-security-model).

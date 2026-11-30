# Security policy

## Reporting a vulnerability

Please don't open a public issue. Use GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
on this repository.

You'll get an acknowledgement within 3 business days and a fix or mitigation plan
within 14. Credit is given in the release notes unless you'd rather stay anonymous.

## Especially in scope

- A secret, token, or env value that survives redaction and appears in CLI output or a report
- Policy rules that can be bypassed by a crafted config
- Anything in the ingest API that lets one workspace read or write another's data

## Supported versions

Only the latest minor release gets security fixes.

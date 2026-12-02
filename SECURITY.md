# Security

To report a suspected vulnerability privately, use **Report a vulnerability** on the repository's [Security page](https://github.com/gaia-framework/gaia-device-runtimes/security). If that option is unavailable, contact an organization maintainer privately to arrange a secure channel. Do not post exploit details or secrets in public issues.

Omit device keys, pairing codes, tokens, private network addresses and captured media from reports. Rotate a credential that has actually been exposed.

Pull requests must not receive release credentials or run untrusted code with `pull_request_target`. Runtime publication and native promotion are separate maintainer operations. Review the target commit, test results, signer identity and destination before authorizing either. See [release operations](docs/releases.md) and [APT signing](docs/native-apt.md).

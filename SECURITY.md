# Security Policy

Do not report secrets, private keys, signatures, account balances, IP allowlists,
or other sensitive trading data in a public issue.

For a vulnerability in this repository, open a GitHub security advisory with a
minimal reproduction and no live credentials. For a Pacifica platform issue,
follow Pacifica's official security and bug-bounty reporting process.

All signing keys must be treated as secrets. Keep `.env` out of source control,
restrict file permissions, and use a dedicated account. Agent Wallet mode is
recommended because the account key does not enter the bot process and the
agent can be revoked after suspected exposure.

Direct signing gives the process the account private key. Use it only on a
dedicated low-balance account with a hardened host and separate secret storage.
Never use a treasury or primary wallet key for direct market making.

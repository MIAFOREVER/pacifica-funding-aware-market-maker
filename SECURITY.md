# Security Policy

Do not report secrets, private keys, signatures, account balances, IP allowlists,
or other sensitive trading data in a public issue.

For a vulnerability in this repository, open a GitHub security advisory with a
minimal reproduction and no live credentials. For a Pacifica platform issue,
follow Pacifica's official security and bug-bounty reporting process.

Agent Wallet private keys must be treated as secrets. Keep `.env` out of source
control, restrict file permissions, use a dedicated subaccount, and rotate or
revoke the Agent Wallet after suspected exposure.

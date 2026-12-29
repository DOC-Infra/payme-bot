# A payment through the Treasury is recorded before it is sent

Before PayMe asks the Treasury to pay a Payout, it records on the Payout the Idempotency-Key and the Minecraft UUID it will pay. The key is the Payout's number and revision with a random part, so it is never reused, even if Payout numbers start again with a new database. Until the Treasury answers that it paid or refused, the Payout is locked: generating Payouts leaves it as it is, it can't be discarded, its Pay Command is withheld, and paying it again retries the same payment with the same key and player. We chose this because a timeout, a server error or PayMe stopping can leave a payment made that PayMe never heard about, and a new key or a changed Payout would then pay the Employee twice.

## Consequences

- Leadership can get out of the lock by retrying, or with Mark paid once they see in the Treasury that it was paid.
- PayMe pays with the Treasury's transfer to a player, `POST /api/v1/transfers/to-player`, which pays from the account of the key. What follows is read from the Treasury's source (`TransferService` in ParadauxIO/hibernia-economy).
- A retry is safe however late it comes. The Treasury keeps every transfer's key for good, with the transfer in its ledger and apart for each paying account, and answers a repeat that has the same player, amount and memo with the first transfer.
- A 4xx answer to a first payment, other than 408 or 425, is a refusal: nothing was sent before it, so the Payout unlocks. A 5xx, 408, 425, a redirect or no answer at all leaves it locked.
- A refused retry unlocks the Payout only when the refusal is one the Treasury gives after looking for an earlier transfer with the key and finding none: 422 `INSUFFICIENT_FUNDS`, 403 `SPENDING_LIMIT_EXCEEDED` or 403 `AUTHORIZATION_REQUIRED`. Any other refusal, such as a rejected key, a rate limit or a player without an account, comes before that look, so the Payout stays locked.
- PayMe first paid through the Treasury's payroll, `POST /api/v1/government/payroll/{player}/pay`. That needed the player on the department's payroll roster with the exact amount, and kept its keys apart from transfers. So a Payout locked by a payroll payment is never retried as a transfer, whose key starts `PayMe-transfer-`: Leadership marks it paid or unlocks it by hand.
- PayMe asks Leadership to confirm the amount, Minecraft Name and UUID before the first payment, and refuses one whose Employee has changed Minecraft Name since the Payout was generated.

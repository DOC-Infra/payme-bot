# A payment through the Treasury is recorded before it is sent

Before PayMe asks the Treasury to pay a Payout, it records on the Payout the Idempotency-Key and the Minecraft UUID it will pay. The key is the Payout's number and revision with a random part, so it is never reused, even if Payout numbers start again with a new database. Until the Treasury answers that it paid or refused, the Payout is locked: generating Payouts leaves it as it is, it can't be discarded, its Pay Command is withheld, and paying it again retries the same payment with the same key and player. We chose this because a timeout, a server error or PayMe stopping can leave a payment made that PayMe never heard about, and a new key or a changed Payout would then pay the Employee twice.

## Consequences

- Leadership can always get out of the lock: the retry settles it either way, and Mark paid settles it once they see in the Treasury that it was paid.
- A retry relies on the Treasury still remembering the key. The Treasury's docs don't say for how long it does, so after a long outage Leadership should check its payroll payments before retrying.
- Only an outright refusal unlocks the Payout: a 4xx answer other than 408, 409 or 425, a 429 rate limit included. Anything else, a redirect included, counts as no answer.
- PayMe asks Leadership to confirm the amount, Minecraft Name and UUID before the first payment, and refuses one whose Employee has changed Minecraft Name since the Payout was generated.

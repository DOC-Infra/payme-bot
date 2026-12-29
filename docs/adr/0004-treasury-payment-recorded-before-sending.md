# A payment through the Treasury is recorded before it is sent

Before PayMe asks the Treasury to pay a Payout, it records on the Payout the Idempotency-Key and the Minecraft UUID it will pay. The key is the Payout's number and revision with a random part, so it is never reused, even if Payout numbers start again with a new database. Until the Treasury answers that it paid or refused, the Payout is locked: generating Payouts leaves it as it is, it can't be discarded, its Pay Command is withheld, and paying it again retries the same payment with the same key and player. We chose this because a timeout, a server error or PayMe stopping can leave a payment made that PayMe never heard about, and a new key or a changed Payout would then pay the Employee twice.

## Consequences

- Leadership can get out of the lock by retrying, or with Mark paid once they see in the Treasury that it was paid.
- A retry is safe however late it comes. The Treasury keeps every payment's key for good, one per department, and answers a repeat with the first payment (the `pay` method of `DepartmentService` in the Treasury's source, ParadauxIO/hibernia-economy).
- A 4xx answer to a first payment, other than 408 or 425, is a refusal: nothing was sent before it, so the Payout unlocks. A 5xx, 408, 425, a redirect or no answer at all leaves it locked.
- A refused retry unlocks the Payout only when the refusal is one the Treasury gives after looking for an earlier payment with the key and finding none: 409 `CONFLICT`, 422 `INSUFFICIENT_FUNDS`, 403 `SPENDING_LIMIT_EXCEEDED`, 403 `AUTHORIZATION_REQUIRED` or 404 `ACCOUNT_NOT_FOUND`. Any other refusal, such as a rejected key or a rate limit, comes before that look, so the Payout stays locked.
- The Treasury pays a player only the amount its payroll roster holds for them, so PayMe sets that to the Payout's total before each payment. Setting it moves no money and nothing pays from the roster on its own, but it replaces any amount the department had put there for that player.
- PayMe asks Leadership to confirm the amount, Minecraft Name and UUID before the first payment, and refuses one whose Employee has changed Minecraft Name since the Payout was generated.

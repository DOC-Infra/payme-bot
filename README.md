# PayMe

PayMe is a Discord bot that takes each Payment Request from submission to payment for Employees on our Minecraft server.

1. An Employee submits a Payment Request with `/request`, choosing one Task and attaching Evidence.
2. A Manager of the request's Job approves it, rejects it (sends it back for changes) or denies it.
3. Leadership generates Payouts from the dashboard in #payouts, which locks in the current Rates. PayMe then shows a Pay Command for each one to paste into Minecraft.
4. Leadership runs each command in-game and marks its Payout paid. With a Treasury API key, Leadership can instead press **Pay through Treasury** and PayMe pays the Payout itself.

Every step is logged in the Employee's Requests Thread, which is the permanent record. PayMe moves no money unless you give it a Treasury API key: see [Paying through the Treasury](#paying-through-the-treasury).

Vocabulary follows [GLOSSARY.md](GLOSSARY.md). Design decisions are in [docs/adr/](docs/adr/), and the full spec is GitHub issue #1.

## Quick start

### 1. Create the Discord bot

1. Open the [Discord developer portal](https://discord.com/developers/applications) and click **New Application**.
2. Under **Bot**, click **Reset Token** and copy the token. This is your `DISCORD_TOKEN`; keep it secret.
3. On the same page, turn on the **Server Members Intent**.
4. Under **OAuth2 → URL Generator**, tick the `bot` and `applications.commands` scopes, then tick **Administrator** and the bot permissions listed in [Discord setup](#discord-setup). PayMe needs Administrator only for initial setup; see [Set up your server](#3-set-up-your-server).
5. Open the generated URL and add PayMe to your server.

### 2. Run PayMe

Pick one.

**Docker** (recommended for a server that stays up):

```sh
docker run -d --name payme --restart unless-stopped \
  -e DISCORD_TOKEN=your-token \
  -v payme-data:/data \
  ghcr.io/doc-infra/payme-bot:latest
```

**From source** (needs Node 24 and pnpm 11):

```sh
git clone https://github.com/DOC-Infra/payme-bot.git
cd payme-bot
pnpm install
echo 'DISCORD_TOKEN=your-token' > src/.env.local
pnpm build && pnpm start
```

Within a few seconds the bot comes online and creates the **Payment Review** and **Employees** categories and the **#payouts** channel with its pinned dashboard. If it logs missing permissions, give its role those permissions and restart it.

### 3. Set up your server

You need Discord's **Administrator** permission for these steps. They assume your server already has a Discord role for each Job's Employees (like `Courier`) and one for its managers (like `Courier Manager`), and a channel for each Employee.

PayMe's role must have **Administrator** during these steps, so it can see and adopt every existing Employee Channel whatever its permissions.

1. In **#payouts**, press **Jobs → New Job**, enter the Job name and pick its existing Employee role, then open the Job and use **Manager roles** to add its existing manager role. PayMe creates the Job's Review Channel.
2. Press **Tasks → New Task** to add each Task with its Rate and Jobs.
3. Link each Employee to their existing channel. The quickest way is to right-click one of their messages in that channel → Apps → **Link Employee** and enter their Minecraft Name; `/link user minecraft channel` does the same. PayMe pins the Request payment message in the channel, starts their Requests Thread, and limits who can see the channel to the Employee and their Jobs' manager roles. Linking also gives PayMe's own member access to the channel, so it keeps working there without Administrator.
4. Optional: run `/rates-channel set channel` to post the Rates where Employees can see them.
5. Once every Employee Channel is linked, remove **Administrator** from PayMe's role. Keep the permissions listed in [Discord setup](#discord-setup).

Employees request payment under the Jobs whose Employee role they hold. For someone new who has no channel yet, use `/hire user minecraft` instead of linking: PayMe creates their Employee Channel in the **Employees** category.

Employees can now use `/request`. See [Commands](#commands) for everything else, and [Running it](#running-it) for configuration and Docker Compose.

## Commands

| Command | Who | What it does |
|---|---|---|
| `/hire user minecraft` | Leadership | Create the Employee Channel and Requests Thread, and record the Minecraft Name |
| Right-click a member → Apps → **Hire as Employee** | Leadership | Same as `/hire`, asking for the Minecraft Name in a form |
| `/link user minecraft channel` | Leadership | Bring in someone who already has a channel, or change their Minecraft Name or channel |
| `/request [job]` | Employee | Submit a Payment Request. Leadership can request under any active Job, not only Jobs they hold. When your Jobs have more than 25 Tasks between them, PayMe asks you to pick a Job first; pass `job` to skip that step |
| Right-click a member → Apps → **Request payment for** | Managers, Leadership | Submit a Payment Request on that Employee's behalf, for Tasks in Jobs they hold and you manage. As with `/request`, you pick a Job first when those Tasks don't fit on one form. It is Approved at once, with no review copy, and the Employee still owns it |
| Right-click a message → Apps → **Request payment** | Employee | Request payment for yourself, with the message's text filled in as the notes, whoever sent it, and its first link filled in as the Link. It goes to Pending review like `/request`. Pick the Task and add any link or files yourself. To file for someone else, use **Request payment for** on the member |
| Right-click a message → Apps → **Claim ticket** | Employee | Claim a DOC ticket: pick the Job and enter its 5-digit number, which is filled in when the message mentions one, such as the ticket's own message. Works like the Claim ticket button in your Employee Channel, and everywhere when PayMe is your user app |
| Right-click a message → Apps → **Link Employee** | Leadership | Link the message's author to the channel it was sent in, as with `/link`: PayMe asks only for their Minecraft Name, filled in if they are already an Employee. A message in a thread counts as its channel's. Use it to bring existing Employee Channels into PayMe. Linking, with this or `/link`, also sets who can see the channel: the Employee and the manager roles of their Jobs are let in, and every other role, @everyone included, loses sight of it. Other permissions are left as they are, and administrators always see it. An existing channel must let PayMe's role in first: if it can't see the channel or change its permissions, PayMe says which permissions to give it there and links nothing |
| `/requests` | Employee | Show your open requests and an estimate of what you're owed |
| `/project create \| fund \| close` | Leadership | Create a Project for a Job with an opening Budget, add to its Budget in later pay periods, or close it |
| `/project share project employee amount [note]` | Managers, Leadership | Give an Employee who holds or manages the Project's Job, yourself included, a Share of what is left of its Budget. The Share is owed at once and goes into their next Payout |
| `/project share-edit share [amount] [note]` \| `share-remove share` | Managers, Leadership | Change or remove a Share that has not been paid out. A Share in an Open Payout can't change until Leadership discards that Payout |
| `/project show \| list` | Managers, Leadership | Show a Project's Budget, what is left and every Share, for Projects of Jobs you manage |
| `/rates-channel set channel` \| `unset` | Leadership | Keep every active Job's Tasks and Rates posted in a channel, one embed per Job. PayMe edits those messages whenever a Task, Rate or Job changes. Setting another channel moves the Rates there; unsetting deletes PayMe's messages |
| `/home-server` | Anyone | Choose which PayMe server your requests go to when you use PayMe as a user app outside its servers. See [As a user app](#as-a-user-app) |

Approve, Reject and Deny are buttons on each review message in a Review Channel. Amend & resubmit and Withdraw are buttons on each request entry in the Requests Thread. Withdrawing marks that entry Withdrawn and deletes the request's review messages from every Review Channel. A Task in more than one of the Employee's Jobs appears on the request form once per Job, like `Load Cart (Courier)` and `Load Cart (Miner)`, and the request goes to that Job's Review Channel only. A Request payment button on the pinned message in each Employee Channel opens the same form as `/request`. When a Manager or Leadership presses it in another Employee's channel, the form is for that Employee, as with **Request payment for**. Next to it, Claim ticket asks for the Job and a 5-digit DOC ticket number and submits it as a Payment Request for the `DOC Ticket Assistance` Task. The Job is picked already when only one of yours has that Task. The ticket number is the Evidence, and an Employee can't claim the same ticket twice unless their earlier request for it was Denied or Withdrawn. Different Employees can each claim the same ticket.

Projects can also be managed without the subcommands. `/project list` has a menu to open a Project and, for Leadership, a New Project button that asks for its name, Job and opening Budget. An Open Project shown with `/project show` or from that menu has Give Share and Change Share buttons, plus Add funding and Close for Leadership. Give Share asks for the Employee, amount and note. Change Share lets you pick an unpaid Share, then change its amount or note or tick Remove this Share. Close asks you to confirm.

Jobs and Tasks have no commands: Leadership manages them from the dashboard below. Employees see the Rates in the Rates Channel.

PayMe keeps a category called **Payment Review**, finding it by name (any capitalisation) or creating it on startup. In it, PayMe creates **#payouts**, private to administrators, and a Review Channel for each Job it creates, named after the Job like `#courier-review` and visible to the Job's manager roles and administrators. A channel with that name already in the category is reused, with PayMe and those roles let in. New Employee Channels go in a category called **Employees**, which PayMe finds or creates the same way, until an administrator picks another with the dashboard's Settings button. Changing a Job's manager roles changes who can see its Review Channel, and renaming the Job renames the channel.

PayMe pins a dashboard in #payouts. It shows how many requests are pending review and what is owed for each Job, every Open Payout waiting to be marked paid, and what is left in each Open Project, and it updates a couple of seconds after anything changes. Everything it opens is private to whoever pressed it:

- **Generate Payouts** generates a Payout for every Employee who is owed something, then shows each one with its Pay Command and Mark paid and Discard buttons. What you are owed yourself is left out: your own Payout is neither generated nor shown, so someone else in Leadership has to generate and pay it. An Employee who already has an Open Payout keeps its number, and it is updated to take in anything owed since and the current Rates. Run the Pay Command from the latest version only: Mark paid and Discard on a message showing an older version are refused. With a Treasury API key, each Open Payout also has a Pay through Treasury button: see [Paying through the Treasury](#paying-through-the-treasury). Requested Disbursements are listed after the Payouts, by Spending Category, each with a button that opens it with its Pay Command.
- **Projects** opens the same view as `/project list`.
- **Jobs** lists every Job, with a menu to open one and a New Job button that asks for its name and Employee role. An open Job has Edit, Manager roles, and Retire, which asks you to confirm.
- **Tasks** shows the Rate Schedule with a menu to pick a Job, then one of that Job's Tasks. New Task asks for the name, Rate, Jobs, and whether requests need a link or file and notes. An open Task has Edit (Rate and requirements), Jobs and Retire, and a Retired one has Jobs and Restore.
- **Settings** picks the category new Employee Channels are created in.
- The member picker below the buttons opens the request form for that Employee, as with **Request payment for**.

PayMe finds its pinned dashboard again on restart, and posts a new one if it was deleted or unpinned.

## Paying through the Treasury

By default Leadership pays each Payout by running its Pay Command in Minecraft. With a Treasury API key, PayMe can also pay a Payout itself, as a transfer from one government department account to the Employee, through the [Treasury REST API](https://api.democracycraft.net/economy/v3/api-docs) (`POST /api/v1/transfers/to-player`). This is optional: without `TREASURY_API_KEY` no Treasury button is shown and nothing in this section applies.

The key moves real money. Read this whole section before setting it.

### Get the API key

PayMe pays from the account its key belongs to, so it needs a **government** key for the department account Employees are paid from. Don't give it a personal key, which would pay from its owner's own account. A business key is refused. PayMe has one key, so every server it is in pays from that one account.

1. Ask the Minecraft server's staff to confirm that government API keys are turned on, that you have the `treasuryapi.government.issue` permission, and that you are a member or authorizer of the department account.
2. Get the department account's numeric Treasury account ID from an administrator.
3. In Minecraft, run `/treasuryapi government issue <account id>`. Check the account on the receipt, then click the token to copy it. It is shown once. Note the **key ID** as well: you need it to replace or revoke the key.
4. Check the key without moving money. This should answer 200 with `"keyType":"GOVERNMENT"` and the department's `accountId`:

```sh
curl -sS -H "Authorization: Bearer $TREASURY_API_KEY" https://api.democracycraft.net/economy/api/v1/auth/me
```

An account that needs an in-game authorizer for its payments can't be paid from through the API: the Treasury refuses with `AUTHORIZATION_REQUIRED`.

### Give it to PayMe

Set `TREASURY_API_KEY` wherever `DISCORD_TOKEN` is set, then restart PayMe. An empty value counts as no key.

```sh
echo 'TREASURY_API_KEY=your-treasury-token' >> src/.env.local     # from source
docker run ... -e TREASURY_API_KEY=your-treasury-token ...        # Docker
```

For Docker Compose, see [With Docker Compose](#with-docker-compose).

Looking after the key:

| Situation | What to do |
|---|---|
| Keeping it safe | Anyone holding the token can pay from the department account. Issue a key that only PayMe uses, keep it out of version control, screenshots and chat, and ask staff to set a per-payment and a daily spending limit on it |
| It expires | A token lasts 180 days, and PayMe does not renew it. Before then, run `/treasuryapi government reissue <key id>` in Minecraft, set the new token and restart PayMe. An expired token only gets payments refused with `TOKEN_EXPIRED`; Payouts stay Open |
| It leaked, or PayMe no longer needs it | Run `/treasuryapi government revoke <key id>`, which is permanent, and remove `TREASURY_API_KEY`. Issue a new key if PayMe still needs one |
| Whoever issued it leaves the department | The key keeps working until it is revoked, unless staff have turned on the key owner check, which refuses it with `KEY_OWNER_NO_ACCESS`. Revoke it and issue a new one |

### How a Payout is paid

1. **Generate Payouts** shows each Open Payout with a **Pay through Treasury** button beside Mark paid and Discard.
2. Pressing it pays nothing yet. On the same message, PayMe asks you to confirm the amount, the Minecraft Name and the Minecraft UUID the money will go to, and the button becomes **Pay $…**.
3. Pressing **Pay $…** sends one transfer of the Payout's total from the department account to that player's personal account, with the memo `PayMe P-12`, the same as the Pay Command's reason.
4. Once the Treasury answers that it paid, PayMe marks the Payout paid, saves the Treasury's transaction number on it, and logs "Paid by @you through the Treasury, transaction 123" in the Employee's Requests Thread. The Payout's message is then dismissed, since nothing is left to do on it. If the payment doesn't go through, the message stays and PayMe says why.

Things to know:

- The Pay Command is still shown. Pay each Payout one way only: through the Treasury, or with its Pay Command and then Mark paid. Doing both pays the Employee twice.
- Only Leadership can pay, and only from the latest version of a Payout, as with Mark paid.
- Nobody generates or pays their own Payout. Generate Payouts leaves out what you are owed yourself, and PayMe refuses to pay your own Payout through the Treasury, a retry of a locked one included. Someone else in Leadership has to do both.
- The transfer appears in the Treasury's ledger with the memo `PayMe P-12` and the transaction number PayMe logs.
- The Treasury allows a government key 30 transfers a minute. Past that, PayMe says how long to wait.
- Disbursements are not paid through the Treasury. They keep their Pay Command.

### When a payment doesn't go through

PayMe tells whoever pressed the button, privately. Nothing is retried for you.

| PayMe says | What happened | What to do |
|---|---|---|
| The Treasury refused to pay P-12: *reason* | Nothing was paid. The Payout is Open and unchanged | Fix the reason, then pay again. See the reasons below |
| The Treasury is limiting how often PayMe can pay | Nothing was paid | Wait as long as it says, then pay again |
| PayMe got no answer from the Treasury | The Treasury timed out or failed, so P-12 may or may not have been paid. It is now locked | See [Locked Payouts](#locked-payouts) |
| PayMe doesn't know the Minecraft UUID of … | The Employee was hired before PayMe recorded UUIDs and the lookup hasn't succeeded | Link the Employee again with their Minecraft Name, or use the Pay Command |
| The Employee's Minecraft Name has changed since P-12 was generated | The Payout names the old account | Press Generate Payouts to update it, then pay it |

Reasons the Treasury gives when it refuses:

| Reason | Meaning |
|---|---|
| `INSUFFICIENT_FUNDS` | The department account can't cover the Payout |
| `SPENDING_LIMIT_EXCEEDED` | The Payout is over the key's per-payment limit, or over what is left of its daily limit, which resets at midnight UTC |
| `AUTHORIZATION_REQUIRED` | The department account, or the player's, needs an in-game authorizer, so the API can't pay it. Use the Pay Command |
| `ACCOUNT_NOT_FOUND` | The Treasury has no personal account for that Minecraft UUID: the player has never joined, or the UUID is wrong. Or the department account is archived |
| `INVALID_BODY`, naming `fromAccountId` | The key is a business key. Use a government key |
| `TOKEN_EXPIRED`, `TOKEN_REVOKED`, `INVALID_TOKEN` | The key needs replacing. See [Give it to PayMe](#give-it-to-payme) |
| `KEY_OWNER_NO_ACCESS` | Whoever issued the key can no longer spend from the account |
| `FEATURE_DISABLED` | Staff have paused government API keys. Wait, or use the Pay Command |

### Locked Payouts

PayMe records each payment on the Payout before sending it. If the Treasury then gives no clear answer, the money may have moved without PayMe hearing of it, so the Payout is locked until that is settled ([ADR 0004](docs/adr/0004-treasury-payment-recorded-before-sending.md)). The lock is kept in the database, so it survives a restart. While a Payout is locked:

- Generate Payouts shows it unchanged. Anything owed since waits for the Employee's next Payout.
- Discard is refused, and its Pay Command is hidden so nobody pays it a second way.

There are two ways out:

- **Pay through Treasury** again. PayMe repeats the same transfer to the same player with the same key, and the Treasury, which keeps the key of every transfer, answers with the first one instead of paying twice. This is safe however much later you do it.
- **Mark paid**, once the Treasury shows the transfer went through. Look for the memo `PayMe P-12` in the department account's transactions, using the `accountId` that `/api/v1/auth/me` gives:

```sh
curl -sS -H "Authorization: Bearer $TREASURY_API_KEY" https://api.democracycraft.net/economy/api/v1/accounts/<account id>/transactions
```

A retry that the Treasury refuses unlocks the Payout only when the refusal shows the first transfer never happened: `INSUFFICIENT_FUNDS`, `SPENDING_LIMIT_EXCEEDED` or `AUTHORIZATION_REQUIRED`. Any other refusal, such as an expired key or a rate limit, comes before the Treasury looks for the first transfer and leaves the Payout locked: fix that and retry.

PayMe first paid through the Treasury's payroll, and a Payout locked back then can't be retried: a transfer wouldn't recognise the payroll payment's key and could pay twice, so PayMe refuses and says so. If the Treasury's payroll payments (`GET /api/v1/government/payroll/payments`) show it was paid, press Mark paid. If they don't, stop PayMe and unlock it in that server's database, `<DATA_DIR>/<server id>.db`:

```sql
UPDATE payouts SET treasury_key = NULL, treasury_player_uuid = NULL WHERE number = 12 AND state = 'open';
```

### Logs

PayMe logs every payment it attempts and the Treasury's answer, with the Payout, amount, Minecraft UUID, server, who pressed the button and the payment's key. The API key is never logged.

```text
INFO  - Treasury: paying P-12 of 1500.25 to 069a79f4-… on server 6996… for 6906…, key PayMe-transfer-P-12-r1-ee7c…
INFO  - Treasury: paid P-12 of 1500.25 to 069a79f4-… on server 6996… for 6906…, key PayMe-transfer-P-12-r1-ee7c…, transaction 48213
WARN  - Treasury: not paid P-12 …: {"outcome":"refused","error":{"code":"treasury-refused","number":12,"reason":"Source account has insufficient funds. (INSUFFICIENT_FUNDS)."},"rulesOutEarlier":true}
```

When PayMe got no clear answer, the line's `detail` holds the HTTP status and the start of the Treasury's reply, or the network error.

### Before the first real Payout

On a test server, add a Task with Rate `1`, hire yourself, request and approve it, generate the Payout and pay it through the Treasury. Then do the same for a Bedrock player, whose Minecraft Name starts with a dot: PayMe pays their Floodgate UUID. Check each arrived in-game and in the department account's transactions, as above.

## Discord setup

PayMe can be added to any number of servers. Each server's data is kept in its own database, and nothing is shared between servers. Leadership on a server is everyone with Discord's **Administrator** permission there.

- In the Discord developer portal, turn on the **Server Members** privileged intent.
- Invite the bot with these permissions: Manage Channels, Manage Roles, View Channels, Send Messages, Read Message History, Embed Links, Attach Files, Manage Messages, Pin Messages, Create Public Threads, Send Messages in Threads and Manage Threads. Discord refuses to let PayMe create a channel if its role lacks any of them, so PayMe logs the missing ones by name when it joins or starts. During initial setup its role must also have Administrator; remove it once every existing Employee Channel is linked.
- To bring in Employee Channels that already exist, give PayMe's role Administrator until they are all linked. Without it, a channel or category that hides it from PayMe's role, or denies it Manage Permissions, blocks linking, and PayMe names the missing permissions when you try. Linking an Employee later, after Administrator is removed, needs that access in their channel.
- PayMe does not create roles: each Job uses the Employee and manager roles your server already has. PayMe creates the Payment Review and Employees categories, #payouts and each Job's Review Channel itself, as soon as it joins a server.

### As a user app

PayMe can also be installed on a member's own Discord account, so they can request payment from any server or DM, including ones PayMe isn't in. Turn on **User Install** under Installation in the Discord developer portal, with the `applications.commands` scope. Installed that way, `/request`, **Request payment** and **Claim ticket** on a message, and **Request payment for** on a member work everywhere, and `/home-server` is added. The rest of PayMe stays inside its servers.

A request made outside a PayMe server goes to the user's **home server**: a PayMe server where the person the request is for is an Employee and the person filing is a member. With one such server, PayMe uses it. With several, PayMe asks once and remembers the choice, which `/home-server` changes. PayMe always uses the roles and permissions the user has in the home server, and posts the request there. In a PayMe server itself, requests stay in that server as before.

Each user's home server is kept in `data/app.db`, apart from every server's own database.

## Running it

You need Node 24 and pnpm 11. PayMe stores data in SQLite through `better-sqlite3`, a native module that pnpm builds on install.

```sh
pnpm install
```

PayMe needs no configuration file. Set the bot's token in the environment, either directly or in `src/.env.local`, which is gitignored:

| Variable | Required | Value |
|---|---|---|
| `DISCORD_TOKEN` | yes | The bot token |
| `TREASURY_API_KEY` | no | A government Treasury API key for the department account Employees are paid from. With it, Leadership can pay each Open Payout through the Treasury; without it, only with its Pay Command. It moves real money: see [Paying through the Treasury](#paying-through-the-treasury) |
| `DATA_DIR` | no | Where each server's database is kept, as `<server id>.db`, along with `app.db`. Defaults to `data` in the project root, and to `/data` in the Docker image |

The bot refuses to start without `DISCORD_TOKEN`. Database migrations run automatically for each server's database, the first time PayMe opens it after an update.

Before going back to a version of PayMe from before it could pay through the Treasury, settle every [locked Payout](#locked-payouts): that version doesn't know about the lock, and would show the Pay Command of a Payout that may already be paid.

```sh
pnpm watch:start   # development: rebuild and restart on change
pnpm build && pnpm start   # production
```

### With Docker

Every push to `main` and every version tag like `v1.2.0` publishes an image to the GitHub Container Registry, built for amd64 and arm64 after typecheck, lint and tests pass. Pull requests build the image without publishing it.

```sh
docker run -d --name payme --restart unless-stopped \
  -e DISCORD_TOKEN=your-token \
  -v payme-data:/data \
  ghcr.io/doc-infra/payme-bot:latest
```

Keep `/data` on a volume: it holds every server's database and `app.db`, so they survive new images. Back it up. PayMe only connects out, to Discord, to Mojang and GeyserMC to look up Minecraft UUIDs, and to the Treasury when it has a key, so the container needs no published port. Add `-e TREASURY_API_KEY=your-treasury-token` to [pay through the Treasury](#paying-through-the-treasury). The image runs as the unprivileged `node` user. Tags are `latest` for `main`, `1.2.0` and `1.2` for version tags, and `sha-<commit>` for every build. To build the image yourself, run `docker build -t payme .`.

If the package is private, which is the default for an organisation's images, log in before pulling with `docker login ghcr.io`, using a personal access token with the `read:packages` scope.

#### With Docker Compose

Save this as `compose.yaml`:

```yaml
services:
  payme:
    image: ghcr.io/doc-infra/payme-bot:latest
    restart: unless-stopped
    environment:
      DISCORD_TOKEN: ${DISCORD_TOKEN}
      TREASURY_API_KEY: ${TREASURY_API_KEY:-}   # optional
    volumes:
      - payme-data:/data

volumes:
  payme-data:
```

Put the token in a `.env` file next to it, which Compose reads for `${DISCORD_TOKEN}`. To [pay through the Treasury](#paying-through-the-treasury), add a `TREASURY_API_KEY=your-treasury-token` line to it. Keep that file out of version control.

```sh
echo 'DISCORD_TOKEN=your-token' > .env
docker compose up -d        # start
docker compose logs -f      # follow the logs, including missing-permission warnings
docker compose pull && docker compose up -d   # update to the newest image
```

To keep the databases in a folder you can see and back up, replace `payme-data:/data` with a path like `./data:/data`, and make that folder writable by the container's `node` user (user ID 1000), for example with `sudo chown 1000:1000 data`. Pin a tag like `ghcr.io/doc-infra/payme-bot:1.2.0` instead of `latest` to update only when you choose.

## Development

```sh
pnpm test        # Vitest
pnpm typecheck
pnpm lint        # Prettier check (pnpm format to fix)
```

Code layout:

- `src/core/` is the PayMe domain core and has no Discord imports. Each operation takes the acting member as plain data and returns an outcome describing the Discord effects to carry out, or a typed error.
- `src/storage/` holds the Drizzle schema (`schema.ts`), the queries built on it, and the versioned SQL migrations. A schema change needs both a new migration and a matching edit to `schema.ts`. Each server's database uses these; `app.ts` is the separate app-wide database of users' home servers.
- `src/discord/` contains the runner, which carries out effects in the right server, plus shared Discord helpers: `servers.ts` opens each server's database, `serverSetup.ts` prepares a server when PayMe starts or joins it, and the dashboard, Rates Channel, management forms and home servers each have their own module.
- `src/lib/` holds the clients for services outside Discord: `minecraft.ts` looks up Minecraft UUIDs, and `treasury.ts` is the Treasury's transfer API. The core reaches the Treasury only through the `Treasury` interface it defines, so tests pass a fake one.
- `src/commands/`, `src/interaction-handlers/` and `src/listeners/` are thin Sapphire pieces that call the core.

Tests in `tests/core/` exercise the core through its public operations against an in-memory database. Tests in `tests/lib/` run the outside clients against a fake `fetch`, so no test calls Mojang, GeyserMC or the Treasury. Tests in `tests/discord/` cover the parts of the Discord layer that need no connection: custom IDs, choosing a home server, and every form passing Discord's own limits. The rest of the Discord layer has no automated tests, so check it by hand on a test server.

GitHub Actions runs typecheck, lint and tests on every push and pull request, then builds the Docker image (see `.github/workflows/image.yml`).

Create new Sapphire pieces with the CLI, for example `pnpm sapphire generate slashcommand <name>`.

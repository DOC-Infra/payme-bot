# PayMe

Employees claim pay for completed Tasks by submitting evidence. Managers review the claims, and Leadership pays them out from the government commerce account: in-game, or through the Treasury.

## People

**Job**:
A line of work defined by Leadership. Each Job has its own Discord role for Employees and one or more Discord roles for its Managers.
_Avoid_: Department, position, team

**Employee**:
A server member who holds one or more Jobs, determined by their Discord roles. Employees complete Tasks and submit Payment Requests.
_Avoid_: Worker, user, member

**Minecraft Name**:
The in-game username an Employee is shown by. A Bedrock player's starts with a dot, like .Sam_7. Only Leadership sets or changes it, and PayMe looks up its Minecraft UUID each time.
_Avoid_: IGN, username, account

**Minecraft UUID**:
The ID of the Minecraft account an Employee is paid to, which stays the same when they change their Minecraft Name. PayMe looks it up from the Minecraft Name: through Mojang for Java players, and as the Floodgate UUID of their Xbox gamertag for Bedrock players.
_Avoid_: Player ID, account ID

**Employee Channel**:
A private channel for one Employee, created when they are hired or adopted when they are linked, and visible only to that Employee, the Managers of their Jobs, and Leadership. It holds that Employee's Requests Thread.
_Avoid_: DM, inbox, ticket

**Requests Thread**:
The single thread in an Employee Channel, started from a pinned message, that is the permanent record of all of that Employee's Payment Requests, their Evidence, every review outcome and every Payout.
_Avoid_: Log, history, request thread (one per request)

**Manager**:
A server member who manages one or more Jobs, determined by that Job's manager roles. Managers review Payment Requests for Tasks in Jobs that they manage and that the requesting Employee holds, can submit Payment Requests on behalf of Employees under those Jobs, which are Approved at once, and can view Payouts but not create or settle them. A Manager may not review their own Payment Request.
_Avoid_: Reviewer, approver, mod

**Leadership**:
The server members with Discord's Administrator permission on the server. Leadership is the same across all Jobs. Leadership defines Jobs, hires Employees, sets Minecraft Names, maintains the Rate Schedule and pays Employees for Approved Payment Requests. Leadership can also do everything a Manager can, for every Job, and when hired can request pay under any active Job, whether or not they hold it.
_Avoid_: Senior Manager, admin, payer, owner

**Auditor**:
A server member with the role Leadership picks as the Auditor role in PayMe's settings. Auditors can read, but not write in, every channel PayMe keeps: each Employee Channel and its Requests Thread, each Review Channel, and #payouts. Being an Auditor gives no power to review, request or pay. The Auditor role can't also be a Job's Employee or manager role.
_Avoid_: Observer, viewer, read-only role

## Work and pay

**Task**:
A predefined kind of work that an Employee can be paid for. A Task belongs to one or more Jobs and has one Rate. By default its Payment Requests need notes and a link or a file as Evidence; Leadership can waive either requirement per Task.
_Avoid_: Job, assignment, activity

**Rate**:
The amount paid for one completion of a Task, which may include cents. It is entered as a plain number like 1500 or 12.5 and shown in dollars like $1,500. The Rate that counts is the one in effect when the Payout is generated.
_Avoid_: Price, wage, fee

**Rate Schedule**:
The full list of Tasks and their current Rates, maintained by Leadership.
_Avoid_: Price list, catalog

**Rates Channel**:
A channel Leadership chooses where PayMe keeps every active Job's Tasks and Rates posted, updating them as they change, for Employees to read.
_Avoid_: Price channel, rate board

**Retired Task**:
A Task that can no longer be requested but still exists so that past Payment Requests can refer to it. Leadership can restore it, which makes it requestable again with the same name, Rate and Jobs.
_Avoid_: Deleted task, archived task

**Payment Request**:
An Employee's claim to be paid for exactly one completion of one Task under one Job, backed by Evidence. When the Task belongs to more than one of the Employee's Jobs, the Employee picks the Job the work was for, and only that Job's Managers review it. A Manager of one of the Employee's Jobs, or Leadership, can submit it on the Employee's behalf, which approves it at once; it still belongs to the Employee.
_Avoid_: Claim, submission, ticket, invoice

**Review Channel**:
A Job's channel where its Managers review Payment Requests. PayMe creates one for each Job in the Payment Review category. Each request appears there with a copy of its Evidence, so reviewers never need to open the Employee Channel.
_Avoid_: Queue, approvals channel

**DOC Ticket**:
A support ticket in the server's DOC ticketing system, identified by a 5-digit number. An Employee who helped with one claims it with a Payment Request for the DOC Ticket Assistance Task, and can claim each DOC Ticket only once unless that request was Denied or Withdrawn.
_Avoid_: Ticket on its own, when it could be confused with a Payment Request

**Evidence**:
Screenshots, links or notes attached to a Payment Request to show that the Task was completed.
_Avoid_: Proof, attachments

**Project**:
A piece of work for one Job that Leadership pays for with a Budget instead of per-Task Rates. Its Job's Managers give Shares of the Budget to Employees who hold or manage that Job, themselves included. A closed Project takes no more funding or Shares.
_Avoid_: Contract, campaign, bounty

**Budget**:
The total Leadership has funded a Project with. Leadership can add to it at any time, for example in each pay period while the Project runs. What has not been given as Shares yet stays available.
_Avoid_: Pool, fund, allowance

**Share**:
A fixed amount of a Project's Budget that a Manager gives one Employee. It is owed as soon as it is given and is paid in the Employee's next Payout. Until it is paid or locked in an Open Payout, the Project's Managers can change its amount or remove it, which returns the amount to the Budget.
_Avoid_: Allocation, cut, bonus

### Payment Request states

**Pending**:
The state of a Payment Request that is waiting for a Manager's review.

**Approved**:
The state of a Payment Request after a Manager accepts its Evidence, or from the start when a Manager or Leadership submitted it on the Employee's behalf. Approved requests are owed but not yet paid.

**Rejected**:
The state of a Payment Request that a Manager has sent back with a required reason saying what to change. The Employee can amend it and resubmit it, which returns it to Pending.
_Avoid_: Declined, returned

**Denied**:
A final state: a Manager has refused the Payment Request with a required reason, and it cannot be resubmitted.
_Avoid_: Rejected, cancelled

**Withdrawn**:
A final state: the Employee has retracted the Payment Request while it was Pending or Rejected.
_Avoid_: Cancelled, deleted

**Paid**:
A final state: the Payout that includes the Payment Request has been marked paid.

### Paying

**Home Server**:
The server a Payment Request made outside any server PayMe is installed in is filed in: one where the Employee is hired and the person filing is a member, picked by the user when several fit.
_Avoid_: Main server, default server

**Payout**:
A snapshot, taken when Leadership generates it, of one Employee's Approved Payment Requests together with their Rates, their unpaid Shares and the total at that moment. Until it is marked paid or discarded it is Open, and generating it again updates it in place, keeping its number, to hold everything the Employee is owed then at the Rates then. Nobody generates or is shown their own Payout, or can pay it through the Treasury: someone else in Leadership does. Marking it paid makes those requests Paid and those Shares paid. Discarding it leaves the requests Approved and the Shares owed.
_Avoid_: Batch, payroll, payment run

**Pay Command**:
The in-game command, in the form `/gov payout GovCommerce <to> <amount> [reason]`, that settles one Payout or one Disbursement. A Disbursement's reason is its Spending Category's name.
_Avoid_: Payment, transfer

**Treasury**:
DemocracyCraft's economy API. When PayMe has a Treasury API key, Leadership can pay an Open Payout through it instead of running its Pay Command: PayMe transfers the Payout's total from the department account of its key to the Employee's Minecraft UUID, which marks the Payout paid and records the Treasury's transaction. If the Treasury gives no answer, the Payout stays locked, with its Pay Command withheld, until a retry of the same payment is answered or Leadership marks it paid (ADR 0004).
_Avoid_: Bank, economy plugin

## Appropriation and spending

**Appropriation**:
The fixed amount the server is granted for one calendar month (UTC) by an authority outside PayMe. Leadership records it as an amount that applies from a given month onward, until they record another. Money not spent in a month lapses. PayMe compares Spend against it and warns, but never blocks a payment for going over it.
_Avoid_: Budget (that is a Project's funding), allowance, department budget

**Spend**:
The money that left the account in a month: Payouts by the date they were marked paid, and Paid Disbursements by the date they were paid. Voided Disbursements are not Spend.
_Avoid_: Expenditure, cost, outflow

**Committed**:
What would be paid if Leadership paid everything owed today: Open Payouts, unpaid Shares, Approved Payment Requests not in an Open Payout (an estimate, at current Rates) and Requested Disbursements. It belongs to no month.
_Avoid_: Pending spend, liabilities

**Reserved**:
Money funded into a Project's Budget that has not been given as Shares yet. Nobody is owed it, but Leadership has set it aside.
_Avoid_: Earmarked, held

**Spending Category**:
What money was spent on, used to compare Spend against the Appropriation. Each one may have a target share of the Appropriation, as a percentage or as a fixed amount a month, and lists the Jobs whose Employees and Managers may request Disbursements from it. **Employee Pay** is built in and holds every Payout and Share. A Retired Spending Category takes no new Disbursements but stays in history, and Leadership can restore it.
_Avoid_: Pool, fund, line item

**Unassigned**:
The part of a month's Appropriation that no Spending Category's target covers. Retiring a Spending Category clears its target from that month onward, so its share becomes Unassigned.
_Avoid_: Unallocated, remainder

**Disbursement**:
A one-off payment from a Spending Category to a recipient's Minecraft Name, labelled like D-12. Employees and Managers of the Category's Jobs, or Leadership, request it with a public card wherever the discussion about it happens. Leadership pays it with a Pay Command, never through the Treasury. Its amount is fixed when requested; to change it, the request is withdrawn and made again. Leadership can also record one already paid outside PayMe.
_Avoid_: Expenditure, grant (a grant is one kind of Disbursement), payout

### Disbursement states

**Requested**:
The state of a Disbursement waiting for Leadership to pay or decline it. It counts as Committed.

**Paid**:
Leadership has marked the Disbursement paid. It counts as Spend in the month it was paid.

**Declined**:
A final state: Leadership has refused the Disbursement with a required reason.
_Avoid_: Denied, rejected

**Withdrawn**:
A final state: the requester or Leadership has retracted the Disbursement while it was Requested.
_Avoid_: Cancelled

**Voided**:
A final state: Leadership has found a Paid Disbursement to be recorded wrongly and voided it with a required reason. It stays visible but is not Spend.
_Avoid_: Deleted, reversed

# 💰 Monthly category budgets

A budget is a monthly spending limit on one category in one currency. The Budgets page shows how much of each limit this month's spending has used, and the app emails the user the first time a budget goes over its limit in a month. A budget on a parent category counts every descendant category. Only spending counts. Income and refunds never reduce a budget's spent amount. The Free plan holds up to 3 budgets and Pro has no limit.

One budgets row stores the definition and the current month's state. One check computes the state, described in [Spending changes and the budget check](budget-check.md).

## 🧱 Data model

```mermaid
erDiagram
    USERS ||--o{ BUDGETS : user_id
    CATEGORIES ||--o{ BUDGETS : category_id
    CATEGORIES |o--o{ CATEGORIES : parent_id
    USERS {
        text id PK
    }
    CATEGORIES {
        text id PK
        text user_id FK
        text parent_id "descendants count toward the budget"
    }
    BUDGETS {
        text id PK
        text user_id FK
        text category_id FK
        text currency "3 capital letters, as accounts"
        int limit_minor "monthly limit, above 0"
        text month "YYYY-MM the state belongs to, null until the first check"
        int spent_minor "set by the check"
        bool over_budget_notification_sent "set by the check"
        timestamptz created_at
        timestamptz updated_at "set by create and a limit change"
        timestamptz checked_at "set by each check, empty until the first"
    }
```

BUDGETS belongs to a user and a category; USERS and CATEGORIES are existing entities.

- **currency**: three capital letters, typed like an account's currency, default PLN. Spent counts only transactions from accounts in this currency. A currency no account uses is allowed and shows 0 spent.
- **limit_minor**: the monthly limit in minor units, above 0, entered like a transaction amount. It is the only field a user can edit after creation; category and currency are fixed once the budget exists.
- **month**: the UTC month (YYYY-MM) the stored state belongs to. It is empty until the first check.
- **spent_minor**: the month's spending as the last check computed it. It is 0 until the first check.
- **over_budget_notification_sent**: the month's email has been queued, or skipped for a user with no email address. The check sets it once per month and clears it only when it moves the budget into a new month.
- **updated_at**: when the budget was created or its limit last changed.
- **checked_at**: when the last check took its lock. It is empty until the first check.
- A unique rule over user, category and currency allows one budget for each combination.
- A budget is **unchecked** while checked_at is empty or earlier than updated_at, which means its last save has not been checked yet.

Transactions carry an index on user, category and date that includes account and amount, which keeps the check's subtree sum at a few milliseconds for 100,000 transactions in a month.

## 📏 Rules

- **This month** is the UTC calendar month. Spent counts negative amounts dated in the current month, in the budget's category and all its descendants, from accounts in the budget's currency. Uncategorised spending counts toward no budget.
- **Over** means spent above the limit; spent equal to the limit is not over. **Near limit** means 10% or less of the limit is left.
- **One email per budget per month.** The flag stays set for the rest of the month when spent drops back under the limit, and no limit change clears it. Lowering a limit below what is spent sends the email from the check that follows the change.
- **Changes dated in a past month send no email.** A change dated in the current month is checked at once. A transaction dated in a later month counts toward that month, and can send its email, from that month's first instant, when a check runs for it.
- **Free plan:** creating a fourth budget is refused with the same error as a fourth account. After a downgrade, budgets beyond 3 keep working; only creating new ones is blocked.
- **Deleting a category** deletes its budgets and the budgets on every descendant category the delete removes. The category's delete dialog shows how many budgets the delete removes, in the same amber warning as the sub-category count. Reassigning its transactions to one of its own descendants is refused.

> [!note] Why a parent counts every depth
> Categories can nest to any depth, so a budget on a parent counts the whole subtree rather than one level of children.

## 🖥️ Budgets page

Budgets sits in the sidebar after Categories. The header names the current month.

![Budget cards on the Pro plan: on track, over budget, near limit](attachments/budgets-cards.png)

Each budget is a card: the category and currency, a status pill that reads on track, near limit or over budget, the amount spent of the limit, a bar, and what is left or how much it is over. The bar's length is the larger of limit and spent. A tick marks the limit. The spent part of the bar uses the app's accent colour, amber when the budget is near its limit. Spending past the limit continues as a striped red segment, so an overrun has a visible length.

![A card updating after its limit was lowered](attachments/budgets-updating.png)

An unchecked budget keeps its last values faded, with "Updating…" where the status pill goes; a new budget shows its limit faded the same way. While any budget on the page is unchecked, the page refetches every 3 seconds and stops when none is. Every tab that loads the budget shows the same state, because it comes from the budget's own timestamps.

![Two budgets whose stored month is last month show only their limit](attachments/budgets-old-month.png)

A budget whose stored month is not the current UTC month shows only its limit, so last month's numbers never appear under this month's header. That lasts from midnight UTC on the 1st until the budget's first check of the month: the next write that touches it, or the check at the month's first instant when transactions dated in that month were entered earlier.

![The Free plan's limit after trying to add a fourth budget](attachments/budgets-free-limit.png)

The add dialog asks for the category, the currency and the monthly limit; the edit dialog asks for the limit only. The currency field turns what is typed into capitals and stops at three letters. Deleting asks for confirmation. On the Free plan, the page shows a red banner while the budget count is at the limit, before anyone presses Create. Pressing Create for a fourth budget also shows red text in the dialog. The page's add button stays enabled at the limit. The dialog shows one error at a time: a failed validation first, otherwise the server's refusal, as on the Accounts page. A save or a delete that fails outright shows "Something went wrong. Try again." in the dialog. A delete never gets a refusal, so deleting a budget that is already gone succeeds.
![The page with no budgets](attachments/budgets-empty.png)

The page also has a loading state and an error banner when budgets fail to load. Changes made on other pages show on the Budgets page the next time it loads.

## ✉️ The over-budget email

The email is plain text, like the app's other emails, and English only.

- Subject: "You went over your <category> budget — Finance Tracker".
- Body: one sentence naming the category and month, then the limit, spent and the amount over on three lines in the budget's currency, then "See your budgets: <link>".

The email contains the values the check read when it set the flag. A user with no email address gets no email; an unverified address gets it. Emails keep going out during the 14-day account-deletion grace period.

## 🛡️ Compliance

Budgets are user data. The hard delete that runs 14 days after a deletion request removes the user's budgets and every queue task carrying the user's id, in the same transaction as the rest of the user's rows. The data export writes budgets to its JSON and to a CSV of their own; queue tasks stay out of it. The hourly compliance sweep runs the queue's cleanup, which deletes finished tasks after 30 days. A task whose user was deleted finds nothing and completes.

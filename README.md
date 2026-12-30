# Banking Backend

A small banking API: sign up, open accounts and send money between them.

There is no live version. It runs on your own machine.

## What it does

- Register and log in. Passwords are hashed, and sign-in uses a token that lasts one hour.
- Open one or more accounts.
- Send money from your own account to any other account. Both people are sent an email once the Gmail settings are filled in.

| Request | Body | Needs sign-in |
|---|---|---|
| `POST /api/auth/register` | `name`, `email`, `password` | No |
| `POST /api/auth/login` | `email`, `password` | No |
| `POST /api/accounts` | none | Yes |
| `POST /api/transactions` | `fromAccount`, `toAccount`, `amount`, `idempotencyKey` | Yes |

Register and login return a token. Send it as `Authorization: Bearer <token>`. It is also set as a cookie.

## How it works

Built with Node.js, Express 5 and MongoDB (Mongoose).

- **Balance:** no balance is stored. Each transfer writes one debit and one credit to a ledger, and the balance is the sum of an account's entries. The Mongoose models refuse update and delete calls on ledger entries.
- **Ownership:** only the owner of an account can send money from it.
- **All or nothing:** the balance check, the transfer and both ledger entries share one database transaction.
- **Transfers sent together:** each transfer first updates the sender's account. Two transfers from one account then conflict, and the second runs again with the new balance.
- **Repeated requests:** each transfer carries an `idempotencyKey`. Sending the same key again does not move the money twice.

The transfer code is in `src/controller/tranaction.controller.js`.

## How to run it

You need Node.js and Docker. MongoDB must run as a replica set, because database transactions need one.

1. Start MongoDB, wait a few seconds, then turn on the replica set:

   ```sh
   docker run -d --name bank-db -p 127.0.0.1:27017:27017 mongo:7 --replSet rs0
   docker exec bank-db mongosh --quiet --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]})'
   ```

2. Copy the settings file and change `JWT_SECRET`:

   ```sh
   cp .env.example .env
   ```

   The email settings can stay empty. Emails then fail, the error is logged, and everything else works.

3. Install and start:

   ```sh
   npm ci
   npm start
   ```

The API is at `http://localhost:3000`.

## Tests

```sh
npm test
```

There are 6 tests. Five need no database. They cover account ownership, reused keys, the balance check and emails. The sixth sends five transfers at once to a real MongoDB and checks that the account cannot overspend. It is skipped unless you set `TEST_MONGODB_URI`:

```sh
TEST_MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' npm test
```

It creates its own database and drops it at the end.

## Known limits

- There is no way to add money through the API. A new account starts at 0, so a first credit must be put in the ledger by hand.
- There is no route to list accounts, see a balance or see past transfers.
- Some bad input, such as a negative amount, a wrong account id or a short password, is refused with a 500 error instead of a clear 400 message.
- If the same key is sent several times at the same moment, the money moves once, but the other requests get a 500 error.
- Amounts are stored as ordinary decimal numbers, so very small rounding errors are possible.
- There is no limit on login attempts.
- The tests replace the mail service, so sending through a real Gmail account is not tested.

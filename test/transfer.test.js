// Runs without a database or an email account: the model methods and the
// mail transport are replaced, while the real routes and sign-in check run.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');

process.env.JWT_SECRET = 'test-only-value';
mock.method(nodemailer, 'createTransport', () => ({
    verify() {},
    sendMail: async () => ({ messageId: 'test' })
}));

const app = require('../src/app');
const userModel = require('../src/Models/user.model');
const accountModel = require('../src/Models/account.model');
const ledgerModel = require('../src/Models/ledger.model');
const transactionModel = require('../src/Models/transaction.model');

const owner = new userModel({ name: 'Owner', email: 'owner@example.com' });
const stranger = new userModel({ name: 'Stranger', email: 'stranger@example.com' });
const ownerAccount = new accountModel({ user: owner._id });
const strangerAccount = new accountModel({ user: stranger._id });

let server;
let startSession;
let findTransaction;

before(async () => {
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
});

after(() => server.close());

beforeEach(() => {
    mock.method(userModel, 'findById', async (id) =>
        [owner, stranger].find((user) => user._id.equals(id)) || null);
    mock.method(accountModel, 'findById', async ({ _id }) =>
        [ownerAccount, strangerAccount].find((account) => account._id.equals(_id)) || null);
    mock.method(ledgerModel, 'aggregate', async () => [{ balance: 100 }]);
    findTransaction = mock.method(transactionModel, 'findOne', async () => null);
    startSession = mock.method(mongoose, 'startSession', async () => {
        throw new Error('A transfer was started');
    });
});

function transfer(user, amount) {
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);
    return fetch(`http://127.0.0.1:${server.address().port}/api/transactions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
            fromAccount: ownerAccount._id,
            toAccount: strangerAccount._id,
            amount,
            idempotencyKey: 'key-1'
        })
    });
}

test("a user cannot send money from someone else's account", async () => {
    const response = await transfer(stranger, 40);
    assert.equal(response.status, 403);
    assert.equal(startSession.mock.callCount(), 0);
});

test("a user cannot read someone else's transfer by reusing its key", async () => {
    findTransaction.mock.mockImplementation(async () => ({ status: 'completed', amount: 40 }));
    const response = await transfer(stranger, 40);
    assert.equal(response.status, 403);
    assert.equal((await response.json()).transaction, undefined);
});

test('the owner passes the ownership check and reaches the balance check', async () => {
    const response = await transfer(owner, 101);
    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /Insufficient balance/);
});

// Runs without a database or an email account: the model methods and the
// mail transport are replaced, while the real routes and sign-in check run.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');

process.env.JWT_SECRET = 'test-only-value';
const sendMail = mock.fn(async () => ({ messageId: 'test' }));
mock.method(nodemailer, 'createTransport', () => ({ verify() {}, sendMail }));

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
    sendMail.mock.resetCalls();
    sendMail.mock.mockImplementation(async () => ({ messageId: 'test' }));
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

function transfer(user, amount, changes = {}) {
    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET);
    return fetch(`http://127.0.0.1:${server.address().port}/api/transactions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
            fromAccount: ownerAccount._id,
            toAccount: strangerAccount._id,
            amount,
            idempotencyKey: 'key-1',
            ...changes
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
    const session = allowTransfer();
    const response = await transfer(owner, 101);
    assert.equal(response.status, 400);
    assert.equal(session.abortTransaction.mock.callCount(), 1);
    assert.equal(ledgerModel.create.mock.callCount(), 0);
    assert.match((await response.json()).message, /Insufficient balance/);
});

function allowTransfer() {
    const session = {
        withTransaction: mock.fn(async (work) => work()),
        abortTransaction: mock.fn(async () => {}),
        endSession: mock.fn(async () => {})
    };
    startSession.mock.mockImplementation(async () => session);
    mock.method(accountModel, 'updateOne', async () => ({ modifiedCount: 1 }));
    mock.method(transactionModel, 'create', async ([data]) => {
        const transaction = new transactionModel(data);
        transaction.save = async () => transaction;
        return [transaction];
    });
    mock.method(ledgerModel, 'create', async ([entry]) => [entry]);
    return session;
}

test('a finished transfer returns 201 and emails the sender and the receiver', async () => {
    const session = allowTransfer();
    const response = await transfer(owner, 40);
    assert.equal(response.status, 201);
    assert.equal(session.withTransaction.mock.callCount(), 1);
    assert.equal(ledgerModel.create.mock.callCount(), 2);
    assert.deepEqual(
        sendMail.mock.calls.map(({ arguments: [mail] }) => [mail.to, mail.subject]),
        [[owner.email, 'Transaction Completed'], [stranger.email, 'Transaction Received']]
    );
});

test('a transfer still returns 201 when the email cannot be sent', async () => {
    allowTransfer();
    sendMail.mock.mockImplementation(async () => { throw new Error('Mail server is down'); });
    const response = await transfer(owner, 40);
    assert.equal(response.status, 201);
});

test("a key used by another account's transfer does not reveal that transfer", async () => {
    findTransaction.mock.mockImplementation(async () => new transactionModel({
        fromAccount: ownerAccount._id, toAccount: strangerAccount._id, amount: 40, status: 'completed'
    }));
    const response = await transfer(stranger, 5, {
        fromAccount: strangerAccount._id, toAccount: ownerAccount._id
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).transaction, undefined);
});

test('bad transfer input gets a 400 and never reaches the database', async () => {
    const badInput = [
        { idempotencyKey: { $ne: null } },
        { amount: -5 },
        { amount: '5' },
        { fromAccount: 'nope' },
        { toAccount: { $ne: null } }
    ];
    for (const changes of badInput) {
        const response = await transfer(owner, 5, changes);
        assert.equal(response.status, 400, JSON.stringify(changes));
        assert.equal(typeof (await response.json()).message, 'string');
    }
    assert.equal(accountModel.findById.mock.callCount(), 0);
    assert.equal(findTransaction.mock.callCount(), 0);
});

test('an unexpected error gets a 500 without internal details', async () => {
    startSession.mock.mockImplementation(async () => { throw new Error('secret detail'); });
    const response = await transfer(owner, 5);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: 'Something went wrong' });
});

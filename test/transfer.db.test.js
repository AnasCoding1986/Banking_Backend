// Needs a real MongoDB replica set, because it checks what the database does
// when transfers arrive together. Skipped unless TEST_MONGODB_URI is set.
// It creates its own database with a random name and drops only that one.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');

const uri = process.env.TEST_MONGODB_URI;
const skip = uri ? false : 'TEST_MONGODB_URI is not set';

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

let server;

before(async () => {
    if (skip) return;
    await mongoose.connect(uri, { dbName: `banking_test_${new mongoose.Types.ObjectId()}` });
    await Promise.all([userModel, accountModel, ledgerModel, transactionModel].map((model) => model.init()));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
});

after(async () => {
    if (skip) return;
    server.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

test('transfers sent together cannot spend more than the balance', { skip }, async () => {
    const sender = await userModel.create({ name: 'Sender', email: 'sender@example.com', password: 'secret1' });
    const receiver = await userModel.create({ name: 'Receiver', email: 'receiver@example.com', password: 'secret1' });
    const from = await accountModel.create({ user: sender._id });
    const to = await accountModel.create({ user: receiver._id });
    await ledgerModel.create({
        account: from._id, amount: 100, type: 'credit', transaction: new mongoose.Types.ObjectId()
    });

    const token = jwt.sign({ id: sender._id }, process.env.JWT_SECRET);
    const responses = await Promise.all([1, 2, 3, 4, 5].map((number) =>
        fetch(`http://127.0.0.1:${server.address().port}/api/transactions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({ fromAccount: from._id, toAccount: to._id, amount: 60, idempotencyKey: `key-${number}` })
        })));

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 400, 400, 400, 400]);
    assert.equal(await from.getBalance(), 40);
    assert.equal(await to.getBalance(), 60);
    assert.equal(await transactionModel.countDocuments(), 1);
});

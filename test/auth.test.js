// Runs without a database: every request here is refused before one is needed.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');

mock.method(nodemailer, 'createTransport', () => ({ verify() {}, sendMail: async () => ({}) }));

const app = require('../src/app');
const userModel = require('../src/Models/user.model');

let server;

before(async () => {
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
});

after(() => server.close());

function post(path, body) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body
    });
}

test('login refuses a database operator in place of an email', async () => {
    const findOne = mock.method(userModel, 'findOne', () => { throw new Error('The database was asked'); });
    const response = await post('login', JSON.stringify({ email: { $gt: '' }, password: 'secret1' }));
    assert.equal(response.status, 400);
    assert.equal(findOne.mock.callCount(), 0);
});

test('a short password gets a 400 that says why', async () => {
    mock.method(userModel, 'findOne', async () => null);
    const response = await post('register', JSON.stringify({ name: 'A', email: 'a@example.com', password: 'abc' }));
    assert.equal(response.status, 400);
    assert.match((await response.json()).message, /at least 6 characters/);
});

test('a missing or broken body gets a 400', async () => {
    assert.equal((await post('register')).status, 400);
    assert.equal((await post('login', '{')).status, 400);
});

test('a body that is too large keeps its 413 status', async () => {
    const response = await post('login', JSON.stringify({ email: 'a'.repeat(200000) }));
    assert.equal(response.status, 413);
});

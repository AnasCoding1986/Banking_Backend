const transactionModel = require('../Models/transaction.model');
const ledgerModel = require('../Models/ledger.model');
const accountModel = require('../Models/account.model');
const userModel = require('../Models/user.model');
const emailService = require('../services/email.service');
const mongoose = require('mongoose');

// Controller for creating a new transaction
/*
create a new transaction
10 steps
1. Validate request
2. Validate idempotency Key
3. Check Account Status
4. Derive Sender Balace from ledger
5. Craete Transaction with pending status
6. Create Debit Entry in Ledger
7. Create Credit Entry in Ledger
8. Update Transaction Status to Completed
9. Commit MongoDB Session
10. Sending Email Notification to User
*/

async function createTransactionController(req, res) {
    const { fromAccount, toAccount, amount, idempotencyKey } = req.body || {};
    if (!fromAccount || !toAccount || !amount || !idempotencyKey) {
        return res.status(400).json({ message: 'From account, to account, amount, and idempotency key are required' });
    }
    if (![fromAccount, toAccount].every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) {
        return res.status(400).json({ message: 'From account and to account must be valid account ids' });
    }
    if (typeof amount !== 'number' || amount < 0.01) {
        return res.status(400).json({ message: 'Amount must be a number of at least 0.01' });
    }
    // An object here could carry a MongoDB operator such as $ne and match someone else's transfer
    if (typeof idempotencyKey !== 'string') {
        return res.status(400).json({ message: 'Idempotency key must be text' });
    }
    const fromAccountData = await accountModel.findById({
        _id: fromAccount
    });
    const toAccountData = await accountModel.findById({
        _id: toAccount
    });
    if (!fromAccountData || !toAccountData) {
        return res.status(404).json({ message: 'From account or to account not found' });
    }

    // Only the owner can send money from an account
    if (!fromAccountData.user.equals(req.user._id)) {
        return res.status(403).json({ message: 'You can only send money from your own account' });
    }

    const isTransactionExist = await transactionModel.findOne({
        idempotencyKey: idempotencyKey
    });

    // A key that belongs to another account's transfer must not reveal that transfer
    if (isTransactionExist && !isTransactionExist.fromAccount.equals(fromAccountData._id)) {
        return res.status(409).json({ message: 'This idempotency key is already used' });
    }

    if (isTransactionExist) {
        if (isTransactionExist.status === 'pending') {
            return res.status(409).json({ message: 'Transaction is already in progress' });
        } 

        if (isTransactionExist.status === 'completed') {
            return res.status(200).json({ message: 'Transaction already completed', transaction: isTransactionExist });
        }

        if (isTransactionExist.status === 'failed') {
            return res.status(409).json({ message: 'Transaction has already failed' });
        }

        if (isTransactionExist.status === 'reversed') {
            return res.status(409).json({ message: 'Transaction has already been reversed' });
        }
    }

    // Check account status
    if (fromAccountData.status !== 'active' || toAccountData.status !== 'active') {
        return res.status(400).json({ message: 'From account or to account is not active' });
    }

    // Look up the receiver before any money moves, so an error here cannot follow a finished transfer
    const receiver = await userModel.findById(toAccountData.user);

    // The balance check and the ledger entries share one database transaction.
    // Every transfer first updates the sender's account, so two transfers from the
    // same account conflict: the second one runs again and sees the new balance.
    let transaction = null;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            transaction = null;
            await accountModel.updateOne({ _id: fromAccount }, { $inc: { transferCount: 1 } }, { session });

            const senderBalance = await fromAccountData.getBalance(session);
            if (senderBalance < amount) {
                await session.abortTransaction();
                return;
            }

            const [newTransaction] = await transactionModel.create([{
                fromAccount,
                toAccount,
                amount,
                idempotencyKey,
                status: 'pending'
            }], { session });

            await ledgerModel.create([{
                account: fromAccount,
                amount,
                transaction: newTransaction._id,
                type: 'debit'
            }], { session });

            await ledgerModel.create([{
                account: toAccount,
                amount,
                transaction: newTransaction._id,
                type: 'credit'
            }], { session });

            newTransaction.status = 'completed';
            await newTransaction.save({ session });
            transaction = newTransaction;
        });
    } finally {
        await session.endSession();
    }

    if (!transaction) {
        return res.status(400).json({ message: 'Insufficient balance in from account' });
    }

    // Email both people. sendEmail logs its own errors, so a mail failure does not fail the transfer
    await emailService.sendTransactionEmail(req.user.email, req.user.name, amount, toAccount);
    if (receiver) {
        await emailService.sendTransactionReceivedEmail(receiver.email, receiver.name, amount, fromAccount);
    }

    return res.status(201).json({ message: 'Transaction completed successfully', transaction });
}

module.exports = { createTransactionController };
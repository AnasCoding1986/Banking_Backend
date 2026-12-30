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
    const { fromAccount, toAccount, amount, idempotencyKey } = req.body;
    if (!fromAccount || !toAccount || !amount || !idempotencyKey) {
        return res.status(400).json({ message: 'From account, to account, amount, and idempotency key are required' });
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

    // Derive sender balance from ledger
    const senderBalance = await fromAccountData.getBalance();
    if (senderBalance < amount) {
        return res.status(400).json({ message: 'Insufficient balance in from account' });
    }

    // Look up the receiver before any money moves, so an error here cannot follow a finished transfer
    const receiver = await userModel.findById(toAccountData.user);

    // Create transaction with pending status
    const session = await mongoose.startSession();
    session.startTransaction();

    const transaction = await transactionModel.create([{
        fromAccount,
        toAccount,
        amount,
        idempotencyKey,
        status: 'pending'
    }], { session });

    const debitLedgerEntry = await ledgerModel.create([{
        account: fromAccount,
        amount,
        transaction: transaction[0]._id,
        type: 'debit'
    }], { session });

    const creditLedgerEntry = await ledgerModel.create([{
        account: toAccount,
        amount,
        transaction: transaction[0]._id,
        type: 'credit'
    }], { session });

    transaction[0].status = 'completed';
    await transaction[0].save({ session });

    await session.commitTransaction();
    session.endSession();

    // Email both people. sendEmail logs its own errors, so a mail failure does not fail the transfer
    await emailService.sendTransactionEmail(req.user.email, req.user.name, amount, toAccount);
    if (receiver) {
        await emailService.sendTransactionReceivedEmail(receiver.email, receiver.name, amount, fromAccount);
    }

    return res.status(201).json({ message: 'Transaction completed successfully', transaction: transaction[0] });
}

module.exports = { createTransactionController };
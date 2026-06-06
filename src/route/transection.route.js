const express = require('express');
const authMiddleware = require('../middlewire/auth.middlewire');
const transactionController = require('../controller/tranaction.controller');

const transectionRouter = express.Router();

transectionRouter.post('/', authMiddleware.authMiddleware, transactionController.createTransactionController);


module.exports = transectionRouter;
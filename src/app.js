const express = require('express');
const cookies = require('cookie-parser');

// Initialize Express app
const app = express();

// Middleware
app.use(express.json());
app.use(cookies());

// Import routes
const authRoutes = require('./route/auth.route');
const accountRoutes = require('./route/account.route');
const transactionRoutes = require('./route/transection.route');

// Use routes
app.use('/api/auth', authRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/transactions', transactionRoutes);

module.exports = app;
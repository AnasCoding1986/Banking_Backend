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
const { errorMiddleware } = require('./middlewire/error.middlewire');

// Use routes
app.use('/api/auth', authRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/transactions', transactionRoutes);

// Must come after the routes
app.use(errorMiddleware);

module.exports = app;
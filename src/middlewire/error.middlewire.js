// Last stop for every error: a clear message for the caller, details only in the log
function errorMiddleware(error, req, res, next) {
    if (res.headersSent) {
        return next(error);
    }
    if (error.name === 'ValidationError') {
        const messages = Object.values(error.errors).map((item) => item.message);
        return res.status(400).json({ message: messages.join('. ') });
    }
    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'Request body is not valid JSON' });
    }
    // Express sets a 4xx status on requests it refuses itself, such as a body that is too large
    if (error.status >= 400 && error.status < 500) {
        return res.status(error.status).json({ message: 'Request could not be read' });
    }
    // The unique index refused a second document with the same email or key
    if (error.code === 11000) {
        return res.status(409).json({ message: 'This email or idempotency key is already used' });
    }
    console.error(error);
    return res.status(500).json({ message: 'Something went wrong' });
}

module.exports = { errorMiddleware };

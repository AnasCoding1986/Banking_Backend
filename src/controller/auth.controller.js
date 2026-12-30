const userModel = require('../Models/user.model');
const jwt = require('jsonwebtoken');
const emailServices = require('../services/email.service');

async function userRegisterController(req, res) {
    const { email, name, password } = req.body || {};
    if (!email || !name || !password) {
        return res.status(400).json({ message: 'Email, name, and password are required' });
    }
    // An object here could carry a MongoDB operator such as $ne
    if ([email, name, password].some((value) => typeof value !== 'string')) {
        return res.status(400).json({ message: 'Email, name, and password must be text' });
    }

    const isUserExist = await userModel.findOne({ 
        email: email
    });

    if (isUserExist) {
        return res.status(422).json({ message: 'Email already exists' });
    }

    const newUser = await userModel.create({
        email,
        name,
        password
    });

    const token = jwt.sign({ id: newUser._id }, process.env.JWT_SECRET, { expiresIn: '1h' });

    res.cookie('token', token, { httpOnly: true });

    res.status(201).json(
        {user: {
            id: newUser._id,
            email: newUser.email,
            name: newUser.name
        },
        token}
    );

    await emailServices.sendRegistrationEmail(newUser.email, newUser.name);
}

async function userLoginController(req, res) {
    const { email, password } = req.body || {};

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
    }
    if (typeof email !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ message: 'Email and password must be text' });
    }

    const user = await userModel.findOne({ email }).select("+password");

    if (!user) {
        return res.status(401).json({ message: 'Invalid email or password' });
    }

    const isMatch = await user.comparePassword(password);

    if (!isMatch) {
        return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });

    res.cookie('token', token, { httpOnly: true });

    res.status(200).json({
        user: {
            id: user._id,
            email: user.email,
            name: user.name
        },
        token
    });
}

module.exports = {
        userRegisterController,
        userLoginController
    };
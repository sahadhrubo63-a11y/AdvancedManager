import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// লোকাল .env থাকলে লোড করবে; Render-এ Environment Variables সরাসরি কাজ করবে
dotenv.config({ path: path.join(__dirname, '.env') });

// server.js যে ফোল্ডারে আছে সেখানে index.html থাকলে সেটিই rootDir, নাহলে এক ধাপ ওপরে চেক করবে
const rootDir = fs.existsSync(path.join(__dirname, 'index.html'))
    ? __dirname
    : path.join(__dirname, '..');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' })); // বড় ডাটা বা ছবি হ্যান্ডেল করার জন্য

// রুট ডিরেক্টরি থেকে স্ট্যাটিক ফাইল সার্ভ করার জন্য
app.use(express.static(rootDir));

// রুট (/) হিট করলে index.html দেখানোর জন্য
app.get('/', (req, res) => {
    res.sendFile(path.join(rootDir, 'index.html'));
});

app.get('/user.html', (req, res) => {
    res.sendFile(path.join(rootDir, 'user.html'));
});

app.get('/index.html', (req, res) => {
    res.sendFile(path.join(rootDir, 'index.html'));
});

// MongoDB কানেকশন (MongoDB Atlas অথবা লোকাল URI)
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://localhost:27017/advanced_manager";

mongoose.set('bufferCommands', false);
mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 3000 })
    .then(() => console.log('✅ MongoDB Connected Successfully!'))
    .catch(err => console.warn('⚠️ MongoDB not connected — using in-memory fallback:', err.message));

const isDbConnected = () => mongoose.connection.readyState === 1;
const inMemoryUsers = [];

// ইউজার এবং রেজিস্ট্রেশনের জন্য Mongoose স্কিমা ও মডেল
const UserSchema = new mongoose.Schema({
    id: String,
    fullName: String,
    requestedUsername: String,
    phone: String,
    email: { type: String, unique: true },
    dob: String,
    age: String,
    nationality: String,
    district: String,
    homeAddress: String,
    permAddress: String,
    companyName: String,
    category: String,
    shopAddress: String,
    tradeLicenseName: String,
    businessLogoName: String,
    nidOrPassportName: String,
    photoUrl: String,
    status: { type: String, default: 'pending' }, // pending, approved, rejected, delisted
    assignedUsername: String,
    assignedPassword: String,
    submittedAt: String,
    userStatus: { type: String, default: 'Active' },
    lastActiveTime: String,
    softwareViews: { type: Number, default: 1 },

    // POS এর নিজস্ব ডাটা
    inventory: { type: Array, default: [] },
    statements: { type: Array, default: [] },
    vouchers: { type: Array, default: [] },
    documents: { type: Array, default: [] },
    address: String,
    helpline: String,
    dp: String
});

const User = mongoose.model('User', UserSchema);

// ১. নতুন ইউজার রেজিস্ট্রেশন API (User Portal থেকে)
app.post('/api/register', async (req, res, next) => {
    try {
        const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
        if (!email) {
            return res.status(400).json({ success: false, message: 'Valid email is required!' });
        }

        const safePayload = {};
        for (const [k, v] of Object.entries(req.body || {})) {
            if (!k.startsWith('$') && !k.includes('.')) safePayload[k] = v;
        }
        safePayload.email = email;

        if (!isDbConnected()) {
            const existing = inMemoryUsers.find(u => u.email === email);
            if (existing) {
                return res.status(400).json({ success: false, message: 'Email already registered!' });
            }
            inMemoryUsers.unshift({
                status: 'pending',
                userStatus: 'Active',
                softwareViews: 1,
                inventory: [],
                statements: [],
                vouchers: [],
                documents: [],
                ...safePayload
            });
            return res.status(201).json({ success: true, message: 'Registration submitted successfully!' });
        }

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ success: false, message: 'Email already registered!' });
        }
        const newUser = new User(safePayload);
        await newUser.save();
        res.status(201).json({ success: true, message: 'Registration submitted successfully!' });
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ২. সব রেজিস্ট্রেশন রিকোয়েস্ট দেখার API (Admin Panel এর জন্য)
app.get('/api/users', async (req, res, next) => {
    try {
        if (!isDbConnected()) {
            return res.json({ success: true, users: inMemoryUsers });
        }
        const users = await User.find().sort({ _id: -1 });
        res.json({ success: true, users });
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ৩. ইউজার স্ট্যাটাস আপডেট বা এপ্রুভ করার API (Admin Action)
app.put('/api/users/:id', async (req, res, next) => {
    try {
        const userId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
        if (!userId) return res.status(400).json({ success: false, message: 'Invalid user ID' });

        const allowedUpdate = {};
        const allowedKeys = ['assignedUsername', 'assignedPassword', 'status', 'userStatus'];
        for (const key of allowedKeys) {
            if (typeof req.body?.[key] === 'string') {
                allowedUpdate[key] = req.body[key].trim();
            }
        }

        if (!isDbConnected()) {
            const idx = inMemoryUsers.findIndex(u => u.id === userId);
            if (idx === -1) return res.json({ success: true, updatedUser: null });
            inMemoryUsers[idx] = { ...inMemoryUsers[idx], ...allowedUpdate };
            return res.json({ success: true, updatedUser: inMemoryUsers[idx] });
        }
        const updatedUser = await User.findOneAndUpdate(
            { id: userId },
            { $set: allowedUpdate },
            { new: true }
        );
        res.json({ success: true, updatedUser });
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ৪. ইউজার ডিলিট করার API
app.delete('/api/users/:id', async (req, res, next) => {
    try {
        if (!isDbConnected()) {
            const idx = inMemoryUsers.findIndex(u => u.id === req.params.id);
            if (idx !== -1) inMemoryUsers.splice(idx, 1);
            return res.json({ success: true, message: 'User deleted successfully!' });
        }
        await User.findOneAndDelete({ id: req.params.id });
        res.json({ success: true, message: 'User deleted successfully!' });
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ৫. POS লগইন API (Index Portal এর জন্য)
app.post('/api/login', async (req, res, next) => {
    try {
        const username = typeof req.body?.username === 'string' ? req.body.username : '';
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Username and password are required!' });
        }

        if (!isDbConnected()) {
            const user = inMemoryUsers.find(u =>
                u.assignedUsername === username &&
                u.assignedPassword === password &&
                u.status === 'approved' &&
                u.userStatus === 'Active'
            );
            if (user) {
                return res.json({ success: true, user });
            }
            return res.status(401).json({ success: false, message: 'Invalid credentials or account not approved!' });
        }

        const user = await User.findOne({
            assignedUsername: username,
            assignedPassword: password,
            status: 'approved',
            userStatus: 'Active'
        });

        if (user) {
            res.json({ success: true, user });
        } else {
            res.status(401).json({ success: false, message: 'Invalid credentials or account not approved!' });
        }
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ৬. ইউজারদের ইনভেন্টরি, স্টেটমেন্ট বা প্রোডাক্ট আপডেট সেভ করার API
app.put('/api/user-data/:username', async (req, res, next) => {
    try {
        const targetUsername = typeof req.params.username === 'string' ? req.params.username : '';
        if (!targetUsername) return res.status(400).json({ success: false, message: 'Invalid username' });

        const profilePatch = {
            ...(typeof req.body.companyName === 'string' ? { companyName: req.body.companyName } : {}),
            ...(Array.isArray(req.body.inventory) ? { inventory: req.body.inventory } : {}),
            ...(Array.isArray(req.body.statements) ? { statements: req.body.statements } : {}),
            ...(Array.isArray(req.body.vouchers) ? { vouchers: req.body.vouchers } : {}),
            ...(Array.isArray(req.body.documents) ? { documents: req.body.documents } : {}),
            ...(typeof req.body.address === 'string' ? { address: req.body.address } : {}),
            ...(typeof req.body.helpline === 'string' ? { helpline: req.body.helpline } : {}),
            ...(typeof req.body.dp === 'string' ? { dp: req.body.dp, photoUrl: req.body.dp || undefined } : {})
        };
        if (profilePatch.photoUrl === undefined) delete profilePatch.photoUrl;

        if (!isDbConnected()) {
            const idx = inMemoryUsers.findIndex(u => u.assignedUsername === targetUsername);
            if (idx === -1) return res.json({ success: true, updatedUser: null });
            inMemoryUsers[idx] = {
                ...inMemoryUsers[idx],
                ...profilePatch
            };
            return res.json({ success: true, updatedUser: inMemoryUsers[idx] });
        }

        const updatedUser = await User.findOneAndUpdate(
            { assignedUsername: targetUsername },
            { $set: profilePatch },
            { new: true }
        );
        res.json({ success: true, updatedUser });
    } catch (error) {
        if (error.name === 'MongooseError' || error.name === 'MongoNetworkError') return next(error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Mongoose offline error fallback middleware
app.use((err, req, res, next) => {
    if (err.name === 'MongooseError' || err.name === 'MongoNetworkError' || (err.message && err.message.includes('buffering timed out'))) {
        console.warn('[AI Studio] Database offline — returning mock empty response');
        if (req.method === 'GET') {
            return res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
        }
        return res.status(503).json({ error: 'Service temporarily unavailable (database offline)' });
    }
    next(err);
});

// সার্ভার লিসেনিং
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Server is running on port ${PORT}`);
    console.log(`👉 http://0.0.0.0:${PORT}/index.html`);
    console.log(`👉 http://0.0.0.0:${PORT}/user.html`);
});

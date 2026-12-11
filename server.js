import express from 'express';
import dotenv from 'dotenv';
import { firebaseApi } from './lib/firebase-api.js';

dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '2mb' }));
app.use('/api', (req, res) => firebaseApi(req, res));
app.use(express.static('./'));
app.listen(PORT, () => console.log(`Innovae Digital disponível em http://localhost:${PORT}`));

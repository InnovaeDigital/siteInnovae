import { firebaseApi } from '../lib/firebase-api.js';

// Diagnóstico da disponibilidade do backend: GET /api/health
export default async function handler(req, res) {
  return firebaseApi(req, res);
}

import { firebaseApi } from '../../lib/firebase-api.js';

// Rota explícita para o checkout: POST /api/payment/create
export default async function handler(req, res) {
  return firebaseApi(req, res);
}

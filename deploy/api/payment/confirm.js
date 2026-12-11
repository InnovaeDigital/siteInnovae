import { firebaseApi } from '../../lib/firebase-api.js';

// Rota explícita para validar o retorno do checkout: POST /api/payment/confirm
export default async function handler(req, res) {
  return firebaseApi(req, res);
}

import { firebaseApi } from '../lib/firebase-api.js';

// Webhook público da InfinitePay: POST /api/payment-webhook
export default async function handler(req, res) {
  return firebaseApi(req, res);
}

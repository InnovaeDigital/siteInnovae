import { firebaseApi } from '../lib/firebase-api.js';

export default async function handler(req, res) {
  return firebaseApi(req, res);
}

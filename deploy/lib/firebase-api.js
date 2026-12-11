import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID, createSign } from 'node:crypto';

let firebaseApp;
let db;
let auth;

function getFirebase() {
  if (db && auth) return { db, auth };
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON não está configurada no ambiente do servidor.');
  let serviceAccount;
  try {
    serviceAccount = JSON.parse(raw);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON não contém um JSON válido.');
  }
  firebaseApp = getApps().length
    ? getApp()
    : initializeApp({ credential: cert(serviceAccount) });
  db = getFirestore(firebaseApp);
  auth = getAuth(firebaseApp);
  return { db, auth };
}


let monitoringTokenCache = { token: '', expiresAt: 0 };

function base64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

async function getMonitoringAccessToken(serviceAccount) {
  if (monitoringTokenCache.token && monitoringTokenCache.expiresAt > Date.now() + 60000) return monitoringTokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const header = base64url({ alg: 'RS256', typ: 'JWT' });
  const claims = base64url({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/monitoring.read',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600
  });
  const unsigned = `${header}.${claims}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned); signer.end();
  const assertion = `${unsigned}.${signer.sign(serviceAccount.private_key, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) throw new Error(payload.error_description || payload.error || 'Não foi possível autenticar no Cloud Monitoring.');
  monitoringTokenCache = { token: payload.access_token, expiresAt: Date.now() + Number(payload.expires_in || 3600) * 1000 };
  return payload.access_token;
}

async function queryMonitoringMetric(projectId, token, metricName, startTime, endTime, aligner, alignmentSeconds, resourceType = 'firestore.googleapis.com/Database', resourceFilter = 'resource.labels.database_id = \"(default)\"') {
  const filter = `metric.type = \"${metricName}\" AND resource.type = \"${resourceType}\" AND ${resourceFilter}`;
  const params = new URLSearchParams({
    filter,
    'interval.startTime': startTime,
    'interval.endTime': endTime,
    'aggregation.alignmentPeriod': `${alignmentSeconds}s`,
    'aggregation.perSeriesAligner': aligner,
    view: 'FULL'
  });
  const response = await fetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries?${params}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || `Cloud Monitoring respondeu ${response.status}.`);
    error.code = response.status; throw error;
  }
  return Array.isArray(payload.timeSeries) ? payload.timeSeries : [];
}

function metricValue(series, mode = 'sum') {
  let total = 0;
  for (const item of series) {
    const points = Array.isArray(item.points) ? item.points : [];
    for (const point of points) {
      const value = point.value || {};
      const raw = value.int64Value ?? value.doubleValue ?? value.distributionValue?.count ?? 0;
      const number = Number(raw);
      if (Number.isFinite(number)) total = mode === 'max' ? Math.max(total, number) : total + number;
    }
  }
  return total;
}

async function getFirestoreMonitoring(serviceAccount) {
  const projectId = serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID || 'innovaesystem';
  const token = await getMonitoringAccessToken(serviceAccount);
  const end = new Date();
  const storageStart = new Date(end.getTime() - 15 * 60 * 1000);
  const dayStart = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const databaseFilter = `resource.labels.project_id = \"${projectId}\" AND resource.labels.database_id = \"(default)\"`;
  const [storageSeries, readsSeries, writesSeries, deletesSeries] = await Promise.all([
    queryMonitoringMetric(projectId, token, 'firestore.googleapis.com/storage/data_and_index_storage_bytes', storageStart.toISOString(), end.toISOString(), 'ALIGN_MAX', 60, 'firestore.googleapis.com/Database', databaseFilter),
    queryMonitoringMetric(projectId, token, 'firestore.googleapis.com/document/read_ops_count', dayStart.toISOString(), end.toISOString(), 'ALIGN_SUM', 60, 'firestore.googleapis.com/Database', databaseFilter),
    queryMonitoringMetric(projectId, token, 'firestore.googleapis.com/document/write_ops_count', dayStart.toISOString(), end.toISOString(), 'ALIGN_SUM', 60, 'firestore.googleapis.com/Database', databaseFilter),
    queryMonitoringMetric(projectId, token, 'firestore.googleapis.com/document/delete_ops_count', dayStart.toISOString(), end.toISOString(), 'ALIGN_SUM', 60, 'firestore.googleapis.com/Database', databaseFilter)
  ]);
  if (!storageSeries.length) throw new Error('As métricas de armazenamento do Firestore ainda não foram publicadas pelo Cloud Monitoring.');
  const storageBytes = metricValue(storageSeries, 'max');
  return {
    available: true, projectId, storageBytes, storageMiB: storageBytes / (1024 * 1024),
    storageGiB: storageBytes / (1024 ** 3), storageLimitBytes: 1024 ** 3,
    storagePercentage: Math.min(100, storageBytes / (1024 ** 3) * 100),
    reads24h: metricValue(readsSeries), writes24h: metricValue(writesSeries), deletes24h: metricValue(deletesSeries),
    readLimitDaily: 50000, writeLimitDaily: 20000, deleteLimitDaily: 20000,
    updatedAt: new Date().toISOString(), source: 'Cloud Monitoring', note: 'Métricas do Google Cloud; pode haver atraso de alguns minutos.'
  };
}

function send(res, status, payload) {
  if (typeof res.status === 'function' && typeof res.json === 'function') return res.status(status).json(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(payload));
}

function getHeader(req, name) {
  if (typeof req.get === 'function') return req.get(name) || '';
  const headers = req.headers || {};
  return headers[name.toLowerCase()] || headers[name] || '';
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

async function getProfile(uid) {
  const { db, auth } = getFirebase();
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  if (snap.exists) return { uid, ...snap.data() };

  const user = await auth.getUser(uid);
  const ownerEmail = String(process.env.OWNER_EMAIL || 'davidpt62@gmail.com').trim().toLowerCase();
  if ((user.email || '').toLowerCase() === ownerEmail) {
    const profile = {
      ...(snap.exists ? snap.data() : {}),
      email: ownerEmail,
      displayName: 'David P. Tomé',
      role: 'owner',
      active: true,
      createdAt: snap.exists ? (snap.data().createdAt || new Date().toISOString()) : new Date().toISOString()
    };
    // Garante que o cadastro antigo não mantenha e-mail/nome/perfil desatualizados.
    await ref.set(profile, { merge: true });
    return { uid, ...profile };
  }
  if (snap.exists) return { uid, ...snap.data() };
  return null;
}

async function requireUser(req, allowedRoles = ['owner', 'operator']) {
  const { auth } = getFirebase();
  const header = getHeader(req, 'authorization');
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const error = new Error('Faça login para continuar.');
    error.status = 401;
    throw error;
  }
  let decoded;
  try { decoded = await auth.verifyIdToken(match[1]); }
  catch {
    const error = new Error('Sua sessão expirou. Entre novamente.');
    error.status = 401;
    throw error;
  }
  const profile = await getProfile(decoded.uid);
  if (!profile || profile.active === false || !allowedRoles.includes(profile.role)) {
    const error = new Error('Você não tem permissão para executar esta ação.');
    error.status = 403;
    throw error;
  }
  return profile;
}

function quoteData(data, existing = {}) {
  const { id, _id, ...clean } = data || {};
  return {
    ...existing,
    ...clean,
    dataCriacao: existing.dataCriacao || clean.dataCriacao || new Date().toISOString(),
    dataAtualizacao: new Date().toISOString()
  };
}

async function listUsers() {
  const { db, auth } = getFirebase();
  const ownerEmail = String(process.env.OWNER_EMAIL || 'davidpt62@gmail.com').trim().toLowerCase();
  let owner = null;
  try {
    owner = await auth.getUserByEmail(ownerEmail);
    await getProfile(owner.uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }

  // O usuário solicitou a remoção do acesso antigo. Só executa a limpeza
  // depois de confirmar que a conta proprietária nova existe e é diferente.
  const legacyOwnerEmail = 'david@innovae.com';
  if (owner && owner.email?.toLowerCase() === ownerEmail && ownerEmail !== legacyOwnerEmail) {
    try {
      const legacyUser = await auth.getUserByEmail(legacyOwnerEmail);
      if (legacyUser.uid !== owner.uid) {
        await db.collection('users').doc(legacyUser.uid).delete().catch(() => {});
        await auth.deleteUser(legacyUser.uid);
      }
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
      // Se o usuário Auth já não existe, remove somente eventual perfil residual.
      const staleProfiles = await db.collection('users').where('email', '==', legacyOwnerEmail).get();
      if (!staleProfiles.empty) {
        const batch = db.batch();
        staleProfiles.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
      }
    }
  }

  const snap = await db.collection('users').where('active', '==', true).get();
  const unique = new Map();
  snap.docs.forEach((doc) => {
    const user = doc.data();
    const email = String(user.email || '').trim().toLowerCase();
    if (!email || email === legacyOwnerEmail) return;
    unique.set(email, { uid: doc.id, email, displayName: user.displayName, role: user.role });
  });
  return [...unique.values()].sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : String(a.displayName || a.email).localeCompare(String(b.displayName || b.email), 'pt-BR')));
}


function publicBaseUrl(req) {
  const configured = String(process.env.APP_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  const forwardedProto = String(getHeader(req, 'x-forwarded-proto') || 'https').split(',')[0].trim();
  const forwardedHost = String(getHeader(req, 'x-forwarded-host') || getHeader(req, 'host') || '').split(',')[0].trim();
  if (!forwardedHost) throw new Error('Não foi possível identificar o domínio público do site. Configure APP_BASE_URL na Vercel.');
  return `${forwardedProto}://${forwardedHost}`;
}

function quoteTotalCents(quote) {
  const raw = Number(quote?.total);
  if (!Number.isFinite(raw) || raw <= 0) throw new Error('O orçamento não possui um valor final válido.');
  return Math.round(raw * 100);
}

async function infinitePayRequest(endpoint, payload) {
  const apiKey = String(process.env.INFINITEPAY_API_KEY || '').trim();
  if (!apiKey) throw new Error('INFINITEPAY_API_KEY não está configurada na Vercel.');
  if (!apiKey.startsWith('inchk_')) {
    throw new Error('A variável INFINITEPAY_API_KEY não parece ser uma chave do Checkout Integrado. Ela deve começar com inchk_. Confira a chave criada nas configurações do Checkout da InfinitePay.');
  }
  const response = await fetch(`https://api.checkout.infinitepay.io/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey },
    body: JSON.stringify(payload)
  });
  const raw = await response.text();
  let result = {};
  try { result = raw ? JSON.parse(raw) : {}; } catch { result = { rawMessage: raw.slice(0, 500) }; }
  if (!response.ok) {
    const message = result?.message || result?.error || result?.detail || result?.rawMessage || `InfinitePay respondeu HTTP ${response.status}.`;
    const error = new Error(`InfinitePay (${response.status}): ${message}`);
    error.status = response.status >= 400 && response.status < 500 ? 400 : 502;
    throw error;
  }
  return result;
}

async function confirmInfinitePayPayment({ db, quoteId, orderNsu, transactionNsu, slug }) {
  if (!quoteId || !orderNsu || !transactionNsu || !slug) {
    const error = new Error('Dados insuficientes para validar o pagamento.'); error.status = 400; throw error;
  }
  const ref = db.collection('quotes').doc(String(quoteId));
  const snap = await ref.get();
  if (!snap.exists) { const error = new Error('Orçamento não encontrado.'); error.status = 404; throw error; }
  const quote = snap.data();
  const payment = quote.payment || {};
  if (payment.status === 'paid' && payment.transactionNsu === transactionNsu) return { paid: true, paidAt: payment.paidAt || quote.project?.paidAt || null, captureMethod: payment.captureMethod || 'unknown', alreadyConfirmed: true };
  if (payment.orderNsu !== orderNsu) { const error = new Error('A cobrança não corresponde a este orçamento.'); error.status = 400; throw error; }
  const handle = String(process.env.INFINITEPAY_HANDLE || '').trim().replace(/^\$/, '');
  if (!handle) throw new Error('INFINITEPAY_HANDLE não está configurada na Vercel.');
  const checked = await infinitePayRequest('payment_check', {
    handle,
    order_nsu: orderNsu,
    transaction_nsu: transactionNsu,
    slug
  });
  const expectedCents = Number(payment.amountCents || quoteTotalCents(quote));
  if (checked?.success !== true || checked?.paid !== true) {
    return { paid: false, message: 'A InfinitePay ainda não confirmou o pagamento.' };
  }
  if (Number(checked.amount) !== expectedCents) {
    const error = new Error('O valor confirmado não corresponde ao valor deste orçamento. O status não foi alterado.'); error.status = 409; throw error;
  }
  const paidAt = new Date().toISOString();
  const project = { ...(quote.project || {}), paymentStatus: 'paid', paidAt };
  await ref.set({
    project,
    payment: {
      ...payment,
      status: 'paid',
      transactionNsu,
      invoiceSlug: slug,
      captureMethod: checked.capture_method || 'unknown',
      amountCents: expectedCents,
      paidAmountCents: Number(checked.paid_amount || checked.amount || expectedCents),
      paidAt,
      provider: 'infinitepay'
    },
    dataAtualizacao: paidAt
  }, { merge: true });
  return { paid: true, paidAt, captureMethod: checked.capture_method || 'unknown' };
}

export async function firebaseApi(req, res) {
  try {
    const { db, auth } = getFirebase();
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '') || '/';
    const method = String(req.method || 'GET').toUpperCase();
    const body = await readBody(req);


    if (method === 'POST' && path === '/payment/create') {
      const quoteId = String(body.quoteId || '').trim();
      if (!quoteId) return send(res, 400, { erro: 'Orçamento não informado.' });
      const ref = db.collection('quotes').doc(quoteId);
      const snap = await ref.get();
      if (!snap.exists) return send(res, 404, { erro: 'Orçamento não encontrado.' });
      const quote = snap.data();
      if (quote.payment?.status === 'paid' || quote.project?.paymentStatus === 'paid') {
        return send(res, 409, { erro: 'Este orçamento já está pago.' });
      }
      const amountCents = quoteTotalCents(quote);
      if (amountCents < 100) return send(res, 400, { erro: 'O pagamento mínimo da InfinitePay é R$ 1,00.' });
      const baseUrl = publicBaseUrl(req);
      const existing = quote.payment || {};
      if (existing.status === 'pending' && existing.amountCents === amountCents && existing.checkoutUrl && existing.orderNsu) {
        return send(res, 200, { url: existing.checkoutUrl, orderNsu: existing.orderNsu, reused: true });
      }
      const orderNsu = `inv-${quoteId.slice(0, 18)}-${randomUUID().slice(0, 8)}`;
      const handle = String(process.env.INFINITEPAY_HANDLE || '').trim().replace(/^\$/, '');
      if (!handle) throw new Error('INFINITEPAY_HANDLE não está configurada na Vercel.');
      const result = await infinitePayRequest('links', {
        // A handle explícita ajuda a identificar a conta; a InfinitePay exige
        // que ela pertença à mesma conta da API Key enviada no cabeçalho.
        handle,
        items: [{ quantity: 1, price: amountCents, description: `Serviços Innovae Digital - orçamento ${quoteId}` }],
        order_nsu: orderNsu,
        redirect_url: `${baseUrl}/cliente.html?orcamento=${encodeURIComponent(quoteId)}`,
        webhook_url: `${baseUrl}/api/payment-webhook`,
        options: { single_payment: true, payment_methods_enabled: ['pix', 'credit_card'] }
      });
      const checkoutUrl = String(result?.url || result?.checkout_url || '').trim();
      if (!checkoutUrl || !/^https:\/\//i.test(checkoutUrl)) throw new Error('A InfinitePay não retornou um link de checkout válido.');
      await ref.set({
        payment: { provider: 'infinitepay', status: 'pending', orderNsu, checkoutUrl, amountCents, createdAt: new Date().toISOString() }
      }, { merge: true });
      return send(res, 200, { url: checkoutUrl, orderNsu });
    }

    if (method === 'POST' && path === '/payment-webhook') {
      const orderNsu = String(body.order_nsu || '').trim();
      const transactionNsu = String(body.transaction_nsu || '').trim();
      const slug = String(body.invoice_slug || body.slug || '').trim();
      if (!orderNsu || !transactionNsu || !slug) return send(res, 400, { erro: 'Evento de pagamento incompleto.' });
      const match = await db.collection('quotes').where('payment.orderNsu', '==', orderNsu).limit(1).get();
      if (match.empty) return send(res, 200, { received: true, ignored: true });
      const doc = match.docs[0];
      const result = await confirmInfinitePayPayment({ db, quoteId: doc.id, orderNsu, transactionNsu, slug });
      return send(res, 200, { received: true, ...result });
    }

    if (method === 'POST' && path === '/payment/confirm') {
      const quoteId = String(body.quoteId || '').trim();
      const orderNsu = String(body.order_nsu || '').trim();
      const transactionNsu = String(body.transaction_nsu || '').trim();
      const slug = String(body.slug || '').trim();
      const result = await confirmInfinitePayPayment({ db, quoteId, orderNsu, transactionNsu, slug });
      return send(res, 200, result);
    }

    if (method === 'GET' && path === '/health') {
      await db.collection('quotes').limit(1).get();
      return send(res, 200, { status: 'OK', storage: 'firebase-firestore', projectId: process.env.FIREBASE_PROJECT_ID || 'innovaesystem', timestamp: new Date().toISOString() });
    }

    if (method === 'GET' && path === '/users') return send(res, 200, await listUsers());

    if (method === 'GET' && path === '/me') {
      const profile = await requireUser(req);
      return send(res, 200, profile);
    }

    if (path === '/users' && method === 'POST') {
      const requester = await requireUser(req, ['owner']);
      const displayName = String(body.displayName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!displayName || !email || password.length < 6) return send(res, 400, { erro: 'Informe nome, e-mail válido e senha com pelo menos 6 caracteres.' });
      if (email === String(process.env.OWNER_EMAIL || 'davidpt62@gmail.com').toLowerCase()) return send(res, 409, { erro: 'O e-mail do proprietário já está reservado.' });
      const created = await auth.createUser({ email, password, displayName, disabled: false });
      const profile = { email, displayName, role: 'operator', active: true, createdAt: new Date().toISOString(), createdBy: requester.uid };
      await db.collection('users').doc(created.uid).set(profile);
      return send(res, 201, { uid: created.uid, ...profile });
    }

    if (path === '/users' && method === 'DELETE') {
      await requireUser(req, ['owner']);
      const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
      if (!email) return send(res, 400, { erro: 'Informe o e-mail do usuário.' });
      const ownerEmail = String(process.env.OWNER_EMAIL || 'davidpt62@gmail.com').toLowerCase();
      if (email === ownerEmail) return send(res, 403, { erro: 'O acesso do proprietário principal não pode ser removido por aqui.' });
      let target;
      try { target = await auth.getUserByEmail(email); }
      catch (error) { if (error.code === 'auth/user-not-found') return send(res, 200, { deleted: false }); throw error; }
      await db.collection('users').doc(target.uid).delete();
      await auth.deleteUser(target.uid);
      return send(res, 200, { deleted: true });
    }

    if (method === 'GET' && path === '/orcamentos' && url.searchParams.has('id')) {
      const id = String(url.searchParams.get('id') || '').trim();
      if (!id) return send(res, 400, { erro: 'Orçamento não informado.' });
      const snap = await db.collection('quotes').doc(id).get();
      if (!snap.exists) return send(res, 404, { erro: 'Orçamento não encontrado.' });
      return send(res, 200, { id: snap.id, ...snap.data() });
    }

    if (path === '/orcamentos' && method === 'GET') {
      await requireUser(req);
      const snap = await db.collection('quotes').orderBy('dataCriacao', 'desc').get();
      return send(res, 200, snap.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
    }

    if (path === '/orcamentos' && method === 'POST') {
      await requireUser(req);
      const id = randomUUID();
      const quote = quoteData(body);
      quote.id = id;
      quote.status = quote.status || 'rascunho';
      await db.collection('quotes').doc(id).set(quote);
      return send(res, 201, { mensagem: 'Orçamento criado com sucesso.', id });
    }

    if (path === '/orcamentos' && method === 'PUT') {
      await requireUser(req);
      const id = String(url.searchParams.get('id') || '').trim();
      if (!id) return send(res, 400, { erro: 'Orçamento não informado.' });
      const ref = db.collection('quotes').doc(id);
      const snap = await ref.get();
      if (!snap.exists) return send(res, 404, { erro: 'Orçamento não encontrado.' });
      await ref.set(quoteData(body, snap.data()), { merge: true });
      return send(res, 200, { mensagem: 'Orçamento atualizado com sucesso.' });
    }

    if (path === '/orcamentos' && method === 'DELETE') {
      await requireUser(req);
      const id = String(url.searchParams.get('id') || '').trim();
      if (!id) return send(res, 400, { erro: 'Orçamento não informado.' });
      const ref = db.collection('quotes').doc(id);
      const snap = await ref.get();
      if (!snap.exists) return send(res, 200, { deleted: false });
      await ref.delete();
      return send(res, 200, { mensagem: 'Orçamento removido.', deleted: true });
    }

    if (path === '/materials' && method === 'GET') {
      await requireUser(req);
      const snap = await db.collection('settings').doc('materials').get();
      return send(res, 200, snap.exists && Array.isArray(snap.data().items) ? snap.data().items : []);
    }

    if (path === '/materials' && method === 'PUT') {
      await requireUser(req);
      const items = Array.isArray(body.items) ? [...new Set(body.items.map((item) => String(item).trim()).filter(Boolean))] : [];
      await db.collection('settings').doc('materials').set({ items, updatedAt: new Date().toISOString() }, { merge: true });
      return send(res, 200, { items });
    }

    if (path === '/stats' && method === 'GET') {
      await requireUser(req, ['owner']);
      let serviceAccount;
      try { serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}'); }
      catch { serviceAccount = {}; }
      try {
        const monitoring = await getFirestoreMonitoring(serviceAccount);
        return send(res, 200, monitoring);
      } catch (error) {
        console.warn('Cloud Monitoring indisponível:', error.message);
        return send(res, 200, {
          available: false, projectId: serviceAccount.project_id || 'innovaesystem',
          storageBytes: null, storagePercentage: null, reads24h: null, writes24h: null, deletes24h: null,
          storageLimitBytes: 1024 ** 3, readLimitDaily: 50000, writeLimitDaily: 20000, deleteLimitDaily: 20000,
          updatedAt: new Date().toISOString(), source: 'Cloud Monitoring',
          serviceAccountEmail: serviceAccount.client_email || null,
          requiredRole: 'roles/monitoring.viewer',
          monitoringApi: 'monitoring.googleapis.com',
          error: error.code === 403 || /permission|disabled|not been used/i.test(error.message)
            ? `Permissão do Google Cloud negada. Habilite a Cloud Monitoring API e conceda Monitoring Viewer (roles/monitoring.viewer) à conta de serviço indicada abaixo. Detalhe: ${error.message}`
            : `Cloud Monitoring ainda não retornou as métricas. Detalhe: ${error.message}`
        });
      }
    }

    if (path === '/export-all' && method === 'GET') {
      await requireUser(req);
      const [quotes, users, materials] = await Promise.all([db.collection('quotes').get(), db.collection('users').get(), db.collection('settings').doc('materials').get()]);
      return send(res, 200, { timestamp: new Date().toISOString(), quotes: quotes.docs.map((d) => ({ id: d.id, ...d.data() })), users: users.docs.map((d) => ({ uid: d.id, ...d.data() })), materials: materials.exists ? materials.data().items || [] : [] });
    }

    if (path === '/clear-all' && method === 'DELETE') {
      await requireUser(req, ['owner']);
      const quotes = await db.collection('quotes').get();
      const batch = db.batch();
      quotes.docs.forEach((doc) => batch.delete(doc.ref));
      batch.delete(db.collection('settings').doc('materials'));
      await batch.commit();
      return send(res, 200, { deleted: true, message: 'Orçamentos e materiais removidos. Usuários preservados.' });
    }

    return send(res, 404, { erro: 'Rota não encontrada.' });
  } catch (error) {
    console.error('Firebase API error:', error);
    return send(res, error.status || (error.code === 'auth/email-already-exists' ? 409 : 500), { erro: error.message || 'Erro interno.' });
  }
}

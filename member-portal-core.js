// Pure validation, authentication, and data-scoping helpers for GLPROJECT Member / Client Portal.
// Kept framework-free so all registration, login, and privacy isolation rules can be unit-tested.

export function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\s+/g, '');
}

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '').trim();
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('0')) return '+62' + digits.slice(1);
  if (digits.startsWith('62')) return '+' + digits;
  return digits;
}

export function validateMemberRegistration(input, existingMembers = []) {
  const username = normalizeUsername(input?.username);
  const email = normalizeEmail(input?.email);
  const companyName = String(input?.companyName || '').trim();
  const phone = String(input?.phone || '').trim();
  const password = String(input?.password || '');

  if (username.length < 3 || username.length > 40 || !/^[a-z0-9._-]+$/.test(username)) {
    return {
      ok: false,
      error: 'Username minimal 3 karakter (hanya huruf, angka, titik, underscore, atau strip).',
    };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    return { ok: false, error: 'Mohon masukkan alamat email yang valid.' };
  }
  if (companyName.length < 2 || companyName.length > 120) {
    return { ok: false, error: 'Nama perusahaan atau nama pribadi wajib diisi (minimal 2 karakter).' };
  }
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 8 || phoneDigits.length > 18) {
    return { ok: false, error: 'Nomor telepon / WhatsApp wajib diisi dengan format yang valid.' };
  }
  if (password.length < 4 || password.length > 100) {
    return { ok: false, error: 'Password minimal 4 karakter.' };
  }

  const list = Array.isArray(existingMembers) ? existingMembers : [];
  const dupUsername = list.some((m) => normalizeUsername(m?.username) === username);
  if (dupUsername) {
    return { ok: false, error: 'Username sudah terdaftar. Silakan pilih username lain.' };
  }
  const dupEmail = list.some((m) => normalizeEmail(m?.email) === email);
  if (dupEmail) {
    return { ok: false, error: 'Email sudah terdaftar. Silakan masuk dengan akun Anda.' };
  }

  return {
    ok: true,
    member: {
      id: input?.id || `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      username,
      email,
      companyName,
      phone: normalizePhone(phone),
      password,
      status: 'Aktif',
      registeredAt: input?.registeredAt || new Date().toISOString(),
    },
  };
}

export function authenticateMember(identifier, password, members = []) {
  const idClean = String(identifier || '').trim().toLowerCase();
  const pass = String(password || '');
  if (!idClean || !pass) {
    return { ok: false, error: 'Masukkan username/email dan password Anda.' };
  }

  const list = Array.isArray(members) ? members : [];
  const match = list.find(
    (m) =>
      normalizeUsername(m?.username) === idClean ||
      normalizeEmail(m?.email) === idClean
  );

  if (!match || String(match.password || '') !== pass) {
    return { ok: false, error: 'Username/email atau password member tidak cocok.' };
  }
  if (match.status === 'Nonaktif') {
    return { ok: false, error: 'Akun member Anda sedang dinonaktifkan oleh admin.' };
  }

  return { ok: true, member: match };
}

export function getMemberScopedData(memberId, events = [], invoices = []) {
  if (!memberId) {
    return { events: [], invoices: [] };
  }
  const safeEvents = Array.isArray(events) ? events : [];
  const safeInvoices = Array.isArray(invoices) ? invoices : [];

  const memberEvents = safeEvents
    .filter((ev) => ev && ev.memberId === memberId)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  // STRICT: Members ONLY see invoices & quotations explicitly verified & sent by Admin!
  const memberInvoices = safeInvoices
    .filter((inv) => inv && inv.memberId === memberId && inv.verifiedForMember === true)
    .sort((a, b) => String(b.eventDate || '').localeCompare(String(a.eventDate || '')));

  return {
    events: memberEvents,
    invoices: memberInvoices,
  };
}

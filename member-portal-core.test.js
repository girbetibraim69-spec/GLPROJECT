import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePhone,
  validateMemberRegistration,
  authenticateMember,
  getMemberScopedData,
} from './member-portal-core.js';

test('validateMemberRegistration enforces required fields, formats phone, and blocks duplicates', () => {
  const badUsername = validateMemberRegistration({
    username: 'a',
    email: 'a@b.com',
    companyName: 'PT Maju',
    phone: '081234567890',
    password: 'secret',
  });
  assert.equal(badUsername.ok, false);

  const valid = validateMemberRegistration({
    id: 'mem_1',
    username: 'Client_Maju',
    email: 'INFO@PTMAJU.COM',
    companyName: 'PT Maju Bersama',
    phone: '0812-3456-7890',
    password: 'pass123',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.member.username, 'client_maju');
  assert.equal(valid.member.email, 'info@ptmaju.com');
  assert.equal(valid.member.phone, '+6281234567890');
  assert.equal(valid.member.status, 'Aktif');

  const dupUser = validateMemberRegistration(
    {
      username: 'client_maju',
      email: 'other@ptmaju.com',
      companyName: 'Other',
      phone: '081299998888',
      password: 'pass123',
    },
    [valid.member]
  );
  assert.equal(dupUser.ok, false);

  const dupEmail = validateMemberRegistration(
    {
      username: 'other_user',
      email: 'info@ptmaju.com',
      companyName: 'Other',
      phone: '081299998888',
      password: 'pass123',
    },
    [valid.member]
  );
  assert.equal(dupEmail.ok, false);
  assert.equal(normalizePhone('62811223344'), '+62811223344');
});

test('authenticateMember supports username or email login and blocks inactive accounts', () => {
  const members = [
    { id: 'mem_1', username: 'budi_event', email: 'budi@corp.id', companyName: 'PT Budi', phone: '+62812345678', password: 'rahasia', status: 'Aktif' },
    { id: 'mem_2', username: 'nonaktif', email: 'off@corp.id', companyName: 'Off', phone: '+62812345679', password: 'rahasia', status: 'Nonaktif' },
  ];

  assert.equal(authenticateMember('budi_event', 'rahasia', members).ok, true);
  assert.equal(authenticateMember('BUDI@CORP.ID', 'rahasia', members).ok, true);
  assert.equal(authenticateMember('budi_event', 'wrong', members).ok, false);
  assert.equal(authenticateMember('nonaktif', 'rahasia', members).ok, false);
});

test('getMemberScopedData isolates bookings and returns ONLY admin-verified invoices for that member', () => {
  const events = [
    { id: 'ev_1', name: 'Event Budi', date: '2026-12-20', memberId: 'mem_1' },
    { id: 'ev_2', name: 'Event Lain', date: '2026-12-21', memberId: 'mem_2' },
    { id: 'ev_3', name: 'Event Umum', date: '2026-12-22', memberId: '' },
  ];
  const invoices = [
    { id: 'inv_1', number: 'INV-01', eventDate: '2026-12-20', memberId: 'mem_1', verifiedForMember: true },
    { id: 'inv_2', number: 'INV-02-DRAFT', eventDate: '2026-12-21', memberId: 'mem_1', verifiedForMember: false },
    { id: 'inv_3', number: 'QUO-03', eventDate: '2026-12-22', memberId: 'mem_1', verifiedForMember: true },
    { id: 'inv_4', number: 'INV-OTHER', eventDate: '2026-12-23', memberId: 'mem_2', verifiedForMember: true },
  ];

  const scoped = getMemberScopedData('mem_1', events, invoices);
  assert.deepEqual(scoped.events.map((e) => e.id), ['ev_1']);
  assert.deepEqual(scoped.invoices.map((i) => i.id), ['inv_3', 'inv_1']);
});

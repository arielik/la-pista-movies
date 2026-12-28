'use strict';
// Self-signed certificate for the LAN HTTPS listener. Browsers only allow the
// microphone (voice guesses) on secure pages, and a LAN IP can't get a public
// certificate, so each phone accepts this one once ("Proceed anyway").
// The cert is cached in data/cert.json and regenerated when the LAN IPs change.

const fs = require('fs');
const path = require('path');
const selfsigned = require('selfsigned');

const FILE = path.join(__dirname, '..', 'data', 'cert.json');

async function getCert(ips) {
  const wanted = [...new Set(['127.0.0.1', ...ips])].sort();
  try {
    const c = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (JSON.stringify(c.ips) === JSON.stringify(wanted) && new Date(c.expires) > new Date()) return c;
  } catch { /* none yet */ }

  const notAfter = new Date();
  notAfter.setFullYear(notAfter.getFullYear() + 5);
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'Oido Absoluto' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: notAfter,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...wanted.map((ip) => ({ type: 7, ip }))] },
    ],
  });
  const c = { key: pems.private, cert: pems.cert, ips: wanted, expires: notAfter.toISOString() };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(c));
  return c;
}

module.exports = { getCert };

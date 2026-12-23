// test/brand/brandMail.test.mjs — Brand 1: the real logo in every email header, carried inside the message (cid), with a text fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOGO_CID, LOGO_H, LOGO_PNG_B64, LOGO_W } from '../../lib/brandMail.js';
import { headerLogo, renderEmail } from '../../lib/emailLayout.js';
import { mime } from '../../mailer.js';

const html = renderEmail({ tone: 'crit', status: { text: 'PROD · CRITICAL' }, label: 'New alert', headline: 'Database is DOWN', footer: ['x'] });

test('the picture is a real PNG at 3x the size it is shown at', () => {
  const b = Buffer.from(LOGO_PNG_B64, 'base64');
  assert.equal(b.subarray(1, 4).toString(), 'PNG');
  assert.equal(b.readUInt32BE(16), LOGO_W * 3); assert.equal(b.readUInt32BE(20), LOGO_H * 3);
  assert.ok(b.length < 40000, 'small enough for every message');
});

test('the header shows the logo by cid, with "DBOPS" as styled alt text; the old "D" square is gone', () => {
  assert.ok(html.includes(`src="cid:${LOGO_CID}"`));
  assert.ok(/<img [^>]*alt="DBOPS"[^>]*color:#FFFFFF/.test(html));
  assert.ok(!html.includes('font-weight:800;color:#0B0D10;">D</td>'));
  assert.ok(headerLogo('data:image/png;base64,AAAA').includes('src="data:image/png;base64,AAAA"'), 'previews can inline it');
});

test('a message with the logo is multipart/related: the alternative parts, then the inline PNG with its Content-ID', () => {
  const m = mime({ to: ['a@example.com'], subject: 'S', text: 'plain', html });
  assert.match(m, /Content-Type: multipart\/related; type="multipart\/alternative"; boundary="(dbops_r_[0-9a-f]+)"/);
  const outer = m.match(/boundary="(dbops_r_[0-9a-f]+)"/)[1];
  const parts = m.split('--' + outer);
  assert.equal(parts.length, 4);                                   // head, alternative, picture, closing "--"
  assert.match(parts[1], /Content-Type: multipart\/alternative; boundary="dbops_[0-9a-f]+"/);
  assert.ok(parts[1].includes('text/plain') && parts[1].includes('text/html'));
  assert.ok(parts[2].includes(`Content-ID: <${LOGO_CID}>`) && parts[2].includes('Content-Disposition: inline'));
  const body = parts[2].split('\r\n\r\n')[1].trim();
  assert.ok(body.split('\r\n').every((l) => l.length <= 76), 'base64 lines of 76');
  assert.equal(body.replace(/\r\n/g, ''), LOGO_PNG_B64);
  assert.ok(parts[3].startsWith('--'));
});

test('a message without the logo keeps the old multipart/alternative shape', () => {
  const m = mime({ to: ['a@example.com'], subject: 'S', text: 'plain', html: '<p>hi</p>' });
  assert.match(m, /Content-Type: multipart\/alternative; boundary="dbops_[0-9a-f]+"/);
  assert.ok(!m.includes('multipart/related') && !m.includes('Content-ID'));
});

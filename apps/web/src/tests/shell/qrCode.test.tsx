import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { encodeQr } from '../../components/qr/encodeQr';
import { QrOption } from '../../components/qr/QrCode';

// Output of encodeQr('hello'). On 2026-11-29 an independent decoder (macOS CoreImage's QR detector) read the
// rendered code back as "hello", along with versions 2, 8 and 10, UTF-8 text and a full 213-byte payload.
// This copy guards against regressions; it is not proof by itself.
const HELLO = [
  '#######..##...#######',
  '#.....#.##....#.....#',
  '#.###.#..#.##.#.###.#',
  '#.###.#...##..#.###.#',
  '#.###.#.##..#.#.###.#',
  '#.....#.....#.#.....#',
  '#######.#.#.#.#######',
  '..........###........',
  '#.#.#.#..#.#....#..#.',
  '..#.##....#...#....##',
  '.#.#..#.###.#...#####',
  '##..#.........#....#.',
  '.##.#.##..#.#.#.#....',
  '........####.#.#..###',
  '#######...##.###..###',
  '#.....#...####.##....',
  '#.###.#.#.##.###...##',
  '#.###.#..#....##..##.',
  '#.###.#.###.#...#.#.#',
  '#.....#..#....#.#..#.',
  '#######.###.#.##...##',
];

// Fake data only: never a real e-mail or secret.
const OTPAUTH = 'otpauth://totp/FootballOS:coach%40example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PX2&period=30&digits=6&algorithm=SHA1&issuer=FootballOS';

const render01 = (m: boolean[][]) => m.map((row) => row.map((d) => (d ? '#' : '.')).join(''));

describe('QR encoder', () => {
  it('reproduces the matrix an independent decoder read back as "hello"', () => {
    expect(render01(encodeQr('hello'))).toEqual(HELLO);
  });

  it('is deterministic', () => {
    expect(render01(encodeQr(OTPAUTH))).toEqual(render01(encodeQr(OTPAUTH)));
  });

  it('grows the version with the payload and keeps the three finder squares and the timing line', () => {
    const small = encodeQr('hello');
    const big = encodeQr(OTPAUTH);
    expect(small).toHaveLength(21); // version 1
    expect(big.length).toBeGreaterThan(small.length);
    expect((big.length - 17) % 4).toBe(0);
    for (const m of [small, big]) {
      const n = m.length;
      for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]] as const) {
        expect(m[oy]![ox]).toBe(true); // finder corner
        expect(m[oy + 3]![ox + 3]).toBe(true); // finder core
        expect(m[oy + 1]![ox + 1]).toBe(false); // finder inner ring
      }
      for (let i = 8; i < n - 8; i++) expect(m[6]![i]).toBe(i % 2 === 0); // timing row
      expect(m[n - 8]![8]).toBe(true); // the always-dark module
    }
  });

  it('accepts exactly 213 bytes and rejects 214', () => {
    expect(() => encodeQr('x'.repeat(213))).not.toThrow();
    expect(() => encodeQr('x'.repeat(214))).toThrow(RangeError);
  });
});

describe('QrOption', () => {
  it('stays closed until asked, then shows an accessible image and can be hidden again', async () => {
    const user = userEvent.setup();
    render(<QrOption value={OTPAUTH} label="QR code for your authenticator app" />);
    const toggle = screen.getByRole('button', { name: 'Show QR code' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('img')).toBeNull();

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide QR code' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('img', { name: 'QR code for your authenticator app' })).toBeInTheDocument();
    expect(screen.getByText(/never sent anywhere/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hide QR code' }));
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('renders nothing when the value is too long, so the typed key stays the fallback', () => {
    const { container } = render(<QrOption value={'x'.repeat(214)} label="QR" />);
    expect(container).toBeEmptyDOMElement();
  });
});

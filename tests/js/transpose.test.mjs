import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { S, keyInfo, mkVoice, parseABC, toABC } from '../../js/abc_studio/score.js';
import { canTranspose, semitonesTo, transposeABC, transposeChord, transposeKey, transposeScore } from '../../js/abc_studio/transpose.js';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
const MAJOR = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'F', 'Bb', 'Eb', 'Ab', 'Db'];
const MINOR = ['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm'];
const pitches = text => parseABC(text).voices.map(v => v.notes.map(n => [n.s, n.d, n.p]));
const shifted = (text, semis) => pitches(text).map(v => v.map(([s, d, p]) => [s, d, p + semis]));

test('picking a key takes the shortest way there', () => {
  assert.equal(semitonesTo('A', 0), 3, 'A to C goes up three');
  assert.equal(semitonesTo('C', 9), -3);
  assert.equal(semitonesTo('C', 6), 6);
  assert.equal(semitonesTo('F#m', 9), 3);
  assert.equal(semitonesTo('Bb', 10), 0);
  assert.equal(semitonesTo('none', 0), null);
});

test('every listed key lands on a listed key of the same mode', () => {
  for (const list of [MAJOR, MINOR]) for (const key of list) for (let d = -12; d <= 12; d++) {
    const { key: to } = transposeKey(key, d);
    assert.ok(list.includes(to), `${key} ${d} -> ${to}`);
  }
  assert.equal(transposeKey('A', 3).key, 'C');
  assert.equal(transposeKey('Amin', 3).key, 'Cmin');
  assert.equal(transposeKey('Ddor', 2).key, 'Edor');
  assert.equal(transposeKey('none', 2), null);
});

test('the Aegukga score moves from A to C and keeps its structure', () => {
  const source = read('docs/examples/aegukga-source.abc');
  const moved = transposeABC(source, 3);
  assert.match(moved, /^K:C\s*$/m);
  assert.deepEqual(pitches(moved), shifted(source, 3));
  const skeleton = text => text.split('\n').filter(l => /^(%|V:|M:|L:|Q:|Z\d*\|\s*$)/.test(l));
  assert.deepEqual(skeleton(moved), skeleton(source), 'sections, voices and rests are untouched');
  assert.equal(moved.split('\n').length, source.split('\n').length);
  assert.equal(transposeABC(moved, -3), source, 'and back again, byte for byte');
});

test('every key by every distance moves each note by exactly that much', () => {
  const body = 'C^CD_E=F^FG_A|A_B=Bc^c=cd\'e,|[CEG]2 {^f}g2 ^A2-A2|(3ABc "Am7/G"d4 z4|';
  for (const key of [...MAJOR, ...MINOR, 'Ddor', 'Gmix', 'C#', 'Cb']) for (let d = -12; d <= 12; d++) {
    const text = `X:1\nM:4/4\nL:1/8\nK:${key}\n${body}\n`;
    const moved = transposeABC(text, d);
    if (moved !== null) assert.deepEqual(pitches(moved), shifted(text, d), `${key} ${d}\n${moved}`);
    // The model path has to agree, since it takes over when the text cannot be moved.
    const r = parseABC(text);
    S.meta = { ...r.meta, extra: [] }; S.voices = r.voices; S.chords = r.chords;
    assert.equal(transposeScore(S, d), true);
    assert.deepEqual(S.voices.map(v => v.notes.map(n => [n.s, n.d, n.p])), shifted(text, d), `${key} ${d} model`);
  }
});

test('notes raised or lowered by a semitone never need the fallback', () => {
  const mark = n => n > 0 ? '^'.repeat(n) : n < 0 ? '_'.repeat(-n) : '=';
  for (const key of [...MAJOR, ...MINOR]) {
    const acc = keyInfo(key).acc;
    const body = [...'CDEFGAB'].map(L => `${mark(acc[L] + 1)}${L}${mark(acc[L] - 1)}${L}${mark(acc[L])}${L}`).join('|');
    for (let d = -12; d <= 12; d++)
      assert.notEqual(transposeABC(`X:1
L:1/8
K:${key}
${body}|
`, d), null, `${key} ${d}`);
  }
});

test('key changes inside the song move too', () => {
  const text = 'X:1\nL:1/4\nK:A\nV: Vocal\nABcd|[K:D]defg|\nK:F#m\nfgab|\n';
  const moved = transposeABC(text, 3);
  assert.match(moved, /K:C\n[\s\S]*\[K:F\][\s\S]*\nK:Am\n/);
  assert.deepEqual(pitches(moved), shifted(text, 3));
});

test('lyrics, comments, decorations and annotations are not mistaken for notes', () => {
  const text = 'X:1\nT:A Bad Cafe\nL:1/4\nK:A % key of A\n% bridge\n!fade!A"^Add bass"B|"N.C."c2|\nw: a bad cab\n';
  const moved = transposeABC(text, 3);
  for (const kept of ['T:A Bad Cafe', '% key of A', '% bridge', '!fade!', '"^Add bass"', '"N.C."', 'w: a bad cab'])
    assert.ok(moved.includes(kept), kept + '\n' + moved);
});

test('chord names follow the key', () => {
  const up3 = name => transposeChord(name, 3, 'A');
  assert.deepEqual(['A', 'F#m7', 'E/G#', 'Dmaj7', 'Bm7b5', 'C#dim', 'Esus4'].map(up3),
    ['C', 'Am7', 'G/B', 'Fmaj7', 'Dm7b5', 'Edim', 'Gsus4']);
  assert.equal(transposeChord('G', 1, 'C'), 'Ab', 'spelled for D flat major');
  assert.equal(transposeChord('N.C.', 3, 'A'), 'N.C.');
  assert.equal(transposeChord('Chorus', 3, 'A'), 'Chorus');
  assert.equal(transposeChord('C', 2, 'none'), 'D');
});

test('a move past the end of the keyboard is refused and changes nothing', () => {
  S.meta = { X: '1', T: '', M: [4, 4], L: [1, 16], Q: { unit: [1, 4], bpm: 120 }, extra: [], K: 'A' };
  S.voices = [mkVoice('Vocal', 0)]; S.voices[0].notes = [{ s: 0, d: 48, p: 60 }, { s: 48, d: 48, p: 107 }];
  S.chords = [{ s: 0, text: 'A' }];
  const before = toABC();
  assert.equal(canTranspose(S.voices, 2), false);
  assert.equal(transposeScore(S, 2), false);
  assert.equal(toABC(), before);
  assert.equal(transposeScore(S, 1), true);
});

test('K:none moves by pitch and stays without a signature', () => {
  S.meta.K = 'none'; S.voices[0].notes = [{ s: 0, d: 48, p: 60 }]; S.chords = [];
  assert.equal(transposeABC('X:1\nK:none\nCDE|\n', 2), null);
  assert.equal(transposeScore(S, 2), true);
  assert.equal(S.meta.K, 'none');
  assert.deepEqual(parseABC(toABC()).voices[0].notes.map(n => n.p), [62]);
  assert.equal(keyInfo('none').n, 0);
});

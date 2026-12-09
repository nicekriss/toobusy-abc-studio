import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { S, keyInfo, mkVoice, parseABC, toABC } from '../../js/abc_studio/score.js';
import { canTranspose, planMove, semitonesTo, transposeABC, transposeChord, transposeKey, transposeScore } from '../../js/abc_studio/transpose.js';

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

const H = 'X:1\nM:4/4\nL:1/4\n';
function open(text) {
  const r = parseABC(text);
  S.meta = r.meta; S.voices = r.voices; S.chords = r.chords;
  S.sourceABC = text; S.sourceNormalized = toABC();
}
const shown = () => toABC() === S.sourceNormalized ? S.sourceABC : toABC();
function move(text, semis) {
  open(text);
  const plan = planMove(semis);
  assert.equal(shown(), text, 'planning changes nothing');
  if (plan.error) return plan.error;
  plan.apply();
  return shown();
}

test('an untouched score keeps its text, and the editor follows it', () => {
  const source = read('docs/examples/aegukga-source.abc');
  const moved = move(source, 3);
  assert.equal(moved, transposeABC(source, 3));
  assert.deepEqual(S.voices.map(v => v.notes.map(n => [n.s, n.d, n.p])), shifted(source, 3));
  assert.equal(S.meta.K.trim(), 'C');
  assert.deepEqual(S.chords, parseABC(moved).chords);
  planMove(-3).apply();
  assert.equal(shown(), source, 'a second move starts from the moved text');
});

test('a score without a signature is moved only when nothing in it would be lost', () => {
  assert.equal(move(H + 'K:none\n% verse\nC4|\n% chorus\nD4|\n', 1), 'unsafe');
  assert.equal(move(H + 'K:none\n% verse\n^C2D2|\n', 1), 'unsafe', 'no exception on accidentals');
  open(H + 'K:none\n^C2D2|\n');
  const saved = toABC();
  assert.deepEqual(pitches(move(saved, 1)), shifted(saved, 1), 'a score saved by the editor still moves');
  assert.match(move(H + 'K:none\n% verse\n^C2D2|\n', 12), /% verse\n\^c2d2\|/, 'an octave needs no respelling');
});

test('an edited score moves through the model', () => {
  open(H + 'K:A\n"A"A4|\n');
  S.meta.Q = { unit: [1, 4], bpm: 99 };
  planMove(3).apply();
  assert.match(toABC(), /K:C\n[\s\S]*"C"c4/);
  S.meta.K = 'C ^F';
  assert.deepEqual(planMove(2), { error: 'unsafe' });
  assert.equal(transposeScore(S, 2), false);
});

test('a key change moves every voice by the same interval', () => {
  const body = 'C4|[K:F]F4|\n';
  assert.equal(move(H + 'K:C\nV: Vocal\n' + body + 'V: Ins\n' + body, 1),
    H + 'K:Db\nV: Vocal\nD4|[K:Gb]G4|\nV: Ins\nD4|[K:Gb]G4|\n');
  assert.equal(S.meta.K, 'Db');
  // The simplest name for the first key can be impossible for a later one.
  assert.match(move(H + 'K:C\nC4|[K:Ab]A4|\n', 1), /K:C#\nC4\|\[K:A\]A4\|/);
  assert.equal(S.meta.K, 'C#');
});

test('part names and remarks between music lines are not notes', () => {
  const text = 'X:1\nP:AB\nM:4/4\nL:1/4\nK:C\nP:A\nC4|\nN:a bad cab\nP:B\nD4|\n';
  assert.deepEqual(parseABC(text).voices[0].notes.map(n => n.p), [60, 62]);
  assert.equal(move(text, 2), 'X:1\nP:AB\nM:4/4\nL:1/4\nK:D\nP:A\nD4|\nN:a bad cab\nP:B\nE4|\n');
});

test('signatures that say more than a tonic and a mode are refused', () => {
  for (const key of ['C ^F', 'D =c', 'Dexp ^f', 'clef=bass', 'G#']) {
    assert.equal(transposeKey(key, 2), null, key);
    assert.equal(move(H + `K:${key}\nF2G2|\n`, 2), 'unsafe', key);
  }
  assert.equal(transposeKey('C clef=bass', 2).key, 'D clef=bass');
  assert.equal(transposeKey('A minor', 3).key, 'C minor');
  assert.equal(transposeKey('C ^F', 12).key, 'C ^F');
});

test('grace notes count towards the end of the keyboard', () => {
  assert.equal(move(H + "K:C\n{c'''}C4|\n", 1), 'range');
  assert.equal(transposeABC(H + "K:C\n{c'''}C4|\n", 1), null);
  assert.equal(move(H + "K:C\n{b''}C4|\n", 1), H + "K:Db\n{c'''}D4|\n");
});

test('every chord spelling the editor can play moves', () => {
  for (const tail of ['', 'o', 'o7', '°', 'dim', 'dim7', 'ø', 'm7b5', 'm', '-', '-7', 'min7', 'mi7', 'm(maj7)', 'mM7', 'maj7', 'Maj7', 'ma7', 'M7', 'Δ', 'Δ7',
    '+', 'aug', 'sus', 'sus2', '7sus4', '6', '6/9', 'm6/9', '69', '7', '7#9', '7(b9)', '7alt', '9', '11', '13', 'add9', '5', ':maj7', ':hdim7', '7omit3'])
    for (const bass of ['', '/E']) assert.equal(transposeChord('C' + tail + bass, 2, 'C'), 'D' + tail + (bass && '/F#'));
  assert.equal(transposeChord('(Am7)', 3, 'A'), '(Cm7)');
  assert.equal(transposeChord('(C/E)', 2, 'C'), '(D/F#)');
  for (const word of ['Coda', 'Bridge', 'Chorus', 'Break', 'Ending', 'D.C.', 'Fine', 'Drums', 'Guitar', 'Dom', 'Bass', 'Fade out'])
    assert.equal(transposeChord(word, 3, 'A'), word);
});

test('chords in the editor follow the moved text', () => {
  assert.equal(move(H + 'K:A\n% verse\n"A"A2"E/G#"B2|\n', 3), H + 'K:C\n% verse\n"C"c2"G/B"d2|\n');
  assert.deepEqual(S.chords.map(c => c.text), ['C', 'G/B']);
});

test('an edited score stops at the end of the keyboard too', () => {
  open(H + "K:C\nc'''4|\n");
  S.meta.Q = { unit: [1, 4], bpm: 99 };
  assert.deepEqual(planMove(1), { error: 'range' });
});

test('triple accidentals are never written', () => {
  for (const key of MAJOR) for (let d = -12; d <= 12; d++) {
    const moved = transposeABC(`${H}K:${key}\n^^C^^E__F__B|\n`, d);
    if (moved !== null) assert.doesNotMatch(moved, /\^{3}|_{3}/, `${key} ${d}`);
  }
});

test('a key change in one voice cannot hide a note past the keyboard in another', () => {
  for (const top of ["b''4|", "{b''}C4|"]) {
    const text = H + `K:C\nV: Vocal\nC4|[K:F]F4|\nV: Ins\n${top}\n`;
    assert.equal(move(text, 2), 'range', top);
    assert.notEqual(move(text, 1), 'range', top);
    assert.notEqual(move(text, -2), 'range', 'the other direction is free');
  }
  assert.equal(move(H + 'K:C\nV: Vocal\nC4|[K:F]F4|\nV: Ins\nB,,,,4|\n', -2), 'range', 'A0 is the lowest key');
});

test('octave marks and extra accidentals count towards the end of the keyboard', () => {
  assert.equal(move(H + "K:C ^C\n% verse\nc''4|\n", 12), 'range');
  assert.equal(move(H + "K:C ^C\n% verse\nc'4|\n", 12), H + "K:C ^C\n% verse\nc''4|\n");
  assert.equal(move(H + "K:G#\n% verse\nb4|\n", 1), 'unsafe');
  for (const mark of ['K:C octave=1', 'K:C clef=treble+8', 'K:C transpose=12', 'V: Vocal octave=1\nK:C', '%%MIDI transpose 12\nK:C', 'K:none octave=1']) {
    assert.equal(move(H + `${mark}\nc''4|\n`, 1), 'range', mark);
    assert.notEqual(move(H + `${mark}\nc'4|\n`, 12), 'unsafe', mark);
  }
  assert.equal(move(H + 'K:C clef=treble-8\nC4|\n', 2), H + 'K:D clef=treble-8\nD4|\n');
  assert.equal(move(H + 'K:C clef=bass-8\nA,,,4|\n', -1), 'range');
  // The same holds once the score has been edited, or was written by the editor.
  open(H + "K:C octave=1\nc''4|\n");
  assert.deepEqual(move(toABC(), 1), 'range');
  open(H + "K:C octave=1\nc''4|\n");
  S.meta.Q = { unit: [1, 4], bpm: 99 };
  assert.deepEqual(planMove(1), { error: 'range' });
  assert.equal(planMove(-1).error, undefined);
  open(H + "K:C ^C\nc''4|\n");
  S.meta.Q = { unit: [1, 4], bpm: 99 };
  assert.deepEqual(planMove(12), { error: 'range' });
  // No refusal without a reason: notes already low may go up, and a natural sign overrules the key.
  assert.equal(move(H + 'K:C octave=-2\n% verse\nC,,4|\n', 2), H + 'K:D octave=-2\n% verse\nD,,4|\n');
  assert.equal(move(H + "K:Bb\n% verse\n_c'''4|\n", 1), H + "K:B\n% verse\n=c'''4|\n");
});

test('words that would be read as notes stop the move', () => {
  const body = 'K:C\nC4|\n';
  for (const words of ['w: la la\\\na bad cab\n', 'w: la\n+: a bad cab\n', '%%begintext\na bad cab\n%%endtext\n', '\nDance again\n', '[verse]\n',
    '가사 a\n', '\nX:2\nT:Two\nK:G\nG4|\n', 'C:Abba\n'])
    for (const d of [2, 12]) assert.equal(move(H + body + words, d), 'unsafe', words);
  assert.equal(move(H + 'K:C\n|:C4\nC:|\nw: la la\n!trill!D4|"^slow"E4|[r:remark]T.uvE4 y|\n', 2),
    H + 'K:D\n|:D4\nD:|\nw: la la\n!trill!E4|"^slow"F4|[r:remark]T.uvF4 y|\n');
  assert.equal(move('%%begintext\na bad cab\n%%endtext\n' + H + body, 2), '%%begintext\na bad cab\n%%endtext\n' + H + 'K:D\nD4|\n', 'a block above the music is left as it is');
});

test('chords spelled out in words move', () => {
  assert.equal(move(H + 'K:C\n"A minor"A2"C major"C2|\n', 2), H + 'K:D\n"B minor"B2"D major"D2|\n');
  for (const tail of [' major', ' minor', 'minor', ' Major 7', ' minor 7', ' MINOR', ' diminished', ' augmented', ' suspended 4', ' dominant 7', '7SUS4', 'SUS2', 'DIM7', 'AUG', 'ADD9', 'MAJ7', 'MIN7'])
    for (const bass of ['', '/E']) assert.equal(transposeChord('C' + tail + bass, 2, 'C'), 'D' + tail + (bass && '/F#'));
});

test('the buttons move the open score and undo brings it back', () => {
  const page = read('js/abc_studio/index.html').replace(/\r/g, '');
  const cut = (from, to) => { const a = page.indexOf(from), b = page.indexOf(to, a); assert.ok(a > 0 && b > a, from); return page.slice(a, b); };
  const code = cut('function pushUndo(){', 'function loadScore(') + cut('function hasUnloadedText(){', "$('tools').onclick");
  const els = {}, $ = id => els[id] ??= { append() {} }, said = [];
  const nothing = () => {};
  new Function('S', '$', 'document', 'planMove', 'semitonesTo', 'flash', 'clamp', 'stopPlay', 'clampScroll', 'syncKeySelect', 'sync', 'buildTabs', 'let shownText;' + code + '\nthis.doUndo = doUndo; this.synced = t => { shownText = t; };')
    .call(els, S, $, { getElementById: $ }, planMove, semitonesTo, t => said.push(t), v => v, nothing, nothing, nothing, nothing, nothing);
  const source = read('docs/examples/aegukga-source.abc');
  open(source); S.undo = []; S.scrollY = 0;
  els.abc = { value: source }; els.synced(source);
  els.abc.value = 'X:1\nK:C\n% pasted, not loaded\nC4|\n';
  for (const press of [() => els.keyUp.onclick({}), () => els.keyDown.onclick({ shiftKey: true }),
    () => els.moveKey.onchange({ target: { value: '0', blur: nothing } }), () => els.moveKey.onchange({ target: { value: '9', blur: nothing } })]) {
    said.length = 0; press();
    assert.match(said.join(), /불러오기/);
    assert.equal(said.length, 1);
    assert.equal(shown(), source);
    assert.equal(S.undo.length, 0);
  }
  els.abc.value = source;
  els.moveKey.onchange({ target: { value: '0', blur: nothing } });
  assert.equal(shown(), transposeABC(source, 3));
  els.keyDown.onclick({ shiftKey: true });
  assert.equal(shown(), transposeABC(source, -9));
  els.keyUp.onclick({ shiftKey: false });
  assert.equal(shown(), transposeABC(source, -8));
  for (let i = 0; i < 3; i++) els.doUndo();
  assert.equal(shown(), source);
  open(H + "K:C octave=1\nc''4|\n");
  els.keyUp.onclick({ shiftKey: false });
  assert.equal(S.undo.length, 0, 'a refused move leaves nothing to undo');
  assert.match(said.at(-1), /건반 끝/);
});

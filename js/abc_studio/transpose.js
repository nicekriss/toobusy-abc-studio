/* ===================== 키 옮기기 =====================
   Moves a whole score to another key: notes, chord names and key signature
   together. The ABC text is rewritten in place, so section comments
   (% verse), voice blocks and line layout survive. Going through toABC()
   would drop them, and YuE2 reads them as song structure. */
import { S, BASE, BODY_FIELDS, LETTERS, FIFTH, LOMIDI, HIMIDI, keyInfo, parseABC, toABC } from "./score.js";

const mod = (v, n) => ((v % n) + n) % n;
const ACC = {'':0, '#':1, '♯':1, 'b':-1, '♭':-1};
const KEY_RE = /^(\s*)([A-Ga-g])([#b♯♭]?)([\s\S]*)$/;
const PLAIN_KEY_RE = /^\s*[A-G][#b♯♭]?\s*(?:m|(?:maj|min|ion|dor|phr|lyd|mix|aeo|loc)[a-z]*)?(?:\s+(?:treble|alto|tenor|bass)\S*)?\s*$/i;
const isUnkeyed = k => /^\s*(none|hp)/i.test(String(k || ''));
/* "K:C ^F" or "K:clef=bass" say more, or less, than a tonic and a mode. */
const isPlainKey = k => PLAIN_KEY_RE.test(k.replace(/\b[a-z]{2,}=(?:"[^"]*"|\S+)/gi, ''));

function keyTonic(kstr){
  if(isUnkeyed(kstr)) return null;
  const m = KEY_RE.exec(String(kstr || 'C'));
  if(!m) return null;
  return mod(BASE[m[2].toUpperCase()] + ACC[m[3]], 12);
}
/* Shortest way from the current tonic to the wanted one: 5 down to 6 up. */
function semitonesTo(kstr, targetPc){
  const pc = keyTonic(kstr);
  if(pc === null) return null;
  const up = mod(targetPc - pc, 12);
  return up > 6 ? up - 12 : up;
}
/* Key names `semis` away, simplest signature first, each with the number of
   staff steps its notes travel. */
function keyChoices(kstr, semis){
  const src = String(kstr || 'C');
  if(mod(semis, 12) === 0) return [{key:src, steps:7 * semis / 12}];
  if(isUnkeyed(src) || !isPlainKey(src)) return [];
  const m = KEY_RE.exec(src), L = m[2].toUpperCase(), a = ACC[m[3]];
  const fifths = FIFTH[L] + 7 * a;
  const modeOffset = keyInfo(src).n - fifths;
  // keyInfo stops at seven sharps or flats, so a key beyond that has no known mode offset.
  if(keyInfo(m[2] + m[4]).n - FIFTH[L] !== modeOffset) return [];
  const target = 60 + BASE[L] + a + semis, choices = [];
  for(const letter of LETTERS) for(const acc of [0, 1, -1]){
    if(mod(BASE[letter] + acc - target, 12)) continue;
    const n = FIFTH[letter] + 7 * acc + modeOffset;
    if(Math.abs(n) > 7) continue;
    const oct = (target - acc - BASE[letter]) / 12;
    choices.push({
      key:m[1] + letter + (acc > 0 ? '#' : acc < 0 ? 'b' : '') + m[4],
      steps:(oct * 7 + LETTERS.indexOf(letter)) - (5 * 7 + LETTERS.indexOf(L)),
      // Six sharps or six flats is a tie: F♯ major and E♭ minor, as in the key list.
      score:Math.abs(n) + (n === 6 && modeOffset === -3 ? .5 : 0) + (n === -6 && modeOffset !== -3 ? .5 : 0)
    });
  }
  return choices.sort((x, y) => x.score - y.score);
}
function transposeKey(kstr, semis){
  const best = keyChoices(kstr, semis)[0];
  return best ? {key:best.key, steps:best.steps} : null;
}

function transposeRoot(letter, accidental, semis, steps, flats){
  const pc = mod(BASE[letter] + ACC[accidental] + semis, 12);
  if(steps !== null){
    const to = LETTERS[mod(LETTERS.indexOf(letter) + steps, 7)];
    const d = mod(pc - BASE[to] + 6, 12) - 6;
    if(Math.abs(d) <= 1) return to + (d > 0 ? '#' : d < 0 ? 'b' : '');
  }
  for(const d of [0, flats ? -1 : 1]) for(const to of LETTERS)
    if(mod(BASE[to] + d, 12) === pc) return to + (d > 0 ? '#' : d < 0 ? 'b' : '');
}
/* "F#m7/C#" moves both names. Text that is not a chord (N.C., Chorus) is left alone. */
const CHORD_RE = new RegExp('^(\\(?)([A-G])([#b♯♭]?)('
  + '(?:[Mm]aj|MAJ|[Mm]in|MIN|[Mm]a|[Mm]i|[Hh]?[Dd]im|[Aa]ug|[Ss]us|[Aa]dd|[Aa]lt|[Oo]mit|[Dd]om|no'
  + '|o(?=$|[\\d/()\\s])|[mM]|[-+°øØ△Δ:,()\\s]|[#b♯♭]?\\d+|/[#b♯♭]?\\d+)*)(?:/\\s*([A-G])([#b♯♭]?)(\\s*\\)?))?$');
function moveChord(text, semis, steps, flats){
  const m = CHORD_RE.exec(text);
  if(!m) return text;
  return m[1] + transposeRoot(m[2], m[3], semis, steps, flats) + m[4]
    + (m[5] ? '/' + transposeRoot(m[5], m[6], semis, steps, flats) + m[7] : '');
}
function transposeChord(text, semis, kstr){
  const moved = transposeKey(kstr, semis);
  const flats = moved && !isUnkeyed(kstr) ? keyInfo(moved.key).n < 0 : /^\(?[A-G][b♭]/.test(text);
  return moveChord(text, semis, moved ? moved.steps : null, flats);
}

/* Rewrites only pitches, chord names and K: fields, all by one interval
   (`semis` semitones over `steps` staff steps). Using the same interval for
   every key in the song keeps the result right whether a key change is read
   as belonging to one voice or to all of them. */
function rewrite(text, semis, steps, flats){
  let failed = false, inBody = false;
  function moveKeyField(value){
    const to = keyChoices(value, semis).find(c => c.steps === steps);
    if(!to) failed = true;
    return to ? to.key : value;
  }
  function pitch(marks, ch, marksOct){
    const L = ch.toUpperCase();
    let oct = ch === L ? 4 : 5;
    for(const c of marksOct) oct += c === "'" ? 1 : -1;
    const pos = oct * 7 + LETTERS.indexOf(L) + steps;
    const letter = LETTERS[mod(pos, 7)], o = Math.floor(pos / 7);
    let out = '';
    if(marks){
      let a = 0;
      for(const c of marks) a = c === '^' ? a + 1 : c === '_' ? a - 1 : 0;
      const b = a + semis - (12 * (o - oct) + BASE[letter] - BASE[L]);
      if(Math.abs(b) > 2) failed = true;
      out = b > 0 ? '^'.repeat(b) : b < 0 ? '_'.repeat(-b) : '=';
    }
    return out + (o >= 5 ? letter.toLowerCase() + "'".repeat(o - 5) : letter + ','.repeat(4 - o));
  }
  function music(s){
    const token = /"([^"]*)"?|![^!]*!?|\+[^+]*\+?|\[([A-Za-z]):([^\]]*)\]|([\^_=]*)([A-Ga-g])([,']*)|[\s\S]/g;
    return s.replace(token, (t, quoted, field, value, marks, ch, marksOct) => {
      if(t[0] === '"'){
        const name = quoted.trim();
        if(!name || /^[\^_<>@]/.test(name)) return t;
        return t.replace(name, () => moveChord(name, semis, steps, flats));
      }
      if(field) return field === 'K' ? '[K:' + moveKeyField(value) + ']' : t;
      return ch ? pitch(marks, ch, marksOct) : t;
    });
  }
  const lines = String(text).split('\n').map(raw => {
    let cut = raw.length, quoted = false;
    for(let i = 0; i < raw.length; i++){
      if(raw[i] === '"') quoted = !quoted;
      else if(raw[i] === '%' && !quoted){ cut = i; break; }
    }
    const line = raw.slice(0, cut), rest = raw.slice(cut);
    const m = /^([A-Za-z]):([\s\S]*)$/.exec(line);
    if(m && (!inBody || BODY_FIELDS.includes(m[1]))){
      if(m[1] !== 'K') return raw;
      inBody = true;
      return 'K:' + moveKeyField(m[2].trim() ? m[2] : 'C') + rest;
    }
    return inBody ? music(line) + rest : raw;
  });
  return failed || !inBody ? null : lines.join('\n');
}

function sameScore(a, b, semis){
  return a.voices.length === b.voices.length && a.chords.length === b.chords.length
    && a.chords.every((c, i) => c.s === b.chords[i].s)
    && a.voices.every((v, i) => v.id === b.voices[i].id && v.notes.length === b.voices[i].notes.length
      && v.notes.every((n, j) => { const w = b.voices[i].notes[j]; return n.s === w.s && n.d === w.d && n.p + semis === w.p; }));
}
/* The editor skips {grace notes}. Read as ordinary notes they can be checked too. */
const withGraceNotes = text => parseABC(String(text).replace(/[{}]/g, ' '));

/* The rewritten text is only trusted after reading it back. Returns null when
   the text cannot be moved this way. */
function transposeABC(text, semis){
  const plain = parseABC(text), full = withGraceNotes(text);
  if(!canTranspose(full.voices, semis)) return null;
  for(const {key, steps} of keyChoices(plain.meta.K, semis)){
    const out = rewrite(text, semis, steps, keyInfo(key).n < 0);
    if(out !== null && sameScore(plain, parseABC(out), semis) && sameScore(full, withGraceNotes(out), semis)) return out;
  }
  return null;
}

/* Nothing is clamped: squeezing notes against the edge of the keyboard would
   bend the melody, so an impossible move is refused. */
function canTranspose(voices, semis){
  return voices.every(v => v.notes.every(n => n.p + semis >= LOMIDI && n.p + semis <= HIMIDI));
}
function transposeScore(score, semis){
  const key = score.meta.K, moved = transposeKey(key, semis);
  if(!canTranspose(score.voices, semis) || (!moved && !isUnkeyed(key))) return false;
  for(const v of score.voices) for(const n of v.notes) n.p += semis;
  for(const c of score.chords) c.text = transposeChord(c.text, semis, key);
  if(moved) score.meta.K = moved.key.trim();
  return true;
}

/* Decides how the open score can move before anything changes.
   Returns {error:'range' | 'unsafe'} or {apply}. */
function planMove(semis){
  const normalized = toABC();
  const source = S.sourceABC && normalized === S.sourceNormalized ? S.sourceABC : null;
  if(!canTranspose(S.voices, semis) || (source && !canTranspose(withGraceNotes(source).voices, semis))) return {error:'range'};
  const text = source ? transposeABC(source, semis) : null;
  if(text !== null) return {apply(){
    const moved = parseABC(text);
    for(const v of S.voices) for(const n of v.notes) n.p += semis;
    S.chords = moved.chords; S.meta.K = moved.meta.K;
    S.sourceABC = text; S.sourceNormalized = toABC();
  }};
  // Writing the score out again is only harmless when the editor wrote it in the first place.
  const tidy = t => t.replace(/\r/g, '').trim();
  if(source && tidy(source) !== tidy(normalized)) return {error:'unsafe'};
  if(!transposeKey(S.meta.K, semis) && !isUnkeyed(S.meta.K)) return {error:'unsafe'};
  return {apply(){ transposeScore(S, semis); }};
}

export { keyTonic, semitonesTo, transposeKey, transposeChord, transposeABC, canTranspose, transposeScore, planMove };

/* ===================== 키 옮기기 =====================
   Moves a whole score to another key: notes, chord names and key signature
   together. The ABC text is rewritten in place, so section comments
   (% verse), voice blocks and line layout survive. Going through toABC()
   would drop them, and YuE2 reads them as song structure. */
import { BASE, LETTERS, FIFTH, LOMIDI, HIMIDI, keyInfo, parseABC } from "./score.js";

const mod = (v, n) => ((v % n) + n) % n;
const ACC = {'':0, '#':1, '♯':1, 'b':-1, '♭':-1};
const KEY_RE = /^(\s*)([A-Ga-g])([#b♯♭]?)([\s\S]*)$/;
const isUnkeyed = k => /^\s*(none|hp)/i.test(String(k || ''));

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
/* New key name plus how many staff steps every note travels. Same mode, so
   shifting by `steps` under the new signature lands exactly `semis` away. */
function transposeKey(kstr, semis){
  const src = String(kstr || 'C');
  if(isUnkeyed(src)) return null;
  const m = KEY_RE.exec(src);
  if(!m) return null;
  const L = m[2].toUpperCase(), a = ACC[m[3]];
  const fifths = FIFTH[L] + 7 * a;
  const modeOffset = keyInfo(src).n - fifths;
  if(Math.abs(fifths + modeOffset) > 7) return null;
  const tonic = 60 + BASE[L] + a, target = tonic + semis;
  if(mod(semis, 12) === 0) return {key:src, steps:7 * semis / 12};
  let best = null;
  for(const letter of LETTERS) for(const acc of [0, 1, -1]){
    if(mod(BASE[letter] + acc - target, 12)) continue;
    const n = FIFTH[letter] + 7 * acc + modeOffset;
    if(Math.abs(n) > 7) continue;
    // Six sharps or six flats is a tie: F♯ major and E♭ minor, as in the key list.
    const score = Math.abs(n) + (n === 6 && modeOffset === -3 ? .5 : 0) + (n === -6 && modeOffset !== -3 ? .5 : 0);
    if(!best || score < best.score) best = {letter, acc, score};
  }
  if(!best) return null;
  const oct = (target - best.acc - BASE[best.letter]) / 12;
  const steps = (oct * 7 + LETTERS.indexOf(best.letter)) - (5 * 7 + LETTERS.indexOf(L));
  return {key:m[1] + best.letter + (best.acc > 0 ? '#' : best.acc < 0 ? 'b' : '') + m[4], steps};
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
/* "F#m7/C#" moves both names. Text that is not a chord (N.C.) is left alone. */
function transposeChord(text, semis, kstr){
  const m = /^([A-G])([#b♯♭]?)((?:maj|min|dim|aug|sus|add|alt|no|[mM]|[-+°ø△Δ]|[#b♯♭]?\d+|[(),\s])*)(?:\/([A-G])([#b♯♭]?))?$/.exec(text);
  if(!m) return text;
  const moved = transposeKey(kstr, semis);
  const steps = moved ? moved.steps : null;
  const flats = moved ? keyInfo(moved.key).n < 0 : /[b♭]/.test(m[2]);
  return transposeRoot(m[1], m[2], semis, steps, flats) + m[3]
    + (m[4] ? '/' + transposeRoot(m[4], m[5], semis, steps, flats) : '');
}

/* Rewrites only pitches, chord names and K: fields. Returns null when the
   text cannot be moved this way (no key signature to spell against). */
function transposeText(text, semis){
  let from = null, to = null, steps = 0, kstr = 'C', failed = false, inBody = false;
  function setKey(value){
    const moved = transposeKey(value, semis);
    if(!moved){ failed = true; return value; }
    kstr = value; steps = moved.steps;
    from = keyInfo(value).acc; to = keyInfo(moved.key).acc;
    return moved.key;
  }
  function pitches(s){
    return s.replace(/([\^_=]*)([A-Ga-g])([,']*)/g, (_, marks, ch, marksOct) => {
      const L = ch.toUpperCase();
      let oct = ch === L ? 4 : 5;
      for(const c of marksOct) oct += c === "'" ? 1 : -1;
      const pos = oct * 7 + LETTERS.indexOf(L) + steps;
      const letter = LETTERS[mod(pos, 7)], o = Math.floor(pos / 7);
      let out = '';
      if(marks){
        let a = 0;
        for(const c of marks) a = c === '^' ? a + 1 : c === '_' ? a - 1 : 0;
        const b = a - from[L] + to[letter];
        if(Math.abs(b) > 2) failed = true;
        out = b > 0 ? '^'.repeat(b) : b < 0 ? '_'.repeat(-b) : '=';
      }
      return out + (o >= 5 ? letter.toLowerCase() + "'".repeat(o - 5) : letter + ','.repeat(4 - o));
    });
  }
  function music(s){
    const token = /"([^"]*)"?|![^!]*!?|\+[^+]*\+?|\[([A-Za-z]):([^\]]*)\]|[\^_=]*[A-Ga-g][,']*|[\s\S]/g;
    return s.replace(token, (t, quoted, field, value) => {
      if(t[0] === '"'){
        const name = quoted.trim();
        if(!name || /^[\^_<>@]/.test(name)) return t;
        return t.replace(name, () => transposeChord(name, semis, kstr));
      }
      if(t[0] === '!' || t[0] === '+') return t;
      if(field) return field === 'K' ? '[K:' + setKey(value) + ']' : t;
      return /[A-Ga-g]/.test(t) ? pitches(t) : t;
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
    if(m && (!inBody || 'VKLMQTIWwsm'.includes(m[1]))){
      if(m[1] !== 'K') return raw;
      inBody = true;
      return 'K:' + setKey(m[2].trim() ? m[2] : 'C') + rest;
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
/* The rewritten text is only trusted after reading it back. */
function transposeABC(text, semis){
  const out = transposeText(text, semis);
  return out !== null && sameScore(parseABC(text), parseABC(out), semis) ? out : null;
}

/* Moves the open score. Nothing is clamped: squeezing notes against the edge
   of the keyboard would bend the melody, so an impossible move is refused. */
function canTranspose(voices, semis){
  return voices.every(v => v.notes.every(n => n.p + semis >= LOMIDI && n.p + semis <= HIMIDI));
}
function transposeScore(score, semis){
  if(!canTranspose(score.voices, semis)) return false;
  const key = score.meta.K, moved = transposeKey(key, semis);
  for(const v of score.voices) for(const n of v.notes) n.p += semis;
  for(const c of score.chords) c.text = transposeChord(c.text, semis, key);
  if(moved) score.meta.K = moved.key.trim();
  return true;
}

export { keyTonic, semitonesTo, transposeKey, transposeChord, transposeABC, canTranspose, transposeScore };

// Reads the useful facts out of a movie's Wikipedia article. Pure functions.

/** Remove {{templates}}, including nested ones; `keep` may turn one into text. */
export function dropTemplates(s, keep = () => '') {
  let out = '';
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('{{', i)) { stack.push(out); out = ''; i++; continue; }
    if (s.startsWith('}}', i) && stack.length) { const inner = out; out = stack.pop() + keep(inner); i++; continue; }
    out += s[i];
  }
  while (stack.length) out = stack.pop() + ' ' + out; // unbalanced braces: keep the text
  return out;
}

const keepText = (t) => {
  const [name, ...args] = t.split('|');
  const list = args.filter((a) => !/^\s*[\w-]+\s*=/.test(a));
  if (/^\s*(lang|transliteration|transl)\s*$/i.test(name)) return list.at(-1) || '';
  if (/^\s*(ill|interlanguage link)\s*$/i.test(name)) return list[0] || '';
  if (/^\s*(plainlist|unbulleted list|ubl|ublist|hlist|flatlist|nowrap|nobr|small)\s*$/i.test(name)) return '\n' + list.join('\n') + '\n';
  return ' ';
};

const noRefs = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[\s\S]*?<\/ref>/gi, '');

export function plain(s) {
  return noRefs(s)
    .replace(/\[\[(?:File|Image):(?:[^[\]]|\[\[[^\]]*\]\])*\]\]/gi, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\S+ ?([^\]]*)\]/g, '$1')
    .replace(/'{2,}/g, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/&amp;/g, '&');
}

/** The article's info panel as { field: wikitext }. */
export function infobox(text) {
  const at = text.search(/\{\{\s*Infobox[ _](?:film|animanga|television|Hollywood cartoon)/i);
  if (at < 0) return {};
  const parts = [];
  let depth = 0, cur = '';
  for (let i = at + 2; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (two === '{{' || two === '[[') { depth++; cur += two; i++; continue; }
    if (two === '}}' || two === ']]') { if (!depth) break; depth--; cur += two; i++; continue; }
    if (text[i] === '|' && !depth) { parts.push(cur); cur = ''; continue; }
    cur += text[i];
  }
  parts.push(cur);
  const box = {};
  for (const p of parts.slice(1)) { const e = p.indexOf('='); if (e > 0) box[p.slice(0, e).trim().toLowerCase()] = p.slice(e + 1).trim(); }
  return box;
}

const names = (v = '') => plain(dropTemplates(noRefs(v), keepText)).split(/\n|\*|•|, /)
  .map((x) => x.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim())
  .filter((x) => x.length > 2 && x.length < 40 && !/^(see below|various|uncredited)/i.test(x));

function section(text, re) {
  const m = re.exec(text);
  if (!m) return '';
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/\n==[^=]/);
  return end < 0 ? rest : rest.slice(0, end);
}

/** What the title means in English, when the article says so. */
export function meaning(lead) {
  const m = /\{\{\s*(?:translation|trans|lit|literal translation|literally|gloss)\s*\|(?:\s*lk\s*=\s*\w+\s*\|)?\s*([^|{}]+)/i.exec(lead)
    || /(?:\|\s*translation|\|\s*lit)\s*=\s*([^|{}\n]+)/i.exec(lead)
    || /\b(?:transl\.|translated as|lit\.|meaning|translates to)\s*['"“‘]{1,5}([^'"”’\n]{2,60})/i.exec(lead.replace(/&nbsp;/g, ' ').replace(/'{2,}/g, ''));
  return m ? plain(m[1]).replace(/\(.*?\)/g, '').replace(/[[\]]/g, '').replace(/["“”]/g, '').trim().slice(0, 60) : '';
}

const STOP = new Set(`a an the and or but nor so yet of in on at to from by for with without about into onto over under after before while during until since as is are was were be been being am do does did done has have had having he she it they them his him her hers its their theirs himself herself itself themselves we us our you your i me my mine who whom whose which what that this these those there here when where why how all any both each few more most other others some such no not only own same than too very can could will would shall should may might must just also then once again ever never always however later soon meanwhile eventually finally instead upon off out up down back away through between against among around along across behind beyond near another every still even now already film movie story plot scene character characters because if though although whether despite due per via etc`.split(/\s+/));

const IRREGULAR = new Map(`men man,women woman,children child,wives wife,knives knife,wolves wolf,thieves thief,lives life,mice mouse,teeth tooth,feet foot,shot shoot,fought fight,fights fight,stole steal,stolen steal,drove drive,driven drive,flew fly,flown fly,drowned drown,sang sing,sung sing,swam swim,rode ride,ran run,slept sleep,wrote write,written write,drank drinking,ate eat,eaten eat,killed kill,kills kill,died die,dies die,dying die,marries marry,armies army,caught catch,kissed kiss,froze freeze,lying lie,lies lie,lied lie,heroes hero,policemen policeman,ties tie,news news,glasses glasses,gas gas,buses bus,heiress heir,arrested arrest,murdered murder,poisoned poison,kidnapped kidnap,kidnaps kidnap,escaped escape,married marry,haunted haunted,investigates investigate,investigating investigate,wrestlers wrestler,dreams dream,dreaming dream,exploded explode,burned burn,burnt burn,robbed rob,stabbed stab,stealing steal,smuggled smuggle`.split(',').map((p) => p.split(' ')));

/** Singular nouns and present-tense verbs, so "wolves" and "wolf" count as one word. */
export function lemma(w) {
  if (IRREGULAR.has(w)) return IRREGULAR.get(w);
  if (w.length < 4 || /(ss|us|is)$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ch|sh|ss|x|z)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

/**
 * Everyday words with [word, count, where it first appears 0..100]. Two-word phrases are
 * included. Names of people and places (capitals inside a sentence) are left out.
 */
export function plotWords(wikitext) {
  const text = plain(dropTemplates(wikitext)).replace(/^[=*#:;{|!].*$/gm, ' ');
  const toks = text.match(/[A-Za-z][A-Za-z'’]*|[.!?,;](?=\s)|\n/g) || [];
  const total = toks.filter((x) => /^[A-Za-z]/.test(x)).length || 1;
  const seen = new Map();
  let start = true, n = 0, prev = '';
  const add = (w) => { const g = seen.get(w); if (g) g[0]++; else seen.set(w, [1, Math.round((n / total) * 100)]); };
  for (const tok of toks) {
    if (!/^[A-Za-z]/.test(tok)) { if (!/[,;]/.test(tok)) start = true; prev = ''; continue; }
    n++;
    const raw = tok.replace(/['’]s$/, '').replace(/['’]/g, '');
    const named = /^[A-Z]/.test(raw) && !start;
    start = false;
    const lo = raw.toLowerCase();
    if (named || lo.length < 3 || STOP.has(lo)) { prev = ''; continue; }
    const w = lemma(lo);
    add(w);
    if (prev) add(prev + ' ' + w);
    prev = w;
  }
  return [...seen].map(([w, [c, at]]) => [w, c, at]);
}

const GENRE = /\b(horror|comedy|romance|romantic|musical|war|crime|heist|superhero|science fiction|fantasy|sports|action|thriller|western|animated|biographical|mystery|spy|gangster|martial arts|dance|disaster|zombie|vampire|ghost|monster|prison|historical|adventure|drama)\b/g;

export function parseArticle(page, raw) {
  const text = noRefs(raw);
  const box = infobox(text);
  const leadRaw = text.split(/\n==[^=]/)[0];
  const lead = plain(dropTemplates(leadRaw));
  let plot = section(text, /\n==\s*(?:Plot(?: summary| synopsis| and setting)?|Synopsis|Premise|Story(?:line)?|Overview)\s*==[^\n]*\n/i);
  const hasPlot = plain(dropTemplates(plot)).length > 200;
  if (!hasPlot) plot = lead;
  const cats = [...text.matchAll(/\[\[Category:([^|\]]+)/g)].map((m) => m[1].trim());
  // "Films about sharks", "Films set on ships": Wikipedia's own one-word summaries of a movie.
  const tags = cats.map((c) => /\b(?:about|set in|set on|set at|featuring|involving) (.+)$/i.exec(c)?.[1]).filter(Boolean)
    .map((c) => c.replace(/^(the|a|an) /i, '').toLowerCase()).filter((c) => !/novel|book|\d{4}|works by|television|play/.test(c)).slice(0, 25);
  return {
    t: page.replace(/ \((?:[^()]*\b(?:film|movie|series|anime|manga|franchise|TV)\b[^()]*|\d{4})\)$/i, ''),
    y: +(/\b(19\d\d|20\d\d)\b/.exec(box.released || box.first || lead)?.[1] || 0),
    tr: meaning(leadRaw),
    stars: names(box.starring || box.voices).slice(0, 4),
    dir: names(box.director || box.directors).slice(0, 2),
    langs: plain(dropTemplates(box.language || '', keepText)).toLowerCase().match(/english|hindi|telugu|tamil|malayalam|kannada|japanese/g) || [],
    genres: [...new Set(cats.flatMap((c) => c.toLowerCase().match(GENRE) || []))].slice(0, 8),
    tags, hasPlot,
    w: plotWords(plot),
  };
}

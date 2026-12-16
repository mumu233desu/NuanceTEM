interface Env {
  MW_COLLEGIATE_KEY?: string;
  MW_THESAURUS_KEY?: string;
  MW_API_KEY?: string;
}

interface EnDefinition {
  pos: string;
  def: string;
}

interface DictEnrichData {
  en_definitions?: EnDefinition[];
  examples?: string[];
  audio_url?: string;
  etymology?: string;
  syns_note?: string;
  synonyms?: string[];
  antonyms?: string[];
}

function cleanMwText(text: string): string {
  if (!text) return '';
  let s = text
    .replace(/\{bc\}/g, '')
    .replace(/\{ldquo\}|\{rdquo\}/g, '"')
    .replace(/\{p_br\}/g, ' ')
    .replace(/\{\/?(?:b|it|sc|sup|inf|wi|qword|phrase|parahw)\}/g, '')
    .replace(/\{gloss\}/g, '(')
    .replace(/\{\/gloss\}/g, ')');

  s = s.replace(
    /\{(?:sx|d_link|a_link|et_link|i_link|mat|dxt)\|([^|}]+)(?:\|[^}]*)?\}/g,
    '$1'
  );
  s = s.replace(/\b([a-zA-Z-]+):\d+\b/g, '$1');
  s = s.replace(/\{(?:dx|dx_def|dx_ety|ma)\}.*?\{\/(?:dx|dx_def|dx_ety|ma)\}/g, '');
  s = s.replace(/\{[^}]+\}/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

function buildMwAudioUrl(audioId: string): string {
  if (!audioId) return '';
  let subdir = audioId[0];
  if (audioId.startsWith('bix')) subdir = 'bix';
  else if (audioId.startsWith('gg')) subdir = 'gg';
  else if (!/^[a-zA-Z]/.test(audioId[0])) subdir = 'number';
  return `https://media.merriam-webster.com/audio/prons/en/us/mp3/${subdir}/${audioId}.mp3`;
}

function extractVisFromDt(dtList: unknown, outExamples: string[], limit = 3): void {
  if (!Array.isArray(dtList)) return;
  for (const item of dtList) {
    if (outExamples.length >= limit) return;
    if (!Array.isArray(item) || item.length < 2) continue;
    const [tag, val] = item;
    if (tag === 'vis' && Array.isArray(val)) {
      for (const ex of val) {
        if (outExamples.length >= limit) return;
        if (ex && typeof ex === 'object' && typeof (ex as any).t === 'string') {
          const cleaned = cleanMwText((ex as any).t);
          if (cleaned && !outExamples.includes(cleaned)) {
            outExamples.push(cleaned);
          }
        }
      }
    } else if (tag === 'uns' && Array.isArray(val)) {
      for (const sub of val) {
        extractVisFromDt(sub, outExamples, limit);
      }
    }
  }
}

function extractCollegiateFields(data: unknown, targetWord: string): DictEnrichData {
  if (!Array.isArray(data) || data.length === 0 || typeof data[0] === 'string') {
    return {};
  }

  const dictEntries = data.filter((e): e is Record<string, any> => Boolean(e && typeof e === 'object'));
  const tl = targetWord.toLowerCase();
  const exact = dictEntries.filter(
    (e) => String(e?.meta?.id || '').split(':')[0].toLowerCase() === tl
  );
  const entriesToUse = exact.length > 0 ? exact.slice(0, 3) : dictEntries.slice(0, 1);

  const en_definitions: EnDefinition[] = [];
  const examples: string[] = [];
  let audio_url = '';
  let etymology = '';
  let syns_note = '';

  for (const entry of entriesToUse) {
    if (!audio_url) {
      const prs = entry?.hwi?.prs;
      if (Array.isArray(prs)) {
        for (const pr of prs) {
          const audioId = pr?.sound?.audio;
          if (typeof audioId === 'string' && audioId) {
            audio_url = buildMwAudioUrl(audioId);
            break;
          }
        }
      }
    }

    const pos = typeof entry.fl === 'string' ? entry.fl : '';
    if (Array.isArray(entry.shortdef)) {
      for (const s of entry.shortdef.slice(0, 2)) {
        if (en_definitions.length < 4 && typeof s === 'string' && s) {
          en_definitions.push({ pos, def: s });
        }
      }
    }

    if (en_definitions.length === 0 && Array.isArray(entry.cxs)) {
      for (const cx of entry.cxs.slice(0, 2)) {
        const cxl = typeof cx?.cxl === 'string' ? cx.cxl.trim() : '';
        const targets = Array.isArray(cx?.cxtis)
          ? cx.cxtis.map((t: any) => String(t?.cxt || '').trim()).filter(Boolean)
          : [];
        if (cxl && targets.length > 0) {
          en_definitions.push({ pos, def: `${cxl} ${targets.join(', ')}` });
        }
      }
    }

    if (examples.length < 3 && Array.isArray(entry.def)) {
      for (const dblock of entry.def) {
        if (!Array.isArray(dblock?.sseq)) continue;
        for (const sseqGroup of dblock.sseq) {
          if (!Array.isArray(sseqGroup)) continue;
          for (const senseItem of sseqGroup) {
            if (!Array.isArray(senseItem) || senseItem.length < 2) continue;
            const [kind, payload] = senseItem;
            if (kind === 'sense' && payload && typeof payload === 'object') {
              extractVisFromDt((payload as any).dt, examples, 3);
            } else if (kind === 'pseq' && Array.isArray(payload)) {
              for (const sub of payload) {
                if (Array.isArray(sub) && sub.length >= 2 && sub[1] && typeof sub[1] === 'object') {
                  extractVisFromDt((sub[1] as any).dt, examples, 3);
                }
              }
            }
          }
        }
      }
    }

    if (!syns_note && Array.isArray(entry.syns)) {
      const parts: string[] = [];
      for (const sy of entry.syns) {
        if (Array.isArray(sy?.pt)) {
          for (const p of sy.pt) {
            if (Array.isArray(p) && p.length >= 2 && p[0] === 'text' && typeof p[1] === 'string') {
              parts.push(cleanMwText(p[1]));
            }
          }
        }
      }
      if (parts.length > 0) {
        syns_note = parts.join(' ').slice(0, 380);
      }
    }

    if (!etymology && Array.isArray(entry.et)) {
      const parts: string[] = [];
      for (const e of entry.et) {
        if (Array.isArray(e) && e.length >= 2 && e[0] === 'text' && typeof e[1] === 'string') {
          parts.push(cleanMwText(e[1]));
        }
      }
      if (parts.length > 0) {
        etymology = parts.join(' ').slice(0, 260);
      }
    }
  }

  const out: DictEnrichData = {};
  if (en_definitions.length > 0) out.en_definitions = en_definitions;
  if (examples.length > 0) out.examples = examples;
  if (audio_url) out.audio_url = audio_url;
  if (etymology) out.etymology = etymology;
  if (syns_note) out.syns_note = syns_note;
  return out;
}

function extractThesaurusFields(data: unknown, targetWord: string): DictEnrichData {
  if (!Array.isArray(data) || data.length === 0 || typeof data[0] === 'string') {
    return {};
  }

  const dictEntries = data.filter((e): e is Record<string, any> => Boolean(e && typeof e === 'object'));
  const tl = targetWord.toLowerCase();
  const exact = dictEntries.filter(
    (e) => String(e?.meta?.id || '').split(':')[0].toLowerCase() === tl
  );
  const entriesToUse = exact.length > 0 ? exact.slice(0, 2) : dictEntries.slice(0, 1);

  const synonyms: string[] = [];
  const antonyms: string[] = [];
  const seenSyn = new Set<string>();
  const seenAnt = new Set<string>();

  for (const entry of entriesToUse) {
    const meta = entry.meta || {};
    if (Array.isArray(meta.syns)) {
      for (const group of meta.syns) {
        if (!Array.isArray(group)) continue;
        for (const w of group) {
          const wl = String(w).trim();
          if (wl && !seenSyn.has(wl.toLowerCase())) {
            seenSyn.add(wl.toLowerCase());
            synonyms.push(wl);
            if (synonyms.length >= 8) break;
          }
        }
        if (synonyms.length >= 8) break;
      }
    }

    if (Array.isArray(meta.ants)) {
      for (const group of meta.ants) {
        if (!Array.isArray(group)) continue;
        for (const w of group) {
          const wl = String(w).trim();
          if (wl && !seenAnt.has(wl.toLowerCase())) {
            seenAnt.add(wl.toLowerCase());
            antonyms.push(wl);
            if (antonyms.length >= 6) break;
          }
        }
        if (antonyms.length >= 6) break;
      }
    }
  }

  const out: DictEnrichData = {};
  if (synonyms.length > 0) out.synonyms = synonyms;
  if (antonyms.length > 0) out.antonyms = antonyms;
  return out;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const word = (url.searchParams.get('word') || '').trim();

  if (!word || word.length > 64) {
    return Response.json({ ok: false, message: 'Invalid word parameter' }, { status: 400 });
  }

  const collegiateKey = (context.env.MW_COLLEGIATE_KEY || context.env.MW_API_KEY || '').trim();
  const thesaurusKey = (context.env.MW_THESAURUS_KEY || '').trim();

  if (!collegiateKey && !thesaurusKey) {
    return Response.json({ ok: false, configured: false });
  }

  let quotaExceeded = false;

  const fetchEndpoint = async (endpoint: 'collegiate' | 'thesaurus', key: string) => {
    if (!key) return null;
    const mwUrl = `https://www.dictionaryapi.com/api/v3/references/${endpoint}/json/${encodeURIComponent(word)}?key=${encodeURIComponent(key)}`;
    const resp = await fetch(mwUrl, { headers: { 'User-Agent': 'NuanceTEM-DictProxy/1.0' } });
    if (resp.status === 403 || resp.status === 429) {
      quotaExceeded = true;
      return null;
    }
    if (!resp.ok) return null;
    return resp.json();
  };

  try {
    const [colRaw, thesRaw] = await Promise.all([
      fetchEndpoint('collegiate', collegiateKey),
      fetchEndpoint('thesaurus', thesaurusKey),
    ]);

    if (quotaExceeded) {
      return Response.json({ ok: false, quotaExceeded: true }, { status: 429 });
    }

    const data: DictEnrichData = {
      ...(colRaw ? extractCollegiateFields(colRaw, word) : {}),
      ...(thesRaw ? extractThesaurusFields(thesRaw, word) : {}),
    };

    return Response.json(
      { ok: true, word, data },
      {
        headers: {
          'Cache-Control': 'public, max-age=86400',
        },
      }
    );
  } catch (err: any) {
    return Response.json(
      { ok: false, message: err?.message || 'Dictionary fetch failed' },
      { status: 502 }
    );
  }
};

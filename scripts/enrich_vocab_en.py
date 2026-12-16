"""
Offline English-English dictionary & thesaurus enrichment script for NuanceTEM vocab books.
Caches full raw Merriam-Webster JSON responses locally (never downloads audio binaries)
and extracts clean structured fields into the target vocab JSON.

Usage:
  # Option 1: Merriam-Webster Collegiate Dictionary + Collegiate Thesaurus
  # (Free non-commercial tier: 1,000 queries/day per API key)
  set MW_COLLEGIATE_KEY=your_collegiate_key
  set MW_THESAURUS_KEY=your_thesaurus_key
  python scripts/enrich_vocab_en.py --source mw --limit 150 --workers 4

  # Re-extract from local raw JSON cache without making any network requests:
  python scripts/enrich_vocab_en.py --source mw --rebuild-only

  # Option 2: Free Dictionary API (Wiktionary-backed, no key required)
  python scripts/enrich_vocab_en.py --source freedict --limit 500
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DEFAULT_VOCAB_PATH = os.path.join(ROOT_DIR, "public", "data", "vocab", "core_vocab.json")
CACHE_DIR = os.path.join(ROOT_DIR, "scripts", "cache", "mw_raw")
UA = "NuanceTEM-DictEnricher/2.1"


def safe_cache_name(word: str) -> str:
    return re.sub(r"[^a-zA-Z0-9._-]", "_", word.lower().strip())


def fetch_json(url: str, retries: int = 2):
    last_err = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code in (403, 429) or e.code < 500:
                raise
            last_err = e
        except (urllib.error.URLError, TimeoutError) as e:
            last_err = e
        if attempt < retries:
            time.sleep(0.6 * (attempt + 1))
    raise last_err  # type: ignore[misc]


def clean_mw_text(text: str) -> str:
    """Strip Merriam-Webster inline formatting & cross-reference tokens."""
    if not text:
        return ""
    s = text
    s = s.replace("{bc}", "").replace("{ldquo}", '"').replace("{rdquo}", '"')
    s = s.replace("{p_br}", " ").replace("{b}", "").replace("{/b}", "")
    s = s.replace("{it}", "").replace("{/it}", "")
    s = s.replace("{sc}", "").replace("{/sc}", "")
    s = s.replace("{sup}", "").replace("{/sup}", "")
    s = s.replace("{inf}", "").replace("{/inf}", "")
    s = s.replace("{wi}", "").replace("{/wi}", "")
    s = s.replace("{qword}", "").replace("{/qword}", "")
    s = s.replace("{phrase}", "").replace("{/phrase}", "")
    s = s.replace("{parahw}", "").replace("{/parahw}", "")
    s = s.replace("{gloss}", "(").replace("{/gloss}", ")")
    # Cross-reference tags: {sx|word|id|num}, {d_link|word|id}, {a_link|word}, {et_link|word|id}, {i_link|word|id}
    s = re.sub(r"\{(?:sx|d_link|a_link|et_link|i_link|mat|dxt)\|([^|}]+)(?:\|[^}]*)?\}", r"\1", s)
    # Strip trailing MW homograph numbers like round:5 -> round
    s = re.sub(r"\b([a-zA-Z-]+):\d+\b", r"\1", s)
    # Remove remaining {dx}...{/dx}, {dx_def}...{/dx_def}, {dx_ety}...{/dx_ety}, {ma}...{/ma}
    s = re.sub(r"\{(?:dx|dx_def|dx_ety|ma)\}.*?\{/(?:dx|dx_def|dx_ety|ma)\}", "", s)
    # Catch-all for any leftover {tag}
    s = re.sub(r"\{[^}]+\}", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def build_mw_audio_url(audio_id: str) -> str:
    if not audio_id:
        return ""
    if audio_id.startswith("bix"):
        subdir = "bix"
    elif audio_id.startswith("gg"):
        subdir = "gg"
    elif not audio_id[0].isalpha():
        subdir = "number"
    else:
        subdir = audio_id[0]
    return f"https://media.merriam-webster.com/audio/prons/en/us/mp3/{subdir}/{audio_id}.mp3"


def extract_vis_from_dt(dt_list, out_examples: list[str], limit: int = 3):
    if not isinstance(dt_list, list):
        return
    for item in dt_list:
        if len(out_examples) >= limit:
            return
        if not isinstance(item, list) or len(item) < 2:
            continue
        tag, val = item[0], item[1]
        if tag == "vis" and isinstance(val, list):
            for ex in val:
                if len(out_examples) >= limit:
                    return
                if isinstance(ex, dict) and ex.get("t"):
                    cleaned = clean_mw_text(ex["t"])
                    if cleaned and cleaned not in out_examples:
                        out_examples.append(cleaned)
        elif tag == "uns" and isinstance(val, list):
            for sub in val:
                extract_vis_from_dt(sub, out_examples, limit)


def extract_collegiate_fields(data, target_word: str = "") -> dict:
    if not isinstance(data, list) or not data or isinstance(data[0], str):
        return {}

    en_definitions: list[dict] = []
    examples: list[str] = []
    audio_url = ""
    etymology = ""
    syns_note = ""

    dict_entries = [e for e in data if isinstance(e, dict)]
    if target_word:
        tl = target_word.lower()
        exact = [
            e for e in dict_entries
            if e.get("meta", {}).get("id", "").split(":")[0].lower() == tl
        ]
        entries_to_use = exact[:3] if exact else dict_entries[:1]
    else:
        entries_to_use = dict_entries[:2]

    for entry in entries_to_use:
        # Audio URL from first available pronunciation
        if not audio_url:
            prs = entry.get("hwi", {}).get("prs", [])
            for pr in prs:
                if isinstance(pr, dict) and isinstance(pr.get("sound"), dict):
                    audio_id = pr["sound"].get("audio", "")
                    if audio_id:
                        audio_url = build_mw_audio_url(audio_id)
                        break

        # Short definitions
        pos = entry.get("fl", "")
        for s in entry.get("shortdef", [])[:2]:
            if len(en_definitions) < 4 and s:
                en_definitions.append({"pos": pos, "def": s})

        # Cross-reference fallback (e.g., British spelling variants like diarrhoea -> diarrhea)
        if not en_definitions and isinstance(entry.get("cxs"), list):
            for cx in entry["cxs"][:2]:
                if not isinstance(cx, dict):
                    continue
                cxl = cx.get("cxl", "").strip()
                targets = [t.get("cxt", "").strip() for t in cx.get("cxtis", []) if isinstance(t, dict) and t.get("cxt")]
                if cxl and targets:
                    en_definitions.append({"pos": pos, "def": f"{cxl} {', '.join(targets)}"})

        # Verbal illustrations (vis) inside def -> sseq -> sense -> dt
        if len(examples) < 3:
            for dblock in entry.get("def", []):
                if not isinstance(dblock, dict):
                    continue
                for sseq_group in dblock.get("sseq", []):
                    for sense_item in sseq_group:
                        if isinstance(sense_item, list) and len(sense_item) >= 2:
                            kind, payload = sense_item[0], sense_item[1]
                            if kind == "sense" and isinstance(payload, dict):
                                extract_vis_from_dt(payload.get("dt", []), examples, 3)
                            elif kind == "pseq" and isinstance(payload, list):
                                for sub in payload:
                                    if isinstance(sub, list) and len(sub) >= 2 and isinstance(sub[1], dict):
                                        extract_vis_from_dt(sub[1].get("dt", []), examples, 3)

        # Synonym nuance note (syns)
        if not syns_note and isinstance(entry.get("syns"), list):
            parts = []
            for sy in entry["syns"]:
                if isinstance(sy, dict) and isinstance(sy.get("pt"), list):
                    for p in sy["pt"]:
                        if isinstance(p, list) and len(p) >= 2 and p[0] == "text":
                            parts.append(clean_mw_text(p[1]))
            if parts:
                syns_note = " ".join(parts)[:380]

        # Etymology (et)
        if not etymology and isinstance(entry.get("et"), list):
            parts = []
            for e in entry["et"]:
                if isinstance(e, list) and len(e) >= 2 and e[0] == "text":
                    parts.append(clean_mw_text(e[1]))
            if parts:
                etymology = " ".join(parts)[:260]

    result = {}
    if en_definitions:
        result["en_definitions"] = en_definitions
    if examples:
        result["examples"] = examples
    if audio_url:
        result["audio_url"] = audio_url
    if etymology:
        result["etymology"] = etymology
    if syns_note:
        result["syns_note"] = syns_note
    return result


def extract_thesaurus_fields(data, target_word: str = "") -> dict:
    if not isinstance(data, list) or not data or isinstance(data[0], str):
        return {}

    synonyms: list[str] = []
    antonyms: list[str] = []
    seen_syn: set[str] = set()
    seen_ant: set[str] = set()

    dict_entries = [e for e in data if isinstance(e, dict)]
    if target_word:
        tl = target_word.lower()
        exact = [
            e for e in dict_entries
            if e.get("meta", {}).get("id", "").split(":")[0].lower() == tl
        ]
        entries_to_use = exact[:2] if exact else dict_entries[:1]
    else:
        entries_to_use = dict_entries[:2]

    for entry in entries_to_use:
        meta = entry.get("meta", {})
        for group in meta.get("syns", []):
            if not isinstance(group, list):
                continue
            for w in group:
                wl = str(w).strip()
                if wl and wl.lower() not in seen_syn:
                    seen_syn.add(wl.lower())
                    synonyms.append(wl)
                    if len(synonyms) >= 8:
                        break
            if len(synonyms) >= 8:
                break

        for group in meta.get("ants", []):
            if not isinstance(group, list):
                continue
            for w in group:
                wl = str(w).strip()
                if wl and wl.lower() not in seen_ant:
                    seen_ant.add(wl.lower())
                    antonyms.append(wl)
                    if len(antonyms) >= 6:
                        break
            if len(antonyms) >= 6:
                break

    result = {}
    if synonyms:
        result["synonyms"] = synonyms
    if antonyms:
        result["antonyms"] = antonyms
    return result


def cache_path_for(endpoint: str, word: str) -> str:
    subdir = os.path.join(CACHE_DIR, endpoint)
    os.makedirs(subdir, exist_ok=True)
    return os.path.join(subdir, f"{safe_cache_name(word)}.json")


def fetch_mw_word_to_cache(word: str, collegiate_key: str, thesaurus_key: str, delay: float) -> tuple[str, int, int, int | None]:
    """Fetch uncached endpoints for a word. Returns (word, col_calls, thes_calls, quota_err_code)."""
    col_calls = 0
    thes_calls = 0

    if collegiate_key:
        cp = cache_path_for("collegiate", word)
        if not os.path.exists(cp):
            url = f"https://www.dictionaryapi.com/api/v3/references/collegiate/json/{urllib.parse.quote(word)}?key={collegiate_key}"
            try:
                data = fetch_json(url)
                with open(cp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
                col_calls = 1
                time.sleep(delay)
            except urllib.error.HTTPError as e:
                if e.code in (403, 429):
                    return word, col_calls, thes_calls, e.code
            except (urllib.error.URLError, TimeoutError):
                pass

    if thesaurus_key:
        tp = cache_path_for("thesaurus", word)
        if not os.path.exists(tp):
            url = f"https://www.dictionaryapi.com/api/v3/references/thesaurus/json/{urllib.parse.quote(word)}?key={thesaurus_key}"
            try:
                data = fetch_json(url)
                with open(tp, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
                thes_calls = 1
                time.sleep(delay)
            except urllib.error.HTTPError as e:
                if e.code in (403, 429):
                    return word, col_calls, thes_calls, e.code
            except (urllib.error.URLError, TimeoutError):
                pass

    return word, col_calls, thes_calls, None


def lookup_freedict(word: str) -> dict:
    url = f"https://api.dictionaryapi.dev/api/v2/entries/en/{urllib.parse.quote(word)}"
    data = fetch_json(url)
    if not isinstance(data, list):
        return {}
    defs: list[dict] = []
    examples: list[str] = []
    for entry in data[:1]:
        for m in entry.get("meanings", [])[:3]:
            pos = m.get("partOfSpeech", "")
            for d in m.get("definitions", [])[:2]:
                txt = d.get("definition", "").strip()
                if txt:
                    defs.append({"pos": pos, "def": txt})
                ex = d.get("example", "").strip()
                if ex and len(examples) < 3:
                    examples.append(ex)
    out = {}
    if defs:
        out["en_definitions"] = defs[:4]
    if examples:
        out["examples"] = examples
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", choices=["mw", "freedict"], default="mw")
    parser.add_argument("--book", default=DEFAULT_VOCAB_PATH)
    parser.add_argument("--limit", type=int, default=150, help="Max new words to fetch per run")
    parser.add_argument("--workers", type=int, default=4, help="Concurrent worker threads for MW fetching")
    parser.add_argument("--delay", type=float, default=0.1)
    parser.add_argument("--rebuild-only", action="store_true", help="Only re-extract from local raw JSON cache")
    args = parser.parse_args()

    collegiate_key = os.environ.get("MW_COLLEGIATE_KEY", "").strip() or os.environ.get("MW_API_KEY", "").strip()
    thesaurus_key = os.environ.get("MW_THESAURUS_KEY", "").strip()

    if args.source == "mw" and not args.rebuild_only and not (collegiate_key or thesaurus_key):
        raise SystemExit(
            "Set MW_COLLEGIATE_KEY (or MW_API_KEY) and/or MW_THESAURUS_KEY, or pass --rebuild-only."
        )

    with open(args.book, "r", encoding="utf-8") as f:
        items = json.load(f)

    net_calls = {"collegiate": 0, "thesaurus": 0}
    quota_hit = False

    if args.source == "freedict":
        for item in items:
            if item.get("en_definitions"):
                continue
            if net_calls["collegiate"] >= args.limit:
                break
            net_calls["collegiate"] += 1
            try:
                fields = lookup_freedict(item["target_word"])
                if fields:
                    item.update(fields)
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
                pass
            time.sleep(args.delay)
    else:
        if not args.rebuild_only:
            pending_words = []
            for item in items:
                w = item["target_word"]
                needs_col = bool(collegiate_key) and not os.path.exists(cache_path_for("collegiate", w))
                needs_thes = bool(thesaurus_key) and not os.path.exists(cache_path_for("thesaurus", w))
                if needs_col or needs_thes:
                    pending_words.append(w)
                    if len(pending_words) >= args.limit:
                        break

            if pending_words:
                print(f"Fetching {len(pending_words)} uncached words with {args.workers} workers...")
                with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
                    futures = [
                        pool.submit(fetch_mw_word_to_cache, w, collegiate_key, thesaurus_key, args.delay)
                        for w in pending_words
                    ]
                    done_count = 0
                    for fut in as_completed(futures):
                        w, cc, tc, err_code = fut.result()
                        net_calls["collegiate"] += cc
                        net_calls["thesaurus"] += tc
                        done_count += 1
                        if err_code is not None:
                            print(f"HTTP {err_code} quota/rate limit reached at '{w}', cancelling remaining.")
                            quota_hit = True
                            for f_rem in futures:
                                f_rem.cancel()
                            break
                        if done_count % 50 == 0:
                            print(f"Fetched {done_count}/{len(pending_words)} words...")

        # Extract from all cached entries
        updated = 0
        for item in items:
            w = item["target_word"]
            changed = False
            cp = cache_path_for("collegiate", w)
            if os.path.exists(cp):
                with open(cp, "r", encoding="utf-8") as f:
                    c_fields = extract_collegiate_fields(json.load(f), w)
                if c_fields:
                    item.update(c_fields)
                    changed = True
            tp = cache_path_for("thesaurus", w)
            if os.path.exists(tp):
                with open(tp, "r", encoding="utf-8") as f:
                    t_fields = extract_thesaurus_fields(json.load(f), w)
                if t_fields:
                    item.update(t_fields)
                    changed = True
            if changed:
                updated += 1

        with open(args.book, "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False, indent=2)

        print(
            f"Done! updated={updated}/{len(items)}, "
            f"net_calls(collegiate={net_calls['collegiate']}, thesaurus={net_calls['thesaurus']}), "
            f"quota_hit={quota_hit}"
        )
        return

    with open(args.book, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    print(f"Done! freedict net_calls={net_calls['collegiate']}")


if __name__ == "__main__":
    main()

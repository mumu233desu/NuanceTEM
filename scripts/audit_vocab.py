import json
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
VOCAB = os.path.join(ROOT, "public", "data", "vocab", "core_vocab.json")
COL_DIR = os.path.join(ROOT, "scripts", "cache", "mw_raw", "collegiate")
THES_DIR = os.path.join(ROOT, "scripts", "cache", "mw_raw", "thesaurus")

col_count = len(os.listdir(COL_DIR)) if os.path.exists(COL_DIR) else 0
thes_count = len(os.listdir(THES_DIR)) if os.path.exists(THES_DIR) else 0
print(f"Cache files -> collegiate: {col_count}, thesaurus: {thes_count}")

with open(VOCAB, "r", encoding="utf-8") as f:
    items = json.load(f)

enriched = [x for x in items if x.get("en_definitions") or x.get("examples") or x.get("synonyms")]
with_defs = sum(1 for x in items if x.get("en_definitions"))
with_ex = sum(1 for x in items if x.get("examples"))
with_audio = sum(1 for x in items if x.get("audio_url"))
with_syn = sum(1 for x in items if x.get("synonyms"))
with_ant = sum(1 for x in items if x.get("antonyms"))
with_etym = sum(1 for x in items if x.get("etymology"))
with_syns_note = sum(1 for x in items if x.get("syns_note"))

print(
    f"JSON entries -> total={len(items)}, enriched={len(enriched)}, "
    f"defs={with_defs}, ex={with_ex}, audio={with_audio}, "
    f"syn={with_syn}, ant={with_ant}, etym={with_etym}, syns_note={with_syns_note}"
)

bad_tags = []
bad_colons = []
for x in enriched:
    texts = []
    for d in x.get("en_definitions", []):
        texts.append(d.get("def", ""))
    texts.extend(x.get("examples", []))
    if x.get("etymology"):
        texts.append(x["etymology"])
    if x.get("syns_note"):
        texts.append(x["syns_note"])
    for t in texts:
        if "{" in t or "}" in t:
            bad_tags.append((x["target_word"], t[:120]))
        if re.search(r"\b[a-zA-Z-]+:\d+\b", t):
            bad_colons.append((x["target_word"], t[:120]))

print(f"Anomalies -> brace_tags={len(bad_tags)}, homograph_colons={len(bad_colons)}")
for w, t in bad_tags[:5]:
    print("  [BRACE]", w, "->", t)
for w, t in bad_colons[:5]:
    print("  [COLON]", w, "->", t)

print("\nLast 3 enriched samples:")
for x in enriched[-3:]:
    print(f"  - {x['target_word']}: defs={len(x.get('en_definitions', []))}, ex={len(x.get('examples', []))}, syn={len(x.get('synonyms', []))}, audio={bool(x.get('audio_url'))}")

# Check any cached collegiate words that yielded no definitions
missed = []
for x in items:
    w = x["target_word"]
    p = os.path.join(COL_DIR, re.sub(r"[^a-zA-Z0-9._-]", "_", w.lower().strip()) + ".json")
    if os.path.exists(p) and not x.get("en_definitions"):
        with open(p, "r", encoding="utf-8") as cf:
            raw = json.load(cf)
        preview = raw[:4] if isinstance(raw, list) else raw
        missed.append((w, preview))

print(f"\nCached but no en_definitions: {len(missed)}")
for w, prev in missed[:5]:
    print("  [MISS]", w, "->", prev)

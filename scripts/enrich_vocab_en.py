"""
Offline English-English dictionary enrichment script for public/data/vocab/core_vocab.json.

Usage:
  # Option 1: Merriam-Webster Collegiate API (1,000 req/day free non-commercial key)
  set MW_API_KEY=your_key_here
  python scripts/enrich_vocab_en.py --source mw --limit 950

  # Option 2: Free Dictionary API (Wiktionary-backed, no key required)
  python scripts/enrich_vocab_en.py --source freedict --limit 500
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding="utf-8")

VOCAB_PATH = os.path.join(os.path.dirname(__file__), "..", "public", "data", "vocab", "core_vocab.json")
UA = "NuanceTEM-DictEnricher/1.0"


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def lookup_mw(word: str, api_key: str) -> list[dict]:
    url = f"https://www.dictionaryapi.com/api/v3/references/collegiate/json/{urllib.parse.quote(word)}?key={api_key}"
    data = fetch_json(url)
    if not isinstance(data, list) or not data or isinstance(data[0], str):
        return []
    defs: list[dict] = []
    for entry in data[:2]:
        if not isinstance(entry, dict):
            continue
        pos = entry.get("fl", "")
        for s in entry.get("shortdef", [])[:2]:
            defs.append({"pos": pos, "def": s})
    return defs[:4]


def lookup_freedict(word: str) -> list[dict]:
    url = f"https://api.dictionaryapi.dev/api/v2/entries/en/{urllib.parse.quote(word)}"
    data = fetch_json(url)
    if not isinstance(data, list):
        return []
    defs: list[dict] = []
    for entry in data[:1]:
        for m in entry.get("meanings", [])[:3]:
            pos = m.get("partOfSpeech", "")
            for d in m.get("definitions", [])[:2]:
                txt = d.get("definition", "").strip()
                if txt:
                    defs.append({"pos": pos, "def": txt})
    return defs[:4]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", choices=["mw", "freedict"], default="freedict")
    parser.add_argument("--limit", type=int, default=300)
    parser.add_argument("--delay", type=float, default=0.25)
    args = parser.parse_args()

    api_key = os.environ.get("MW_API_KEY", "").strip()
    if args.source == "mw" and not api_key:
        raise SystemExit("MW_API_KEY environment variable is required for --source mw")

    with open(VOCAB_PATH, "r", encoding="utf-8") as f:
        items = json.load(f)

    updated = 0
    processed = 0
    for item in items:
        if item.get("en_definitions"):
            continue
        if processed >= args.limit:
            break
        word = item["target_word"]
        processed += 1
        try:
            defs = lookup_mw(word, api_key) if args.source == "mw" else lookup_freedict(word)
            if defs:
                item["en_definitions"] = defs
                updated += 1
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError):
            pass
        if processed % 50 == 0:
            print(f"Processed {processed}, enriched {updated}...")
            with open(VOCAB_PATH, "w", encoding="utf-8") as f:
                json.dump(items, f, ensure_ascii=False, indent=2)
        time.sleep(args.delay)

    with open(VOCAB_PATH, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    print(f"Done! Processed {processed}, newly enriched {updated} entries.")


if __name__ == "__main__":
    main()

import json
import os
import random
import re
import sys
import pymupdf

sys.stdout.reconfigure(encoding="utf-8")

VOCAB_DIR = r"C:\Users\mumu\Downloads\vocab"
OUT_PATH = r"E:\Coding\NuanceTEM\public\data\vocab\core_vocab.json"

POS_RE = re.compile(r"^(n|v|vt|vi|adj|adv|prep|conj|pron|int|interj|num|art|aux|det|pl|abbr|phrase)\.\s*(.+)$")
WORD_IPA_RE = re.compile(r"^([A-Za-z][A-Za-z\-'\s]{0,48}?)\s*(/[^/\n]+/)\s*$")
WORD_ONLY_RE = re.compile(r"^([A-Za-z][A-Za-z\-']{1,40})$")
SKIP_LINE_RE = re.compile(r"^(Date\s*[：:]|Page-\d+)$")


def clean_line(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def extract_column_lines(page: pymupdf.Page, is_right: bool) -> list[str]:
    mid_x = page.rect.width / 2.0
    words = page.get_text("words")  # (x0, y0, x1, y1, word, block_no, line_no, word_no)
    col_words = []
    for w in words:
        x0, y0, x1, _, text = w[0], w[1], w[2], w[3], w[4]
        if is_right and x0 < mid_x - 5:
            continue
        if not is_right and x0 >= mid_x - 5:
            continue
        col_words.append((round(y0, 1), x0, x1, text))

    # Group into lines by similar y0 (within 3pt)
    col_words.sort(key=lambda t: (t[0], t[1]))
    lines_out: list[str] = []
    cur_line: list[tuple[float, float, float, str]] = []
    cur_y: float | None = None

    def flush_line():
        if not cur_line:
            return
        cur_line.sort(key=lambda t: t[1])
        parts = [cur_line[0][3]]
        has_cjk = any(re.search(r"[\u4e00-\u9fff]", t[3]) for t in cur_line)
        is_header = len(cur_line) >= 2 and cur_line[1][3].startswith("/")
        for prev, nxt in zip(cur_line, cur_line[1:]):
            gap = nxt[1] - prev[2]
            if not has_cjk and not is_header and gap > 14.0:
                parts.append("___")
            parts.append(nxt[3])
        txt = clean_line(" ".join(parts))
        if txt and not SKIP_LINE_RE.match(txt):
            lines_out.append(txt)

    for w in col_words:
        if cur_y is None or abs(w[0] - cur_y) <= 3.0:
            cur_line.append(w)
            if cur_y is None:
                cur_y = w[0]
        else:
            flush_line()
            cur_line = [w]
            cur_y = w[0]
    flush_line()
    return lines_out


def parse_lines_to_entries(lines: list[str]) -> list[dict]:
    entries: list[dict] = []
    cur: dict | None = None
    in_phrases = False

    def flush():
        nonlocal cur
        if cur and cur.get("word"):
            entries.append(cur)
        cur = None

    for i, line in enumerate(lines):
        m_wi = WORD_IPA_RE.match(line)
        if m_wi:
            flush()
            cur = {
                "word": m_wi.group(1).strip(),
                "ipa": re.sub(r"\s+", "", m_wi.group(2).strip()),
                "senses": [],
                "examples": [],
                "phrases": [],
            }
            in_phrases = False
            continue

        # Handle word without IPA on same line if next line is POS or IPA
        if WORD_ONLY_RE.match(line) and (
            i + 1 < len(lines) and (POS_RE.match(lines[i + 1]) or lines[i + 1].startswith("/"))
        ):
            flush()
            cur = {
                "word": line.strip(),
                "ipa": "",
                "senses": [],
                "examples": [],
                "phrases": [],
            }
            in_phrases = False
            continue

        if not cur:
            continue

        if line.startswith("/") and line.endswith("/") and not cur["ipa"]:
            cur["ipa"] = re.sub(r"\s+", "", line)
            continue

        if line == "关联短语":
            in_phrases = True
            continue

        if in_phrases:
            cur["phrases"].append(line)
            continue

        if POS_RE.match(line):
            cur["senses"].append(line)
            continue

        # Continuation of Chinese meaning (has CJK chars and no English sentence start)
        if re.search(r"[\u4e00-\u9fff]", line) and not re.match(r"^[A-Z][a-z]", line):
            if cur["senses"]:
                cur["senses"][-1] = cur["senses"][-1] + line
            else:
                cur["senses"].append(line)
            continue

        # English example sentence (or wrapped continuation)
        if cur["examples"] and not re.match(r"^[A-Z\"'(\[]", line) and not cur["examples"][-1].endswith((".", "!", "?", '"', "'")):
            cur["examples"][-1] = cur["examples"][-1] + " " + line
        elif cur["examples"] and len(line.split()) <= 3 and not line[0].isupper():
            cur["examples"][-1] = cur["examples"][-1] + " " + line
        else:
            cur["examples"].append(line)

    flush()
    return entries


def extract_pos_tag(senses: list[str]) -> str:
    for s in senses:
        m = POS_RE.match(s)
        if m:
            return m.group(1).lower()
    return "other"


def make_cloze(sentence: str, target: str) -> tuple[str, str, str] | None:
    if not sentence or len(sentence) < 12:
        return None

    # Check if the PDF placed the answer word right after sentence-ending punctuation
    stem = re.escape(target)
    if len(target) >= 4:
        word_pat = rf"({stem}(?:s|es|ed|d|ing|er|est|ly)?|{re.escape(target[:-1])}(?:ing|ed|es|ies|ied))"
    else:
        word_pat = rf"({stem}(?:s|es|ed|ing)?)"

    trailing_m = re.match(rf"^(.+?[.!?\"'])\s+{word_pat}$", sentence, re.IGNORECASE)
    if trailing_m:
        body = trailing_m.group(1).strip()
        answer_form = trailing_m.group(2)
        if "___" in body:
            cloze = re.sub(r"\s*___\s*", " ___ ", body).replace(" .", ".").replace(" ,", ",").replace(" ?", "?").replace(" !", "!").strip()
            full_sentence = cloze.replace("___", answer_form)
            return cloze, answer_form, full_sentence
        # Blank was right before ending punctuation (e.g. "because of .")
        punct_m = re.match(r"^(.+?)\s+([.!?\"']+)$", body)
        if punct_m:
            cloze = f"{punct_m.group(1)} ___{punct_m.group(2)}"
            full_sentence = f"{punct_m.group(1)} {answer_form}{punct_m.group(2)}"
            return cloze, answer_form, full_sentence

    # Fallback: target word appears directly inside the sentence
    m = re.compile(rf"\b{word_pat}\b", re.IGNORECASE).search(sentence)
    if m:
        matched = m.group(1)
        cloze = sentence[:m.start()] + "___" + sentence[m.end():]
        return cloze, matched, sentence

    return None


def main():
    raw_entries: list[dict] = []
    for fname in sorted(os.listdir(VOCAB_DIR)):
        if not fname.endswith(".pdf"):
            continue
        fpath = os.path.join(VOCAB_DIR, fname)
        doc = pymupdf.open(fpath)
        for page in doc:
            for is_right in (False, True):
                lines = extract_column_lines(page, is_right)
                raw_entries.extend(parse_lines_to_entries(lines))

    # Deduplicate by lowercase word, keeping the richer entry
    by_word: dict[str, dict] = {}
    for e in raw_entries:
        w = e["word"].lower().strip()
        if not w or len(w) < 2:
            continue
        prev = by_word.get(w)
        if not prev or (len(e["senses"]) + len(e["examples"]) > len(prev["senses"]) + len(prev["examples"])):
            by_word[w] = e

    entries = list(by_word.values())
    print(f"Raw extracted: {len(raw_entries)}, Unique words: {len(entries)}")

    # Group by POS for plausible distractors
    by_pos: dict[str, list[dict]] = {}
    for e in entries:
        pos = extract_pos_tag(e["senses"])
        e["_pos"] = pos
        by_pos.setdefault(pos, []).append(e)

    rng = random.Random(42)
    questions: list[dict] = []
    cloze_count = 0

    for idx, e in enumerate(entries, start=1):
        word = e["word"]
        meaning_str = "；".join(e["senses"]) if e["senses"] else "（待补充释义）"
        ex_sentence = e["examples"][0] if e["examples"] else ""
        cloze_res = make_cloze(ex_sentence, word)

        if cloze_res:
            question_text, answer_form, full_sentence = cloze_res
            cloze_count += 1
        else:
            answer_form = word
            full_sentence = ex_sentence
            question_text = f'Choose the word that best matches "{meaning_str}": ___'

        pool = [x for x in by_pos.get(e["_pos"], entries) if x["word"].lower() != word.lower()]
        if len(pool) < 3:
            pool = [x for x in entries if x["word"].lower() != word.lower()]
        distractors = rng.sample(pool, 3)

        options = [answer_form] + [d["word"] for d in distractors]
        rng.shuffle(options)

        analysis: dict[str, str] = {
            answer_form: f"{e['ipa']} {meaning_str}".strip()
        }
        for d in distractors:
            d_mean = "；".join(d["senses"]) if d["senses"] else ""
            analysis[d["word"]] = f"{d['ipa']} {d_mean}".strip()

        notes_parts = []
        if e["ipa"]:
            notes_parts.append(e["ipa"])
        if e["phrases"]:
            notes_parts.append("短语：" + " · ".join(e["phrases"][:3]))

        questions.append({
            "id": f"core_vocab_{idx:04d}",
            "group_id": idx,
            "group_name": "核心拓展词库",
            "level": "CORE-VOCAB",
            "book_kind": "vocab",
            "target_word": word,
            "ipa": e["ipa"],
            "senses": e["senses"],
            "phrases": e["phrases"],
            "en_definitions": [],
            "question": question_text,
            "options": options,
            "answer": answer_form,
            "distractor_analysis": analysis,
            "translation": full_sentence if full_sentence else meaning_str,
            "taxonomy_notes": " | ".join(notes_parts) if notes_parts else meaning_str,
        })

    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(questions, f, ensure_ascii=False, indent=2)

    print(f"Wrote {len(questions)} entries to {OUT_PATH} (cloze sentences: {cloze_count})")
    for sample in questions[:3]:
        print("SAMPLE:", json.dumps(sample, ensure_ascii=False))


if __name__ == "__main__":
    main()
